-- =============================================================================
-- FACTURA — schéma de base de données sécurisé (Supabase / PostgreSQL 15+)
-- À exécuter UNE fois dans Supabase > SQL Editor.
--
-- Principes de sécurité appliqués ici :
--   * Row Level Security (RLS) activée sur TOUTES les tables : un utilisateur ne
--     voit que ses propres données (ou les conversations dont il est membre).
--   * Refus par défaut : on retire tous les droits puis on accorde le strict minimum.
--   * Les montants, totaux, numéros de facture et instantanés de facture partagés
--     sont calculés CÔTÉ SERVEUR par des triggers : le client ne peut pas les falsifier.
--   * Pas de lecture directe des profils d'autrui : uniquement via des fonctions
--     (find_user, my_conversations) qui ne renvoient que le strict nécessaire.
--   * Limitation de débit (anti-spam / anti-énumération) sur les actions sensibles.
--   * Rôle administrateur non modifiable depuis l'application.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Schéma privé (non exposé par l'API) pour les fonctions internes
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Limitation de débit
-- ---------------------------------------------------------------------------
create table if not exists private.rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         integer not null
);

create or replace function private.rl_hit(p_key text, p_max integer, p_window_seconds integer)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hits integer;
begin
  insert into private.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits = case when r.window_start < now() - make_interval(secs => p_window_seconds)
                    then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds)
                            then now() else r.window_start end
  returning hits into v_hits;

  if v_hits > p_max then
    -- PT429 => PostgREST répond HTTP 429
    raise exception 'rate_limited' using errcode = 'PT429';
  end if;
end;
$$;

-- Nettoyage (à planifier avec pg_cron, voir README) : supprime les compteurs expirés.
create or replace function private.purge_rate_limits()
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from private.rate_limits where window_start < now() - interval '1 day';
$$;

-- ---------------------------------------------------------------------------
-- 2. Journal d'audit (réservé à l'administrateur / au service)
-- ---------------------------------------------------------------------------
create table if not exists public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  user_id   uuid,
  action    text not null,
  entity    text,
  entity_id text,
  meta      jsonb
);
alter table public.audit_log enable row level security;  -- aucune policy => personne via l'API

create or replace function private.audit(p_action text, p_entity text, p_entity_id text, p_meta jsonb default null)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.audit_log (user_id, action, entity, entity_id, meta)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_meta);
$$;

-- ---------------------------------------------------------------------------
-- 3. Profils
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  email            text not null,
  first_name       text not null default '' check (char_length(first_name) <= 60),
  display_name     text not null default '' check (char_length(display_name) <= 100),
  shop_name        text not null default '' check (char_length(shop_name) <= 100),
  shop_phone       text check (shop_phone is null or shop_phone ~ '^\+[0-9]{8,15}$'),
  phone            text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  avatar_url       text check (avatar_url is null or char_length(avatar_url) <= 500),
  improve_opt_in   boolean not null default true,
  onboarded        boolean not null default false,
  is_admin         boolean not null default false,
  invoice_seq      integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists profiles_email_idx on public.profiles (lower(email));
create index if not exists profiles_phone_idx on public.profiles (phone) where phone is not null;

alter table public.profiles enable row level security;

create or replace function private.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- Création automatique du profil à l'inscription (premier code email validé)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, email)
  values (new.id, lower(coalesce(new.email, '')))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 4. Factures
-- ---------------------------------------------------------------------------
create table if not exists public.invoices (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  client_id   uuid not null,                       -- clé d'idempotence générée par l'appareil
  number      integer not null default 0,          -- attribué par le serveur
  client_name text not null check (char_length(client_name) between 1 and 120),
  items       jsonb not null,                      -- normalisé par le trigger
  subtotal    bigint not null default 0,
  discount    bigint not null default 0 check (discount >= 0),
  advance     bigint not null default 0 check (advance >= 0),
  total       bigint not null default 0,
  balance     bigint not null default 0,
  note        text check (note is null or char_length(note) <= 500),
  issued_on   date not null default current_date,
  source      text not null default 'manual' check (source in ('manual', 'voice')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, number),
  unique (owner_id, client_id)
);
create index if not exists invoices_owner_created_idx on public.invoices (owner_id, created_at desc);

alter table public.invoices enable row level security;

create or replace function private.invoices_prepare()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item   jsonb;
  v_items  jsonb := '[]'::jsonb;
  v_name   text;
  v_unit   text;
  v_qty    numeric;
  v_price  numeric;
  v_amount bigint;
  v_sub    bigint := 0;
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null or new.owner_id <> auth.uid() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    perform private.rl_hit('invoice:' || auth.uid()::text, 300, 3600);
  else
    if new.owner_id <> old.owner_id or new.client_id <> old.client_id
       or new.number <> old.number or new.created_at <> old.created_at then
      raise exception 'immutable_field' using errcode = '42501';
    end if;
    new.issued_on := old.issued_on;
  end if;

  if new.items is null or jsonb_typeof(new.items) <> 'array'
     or jsonb_array_length(new.items) < 1 or jsonb_array_length(new.items) > 100 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(new.items) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'invalid_items' using errcode = '22023';
    end if;

    v_name := btrim(coalesce(v_item ->> 'name', ''));
    if char_length(v_name) < 1 or char_length(v_name) > 120 then
      raise exception 'invalid_item_name' using errcode = '22023';
    end if;

    begin
      v_qty   := (v_item ->> 'qty')::numeric;
      v_price := (v_item ->> 'unit_price')::numeric;
    exception when others then
      raise exception 'invalid_item_number' using errcode = '22023';
    end;

    if v_qty is null or v_qty <= 0 or v_qty > 1000000
       or v_price is null or v_price < 0 or v_price > 10000000000
       or v_price <> trunc(v_price) then
      raise exception 'invalid_item_number' using errcode = '22023';
    end if;
    v_qty := round(v_qty, 3);

    v_unit := nullif(btrim(coalesce(v_item ->> 'unit', '')), '');
    if v_unit is not null and char_length(v_unit) > 12 then
      raise exception 'invalid_item_unit' using errcode = '22023';
    end if;

    v_amount := round(v_qty * v_price)::bigint;
    v_sub := v_sub + v_amount;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'name', v_name, 'qty', v_qty, 'unit', v_unit,
      'unit_price', v_price::bigint, 'amount', v_amount));
  end loop;

  new.items       := v_items;
  new.subtotal    := v_sub;
  new.client_name := btrim(new.client_name);
  new.discount    := coalesce(new.discount, 0);
  new.advance     := coalesce(new.advance, 0);

  if new.discount < 0 or new.discount > v_sub then
    raise exception 'invalid_discount' using errcode = '22023';
  end if;
  new.total := v_sub - new.discount;
  if new.advance < 0 or new.advance > new.total then
    raise exception 'invalid_advance' using errcode = '22023';
  end if;
  new.balance := new.total - new.advance;
  new.updated_at := now();

  if tg_op = 'INSERT' then
    update public.profiles set invoice_seq = invoice_seq + 1
     where id = new.owner_id
     returning invoice_seq into new.number;
    if new.issued_on is null or new.issued_on < current_date - 60 or new.issued_on > current_date + 1 then
      new.issued_on := current_date;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists invoices_prepare on public.invoices;
create trigger invoices_prepare before insert or update on public.invoices
  for each row execute function private.invoices_prepare();

create or replace function private.invoices_after()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    -- Événement de statistiques : une seule fois par facture (id = id de la facture)
    insert into public.app_events (id, user_id, kind) values (new.id, new.owner_id, 'invoice')
    on conflict (id) do nothing;
  else
    perform private.audit('invoice_update', 'invoice', new.id::text,
      jsonb_build_object('number', new.number, 'old_total', old.total, 'new_total', new.total));
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Statistiques d'usage (tableau de bord administrateur)
-- ---------------------------------------------------------------------------
create table if not exists public.app_events (
  id         uuid primary key,
  user_id    uuid references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('visit', 'install', 'invoice')),
  created_at timestamptz not null default now()
);
create index if not exists app_events_kind_created_idx on public.app_events (kind, created_at);
alter table public.app_events enable row level security;  -- aucune policy => accès par fonctions seulement

drop trigger if exists invoices_after on public.invoices;
create trigger invoices_after after insert or update on public.invoices
  for each row execute function private.invoices_after();

-- ---------------------------------------------------------------------------
-- 6. Conversations, messages, blocages
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  user_a          uuid not null references public.profiles (id) on delete cascade,
  user_b          uuid not null references public.profiles (id) on delete cascade,
  created_by      uuid not null references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz,
  check (user_a < user_b),
  unique (user_a, user_b)
);
create index if not exists conversations_user_b_idx on public.conversations (user_b);
alter table public.conversations enable row level security;

create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.blocks enable row level security;

create table if not exists public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  sender_id        uuid not null references public.profiles (id) on delete cascade,
  kind             text not null check (kind in ('text', 'voice', 'invoice')),
  body             text check (body is null or char_length(body) <= 4000),
  voice_path       text check (voice_path is null or char_length(voice_path) <= 200),
  voice_seconds    smallint check (voice_seconds is null or voice_seconds between 1 and 180),
  invoice_id       uuid references public.invoices (id) on delete set null,
  invoice_snapshot jsonb,
  client_id        uuid,
  created_at       timestamptz not null default now(),
  read_at          timestamptz,
  unique (sender_id, client_id)
);
create index if not exists messages_conv_created_idx on public.messages (conversation_id, created_at desc);
create index if not exists messages_unread_idx on public.messages (conversation_id) where read_at is null;
alter table public.messages enable row level security;

create or replace function private.is_member(p_conv uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conv and auth.uid() in (c.user_a, c.user_b)
  );
$$;

create or replace function private.messages_prepare()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conv public.conversations;
  v_other uuid;
  v_inv  public.invoices;
  v_prof public.profiles;
begin
  if auth.uid() is null or new.sender_id <> auth.uid() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_conv from public.conversations where id = new.conversation_id;
  if not found or auth.uid() not in (v_conv.user_a, v_conv.user_b) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_other := case when v_conv.user_a = auth.uid() then v_conv.user_b else v_conv.user_a end;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = v_other and b.blocked_id = auth.uid())
       or (b.blocker_id = auth.uid() and b.blocked_id = v_other)
  ) then
    raise exception 'blocked' using errcode = 'PT403';
  end if;

  perform private.rl_hit('msg:' || auth.uid()::text, 60, 60);

  new.created_at := now();
  new.read_at := null;

  if new.kind = 'text' then
    new.body := btrim(coalesce(new.body, ''));
    if char_length(new.body) = 0 then
      raise exception 'empty_message' using errcode = '22023';
    end if;
    new.voice_path := null; new.voice_seconds := null;
    new.invoice_id := null; new.invoice_snapshot := null;

  elsif new.kind = 'voice' then
    if new.voice_path is null or new.voice_seconds is null
       or left(new.voice_path, 37) <> new.conversation_id::text || '/' then
      raise exception 'invalid_voice' using errcode = '22023';
    end if;
    new.body := null; new.invoice_id := null; new.invoice_snapshot := null;

  else -- invoice
    select * into v_inv from public.invoices
     where id = new.invoice_id and owner_id = auth.uid();
    if not found then
      raise exception 'invoice_not_found' using errcode = 'PT404';
    end if;
    select * into v_prof from public.profiles where id = auth.uid();
    new.body := null; new.voice_path := null; new.voice_seconds := null;
    -- Instantané IMMUABLE construit par le serveur : le destinataire lit exactement
    -- ce qui a été envoyé, même si la facture est modifiée ensuite.
    new.invoice_snapshot := jsonb_build_object(
      'number',      v_inv.number,
      'client_name', v_inv.client_name,
      'items',       v_inv.items,
      'subtotal',    v_inv.subtotal,
      'discount',    v_inv.discount,
      'advance',     v_inv.advance,
      'total',       v_inv.total,
      'balance',     v_inv.balance,
      'issued_on',   v_inv.issued_on,
      'note',        v_inv.note,
      'seller_name', coalesce(nullif(v_prof.shop_name, ''), nullif(v_prof.display_name, ''), ''),
      'seller_phone', v_prof.shop_phone);
  end if;

  return new;
end;
$$;

drop trigger if exists messages_prepare on public.messages;
create trigger messages_prepare before insert on public.messages
  for each row execute function private.messages_prepare();

create or replace function private.messages_after()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  return null;
end;
$$;

drop trigger if exists messages_after on public.messages;
create trigger messages_after after insert on public.messages
  for each row execute function private.messages_after();

-- Les messages sont immuables côté client (seul read_at change, via mark_read).
create or replace function private.messages_immutable()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists messages_immutable on public.messages;
create trigger messages_immutable before update on public.messages
  for each row execute function private.messages_immutable();

-- ---------------------------------------------------------------------------
-- 7. Corrections vocales (apprentissage collectif anonymisé, sur consentement)
-- ---------------------------------------------------------------------------
create table if not exists public.voice_corrections (
  heard      text not null check (char_length(heard) between 2 and 60),
  corrected  text not null check (char_length(corrected) between 2 and 60),
  hits       integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (heard, corrected)
);
alter table public.voice_corrections enable row level security;

-- ---------------------------------------------------------------------------
-- 8. Politiques RLS
-- ---------------------------------------------------------------------------
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists invoices_select_own on public.invoices;
create policy invoices_select_own on public.invoices
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists invoices_insert_own on public.invoices;
create policy invoices_insert_own on public.invoices
  for insert to authenticated with check (owner_id = auth.uid());

drop policy if exists invoices_update_own on public.invoices;
create policy invoices_update_own on public.invoices
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists conversations_select_member on public.conversations;
create policy conversations_select_member on public.conversations
  for select to authenticated using (auth.uid() in (user_a, user_b));

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages
  for select to authenticated using (private.is_member(conversation_id));

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and private.is_member(conversation_id));

drop policy if exists blocks_select_own on public.blocks;
create policy blocks_select_own on public.blocks
  for select to authenticated using (blocker_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 9. Privilèges : refus par défaut, puis octroi minimal (colonne par colonne)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;

grant select on public.profiles to authenticated;
grant update (first_name, display_name, shop_name, shop_phone, phone, avatar_url,
              improve_opt_in, onboarded) on public.profiles to authenticated;

grant select on public.invoices to authenticated;
grant insert (owner_id, client_id, client_name, items, discount, advance, note, issued_on, source)
  on public.invoices to authenticated;
grant update (client_name, items, discount, advance, note) on public.invoices to authenticated;

grant select on public.conversations to authenticated;
grant select on public.blocks to authenticated;
grant select on public.messages to authenticated;
grant insert (conversation_id, sender_id, kind, body, voice_path, voice_seconds, invoice_id, client_id)
  on public.messages to authenticated;

grant execute on function private.is_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Fonctions exposées (RPC)
-- ---------------------------------------------------------------------------
create or replace function public.find_user(p_query text)
returns table (id uuid, display_name text, shop_name text, avatar_url text, email_hint text, via text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_q  text := lower(btrim(coalesce(p_query, '')));
  v_phone text;
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(v_q) < 6 or char_length(v_q) > 120 then
    raise exception 'invalid_query' using errcode = '22023';
  end if;
  -- find_user est STABLE mais incrémente un compteur : on appelle donc la limitation
  -- via une fonction volatile séparée (voir find_user_limited ci-dessous).
  if position('@' in v_q) > 0 then
    return query
      select p.id, p.display_name, p.shop_name, p.avatar_url,
             left(split_part(p.email, '@', 1), 1) || '***@' || split_part(p.email, '@', 2),
             'email'::text
      from public.profiles p
      where lower(p.email) = v_q and p.onboarded and p.id <> v_me
        and not exists (select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = v_me)
      limit 5;
  else
    v_phone := regexp_replace(v_q, '[^0-9+]', '', 'g');
    if v_phone !~ '^\+[0-9]{8,15}$' then
      raise exception 'invalid_query' using errcode = '22023';
    end if;
    return query
      select p.id, p.display_name, p.shop_name, p.avatar_url,
             left(split_part(p.email, '@', 1), 1) || '***@' || split_part(p.email, '@', 2),
             'phone'::text
      from public.profiles p
      where p.phone = v_phone and p.onboarded and p.id <> v_me
        and not exists (select 1 from public.blocks b where b.blocker_id = p.id and b.blocked_id = v_me)
      limit 5;
  end if;
end;
$$;

-- find_user doit pouvoir compter les appels : on le déclare VOLATILE avec un wrapper.
create or replace function public.find_user_limited(p_query text)
returns table (id uuid, display_name text, shop_name text, avatar_url text, email_hint text, via text)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform private.rl_hit('find:' || auth.uid()::text, 30, 3600);
  return query select * from public.find_user(p_query);
end;
$$;

-- La version « nue » n'est pas appelable depuis l'API (évite de contourner la limite).
revoke execute on function public.find_user(text) from public, anon, authenticated;
grant execute on function public.find_user_limited(text) to authenticated;

create or replace function public.open_conversation(p_other uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_me uuid := auth.uid();
  v_a  uuid;
  v_b  uuid;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_other is null or p_other = v_me then
    raise exception 'invalid_target' using errcode = '22023';
  end if;

  v_a := least(v_me, p_other);
  v_b := greatest(v_me, p_other);

  select c.id into v_id from public.conversations c where c.user_a = v_a and c.user_b = v_b;
  if v_id is not null then
    return v_id;
  end if;

  perform private.rl_hit('open:' || v_me::text, 40, 3600);

  if not exists (select 1 from public.profiles where id = p_other and onboarded) then
    raise exception 'user_not_found' using errcode = 'PT404';
  end if;
  if exists (select 1 from public.blocks b
             where (b.blocker_id = p_other and b.blocked_id = v_me)
                or (b.blocker_id = v_me and b.blocked_id = p_other)) then
    raise exception 'blocked' using errcode = 'PT403';
  end if;

  insert into public.conversations (user_a, user_b, created_by)
  values (v_a, v_b, v_me)
  on conflict (user_a, user_b) do nothing
  returning id into v_id;

  if v_id is null then
    select c.id into v_id from public.conversations c where c.user_a = v_a and c.user_b = v_b;
  end if;
  return v_id;
end;
$$;

create or replace function public.my_conversations()
returns table (
  conversation_id uuid, other_id uuid, other_name text, other_avatar text,
  last_kind text, last_body text, last_at timestamptz, last_sender uuid,
  unread bigint, blocked boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id,
         o.id,
         coalesce(nullif(o.display_name, ''), nullif(o.shop_name, ''), 'Utilisateur'),
         o.avatar_url,
         m.kind,
         left(m.body, 120),
         coalesce(m.created_at, c.created_at),
         m.sender_id,
         (select count(*) from public.messages x
           where x.conversation_id = c.id and x.sender_id <> auth.uid() and x.read_at is null),
         exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = o.id)
  from public.conversations c
  join public.profiles o on o.id = case when c.user_a = auth.uid() then c.user_b else c.user_a end
  left join lateral (
    select mm.kind, mm.body, mm.created_at, mm.sender_id
    from public.messages mm where mm.conversation_id = c.id
    order by mm.created_at desc limit 1
  ) m on true
  where auth.uid() in (c.user_a, c.user_b)
    and (m.created_at is not null or c.created_by = auth.uid())
  order by coalesce(m.created_at, c.created_at) desc
  limit 200;
$$;

create or replace function public.conversation_info(p_conversation uuid)
returns table (conversation_id uuid, other_id uuid, other_name text, other_avatar text, blocked boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, o.id,
         coalesce(nullif(o.display_name, ''), nullif(o.shop_name, ''), 'Utilisateur'),
         o.avatar_url,
         exists (select 1 from public.blocks b where b.blocker_id = auth.uid() and b.blocked_id = o.id)
  from public.conversations c
  join public.profiles o on o.id = case when c.user_a = auth.uid() then c.user_b else c.user_a end
  where c.id = p_conversation and auth.uid() in (c.user_a, c.user_b);
$$;

create or replace function public.mark_read(p_conversation uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if not private.is_member(p_conversation) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.messages
     set read_at = now()
   where conversation_id = p_conversation
     and sender_id <> auth.uid()
     and read_at is null;
end;
$$;

create or replace function public.set_blocked(p_target uuid, p_blocked boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or p_target is null or p_target = auth.uid() then
    raise exception 'invalid_target' using errcode = '22023';
  end if;
  perform private.rl_hit('block:' || auth.uid()::text, 60, 3600);
  if p_blocked then
    insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), p_target)
    on conflict do nothing;
  else
    delete from public.blocks where blocker_id = auth.uid() and blocked_id = p_target;
  end if;
  perform private.audit(case when p_blocked then 'block' else 'unblock' end, 'user', p_target::text);
end;
$$;

create or replace function public.track_event(p_kind text, p_event_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind not in ('visit', 'install') or p_event_id is null then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  perform private.rl_hit('track:' || auth.uid()::text, 120, 3600);
  insert into public.app_events (id, user_id, kind) values (p_event_id, auth.uid(), p_kind)
  on conflict (id) do nothing;
end;
$$;

create or replace function public.submit_corrections(p_items jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_heard text;
  v_corr text;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Uniquement si l'utilisateur a accepté d'aider (réglage « Aider à améliorer FACTURA »)
  if not exists (select 1 from public.profiles where id = auth.uid() and improve_opt_in) then
    return;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  perform private.rl_hit('corr:' || auth.uid()::text, 10, 3600);

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_heard := lower(btrim(coalesce(v_item ->> 'heard', '')));
    v_corr  := lower(btrim(coalesce(v_item ->> 'corrected', '')));
    -- On refuse tout ce qui contient des chiffres (prix, numéros) ou est trop long
    if char_length(v_heard) between 2 and 60 and char_length(v_corr) between 2 and 60
       and v_heard !~ '[0-9@]' and v_corr !~ '[0-9@]' and v_heard <> v_corr then
      insert into public.voice_corrections as vc (heard, corrected)
      values (v_heard, v_corr)
      on conflict (heard, corrected) do update set hits = vc.hits + 1, updated_at = now();
    end if;
  end loop;
end;
$$;

create or replace function public.admin_stats(p_days integer default 60)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days   integer := least(greatest(coalesce(p_days, 60), 1), 365);
  v_start  date := (now() at time zone 'utc')::date - (least(greatest(coalesce(p_days, 60), 1), 365) - 1);
  v_today  timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  v_result jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'generated_at', now(),
    'first_event_at', (select min(created_at) from public.app_events),
    'users_total', (select count(*) from public.profiles),
    'totals', jsonb_build_object(
      'visit',   (select count(*) from public.app_events where kind = 'visit'),
      'install', (select count(*) from public.app_events where kind = 'install'),
      'invoice', (select count(*) from public.app_events where kind = 'invoice')),
    'today', jsonb_build_object(
      'visit',   (select count(*) from public.app_events where kind = 'visit'   and created_at >= v_today),
      'install', (select count(*) from public.app_events where kind = 'install' and created_at >= v_today),
      'invoice', (select count(*) from public.app_events where kind = 'invoice' and created_at >= v_today)),
    'series', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'day', to_char(d, 'YYYY-MM-DD'),
               'visit', coalesce(e.visit, 0),
               'install', coalesce(e.install, 0),
               'invoice', coalesce(e.invoice, 0)) order by d), '[]'::jsonb)
      from generate_series(v_start::timestamp, (now() at time zone 'utc')::date::timestamp, interval '1 day') d
      left join (
        select (created_at at time zone 'utc')::date as day,
               count(*) filter (where kind = 'visit')   as visit,
               count(*) filter (where kind = 'install') as install,
               count(*) filter (where kind = 'invoice') as invoice
        from public.app_events
        where created_at >= v_start::timestamp at time zone 'utc'
        group by 1
      ) e on e.day = d::date
    )
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.delete_my_account()
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform private.audit('account_deleted', 'user', auth.uid()::text);
  -- Les profils, factures, conversations et messages sont supprimés en cascade.
  delete from auth.users where id = auth.uid();
end;
$$;

-- Droits d'exécution : uniquement les utilisateurs connectés
revoke execute on function public.open_conversation(uuid), public.my_conversations(),
  public.conversation_info(uuid), public.mark_read(uuid), public.set_blocked(uuid, boolean),
  public.track_event(text, uuid), public.submit_corrections(jsonb), public.admin_stats(integer),
  public.delete_my_account(), public.find_user_limited(text)
  from public, anon;
grant execute on function public.open_conversation(uuid), public.my_conversations(),
  public.conversation_info(uuid), public.mark_read(uuid), public.set_blocked(uuid, boolean),
  public.track_event(text, uuid), public.submit_corrections(jsonb), public.admin_stats(integer),
  public.delete_my_account(), public.find_user_limited(text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Stockage (photos de profil, messages vocaux)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', true, 524288, array['image/jpeg', 'image/png', 'image/webp']),
  ('voice', 'voice', false, 3145728,
     array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Accès à un fichier vocal : seulement les deux membres de la conversation
-- (le premier dossier du chemin est l'identifiant de la conversation).
create or replace function private.voice_access(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_conv uuid;
begin
  begin
    v_conv := split_part(p_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return private.is_member(v_conv);
end;
$$;
grant execute on function private.voice_access(text) to authenticated;

drop policy if exists "avatars_write_own" on storage.objects;
create policy "avatars_write_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "voice_insert_member" on storage.objects;
create policy "voice_insert_member" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'voice' and private.voice_access(name));

drop policy if exists "voice_select_member" on storage.objects;
create policy "voice_select_member" on storage.objects
  for select to authenticated
  using (bucket_id = 'voice' and private.voice_access(name));
