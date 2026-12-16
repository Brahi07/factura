-- 0004 — Espace administrateur, suspension de comptes, thèmes dynamiques, erreurs client.
-- Non destructive et rejouable. Aucune table, politique, compte ou facture existant n'est modifié ou supprimé
-- (seulement : 2 colonnes ajoutées à profiles, une contrainte CHECK d'app_events élargie, track_event étendue).
-- Principe de sécurité : le rôle administrateur est profiles.is_admin, que l'application ne peut PAS modifier
-- (aucun droit UPDATE sur cette colonne). Il ne s'attribue que depuis le SQL Editor Supabase.
-- Toutes les fonctions admin_* vérifient is_admin CÔTÉ SERVEUR à chaque appel et n'exposent que des agrégats
-- ou des données de compte (nom, e-mail, dates) : jamais de factures, messages, mots de passe ni jetons.

-- 1. Suspension de compte -----------------------------------------------------------------------------
alter table public.profiles add column if not exists suspended_at timestamptz;
alter table public.profiles add column if not exists suspended_reason text check (suspended_reason is null or char_length(suspended_reason) <= 300);

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select is_admin and suspended_at is null from public.profiles where id = auth.uid()), false)
$$;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

create or replace function private.require_admin()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not private.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform private.rl_hit('adm:' || auth.uid()::text, 600, 3600);
end;
$$;
revoke all on function private.require_admin() from public, anon, authenticated;

-- Un compte suspendu ne peut plus créer de facture ni envoyer de message (en plus du blocage de connexion).
create or replace function private.assert_active()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.profiles where id = auth.uid() and suspended_at is not null) then
    raise exception 'suspended' using errcode = 'PT403';
  end if;
  return new;
end;
$$;
revoke all on function private.assert_active() from public, anon, authenticated;
drop trigger if exists a_suspended_check on public.invoices;
create trigger a_suspended_check before insert on public.invoices for each row execute function private.assert_active();
drop trigger if exists a_suspended_check on public.messages;
create trigger a_suspended_check before insert on public.messages for each row execute function private.assert_active();

-- 2. Événements supplémentaires (partages, téléchargements, usage vocal) ----------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.app_events'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%' loop
    execute format('alter table public.app_events drop constraint %I', c.conname);
  end loop;
  alter table public.app_events add constraint app_events_kind_check
    check (kind in ('visit', 'install', 'invoice', 'share', 'download', 'voice_dictation', 'voice_confirm'));
end $$;

create or replace function public.track_event(p_kind text, p_event_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind not in ('visit', 'install', 'share', 'download', 'voice_dictation', 'voice_confirm') or p_event_id is null then
    raise exception 'invalid_event' using errcode = '22023';
  end if;
  perform private.rl_hit('track:' || auth.uid()::text, 300, 3600);
  insert into public.app_events (id, user_id, kind) values (p_event_id, auth.uid(), p_kind)
  on conflict (id) do nothing;
end;
$$;

-- 3. Erreurs remontées par l'application (journal technique, lisible par l'admin) ---------------------------
create table if not exists public.client_errors (
  id         bigint generated always as identity primary key,
  user_id    uuid references public.profiles (id) on delete set null,
  message    text not null check (char_length(message) <= 300),
  source     text check (source is null or char_length(source) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists client_errors_created_idx on public.client_errors (created_at desc);
alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;

create or replace function public.report_client_error(p_message text, p_source text default null)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.rl_hit('err:' || auth.uid()::text, 30, 3600);
  insert into public.client_errors (user_id, message, source)
  values (auth.uid(), left(regexp_replace(coalesce(p_message, ''), '[[:cntrl:]]', ' ', 'g'), 300), left(p_source, 200));
end;
$$;

-- 4. Thèmes dynamiques ------------------------------------------------------------------------------------
create table if not exists public.app_themes (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 60),
  status       text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  config       jsonb not null,
  version      bigint not null default 0,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  published_at timestamptz
);
create unique index if not exists app_themes_one_published on public.app_themes ((status)) where status = 'published';
alter table public.app_themes enable row level security;   -- aucune policy : accès uniquement par les fonctions
revoke all on public.app_themes from anon, authenticated;

-- Valide et nettoie une configuration : liste blanche de clés, valeurs bornées (aucun CSS ni HTML libre).
create or replace function private.validate_theme(p jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  k text; v jsonb; out jsonb := '{}'::jsonb; t text; n numeric;
  colors text[] := array['primary','primary_dark','page_bg','text','text_muted','button_bg','button_text','nav_bg','nav_active',
                         'chat_bg_color','bubble_mine','bubble_mine_text','bubble_other','bubble_other_text','input_bg','input_border',
                         'voice_bg','voice_wave','card_bg'];
  radii text[] := array['radius_card','radius_button','radius_input','radius_bubble'];
  texts text[] := array['home_title','home_subtitle','welcome_text'];
  images text[] := array['chat_bg_image','logo'];
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 6000 then
    raise exception 'invalid_theme' using errcode = '22023';
  end if;
  for k, v in select key, value from jsonb_each(p) loop
    if v is null or jsonb_typeof(v) = 'null' then continue; end if;
    if k = any (colors) then
      t := v #>> '{}';
      if jsonb_typeof(v) <> 'string' or t !~ '^#[0-9a-fA-F]{6}$' then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, lower(t));
    elsif k = any (radii) then
      if jsonb_typeof(v) <> 'number' then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 40 then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, round(n));
    elsif k = 'chat_bg_opacity' then
      if jsonb_typeof(v) <> 'number' then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 100 then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, round(n));
    elsif k = 'card_style' then
      if (v #>> '{}') not in ('flat','outlined','shadow') then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, v);
    elsif k = 'button_style' then
      if (v #>> '{}') not in ('solid','soft','outline') then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, v);
    elsif k = 'voice_style' then
      if (v #>> '{}') not in ('bars','line','pill') then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, v);
    elsif k = any (texts) then
      t := btrim(regexp_replace(coalesce(v #>> '{}', ''), '[[:cntrl:]<>]', '', 'g'));
      if jsonb_typeof(v) <> 'string' or char_length(t) > 120 then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      if t <> '' then out := out || jsonb_build_object(k, t); end if;
    elsif k = any (images) then
      t := v #>> '{}';
      if jsonb_typeof(v) <> 'string' or t !~ '^themes/[0-9a-f-]{36}/[a-z0-9._-]{1,80}$' then raise exception 'invalid_theme_value:%', k using errcode = '22023'; end if;
      out := out || jsonb_build_object(k, t);
    else
      raise exception 'invalid_theme_key:%', k using errcode = '22023';
    end if;
  end loop;
  return out;
end;
$$;
revoke all on function private.validate_theme(jsonb) from public, anon, authenticated;

-- Thème publié : visible par tous (réglages d'apparence uniquement, rien de personnel).
create or replace function public.get_published_theme()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select jsonb_build_object('id', id, 'name', name, 'version', version, 'published_at', published_at, 'config', config)
                   from public.app_themes where status = 'published'), 'null'::jsonb)
$$;
revoke all on function public.get_published_theme() from public;
grant execute on function public.get_published_theme() to anon, authenticated;

create or replace function public.admin_theme_list()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'status', status, 'version', version,
                    'config', config, 'created_at', created_at, 'updated_at', updated_at, 'published_at', published_at)
                    order by (status = 'published') desc, (status = 'draft') desc, coalesce(published_at, updated_at) desc)
                   from (select * from public.app_themes order by updated_at desc limit 60) t), '[]'::jsonb);
end;
$$;

-- Enregistre un brouillon (création si p_id est nul, sinon mise à jour d'un brouillon).
create or replace function public.admin_theme_save(p_id uuid, p_name text, p_config jsonb)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_cfg jsonb; v_id uuid;
begin
  perform private.require_admin();
  v_cfg := private.validate_theme(p_config);
  p_name := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>]', '', 'g')), 60);
  if p_name = '' then p_name := 'Brouillon'; end if;
  if p_id is null then
    if (select count(*) from public.app_themes where status = 'draft') >= 20 then
      raise exception 'too_many_drafts' using errcode = '22023';
    end if;
    insert into public.app_themes (name, status, config, created_by) values (p_name, 'draft', v_cfg, auth.uid()) returning id into v_id;
  else
    update public.app_themes set name = p_name, config = v_cfg, updated_at = now()
     where id = p_id and status = 'draft' returning id into v_id;
    if v_id is null then raise exception 'not_a_draft' using errcode = '22023'; end if;
  end if;
  perform private.audit('admin_theme_save', 'theme', v_id::text, jsonb_build_object('name', p_name));
  return v_id;
end;
$$;

-- Publie un brouillon OU restaure un ancien thème archivé. Le thème publié précédent est archivé (jamais supprimé).
create or replace function public.admin_theme_publish(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_row public.app_themes; v_ver bigint; v_prev uuid; v_was text;
begin
  perform private.require_admin();
  select * into v_row from public.app_themes where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_row.status = 'published' then raise exception 'already_published' using errcode = '22023'; end if;
  v_was := v_row.status;
  select id into v_prev from public.app_themes where status = 'published';
  update public.app_themes set status = 'archived', updated_at = now() where status = 'published';
  select coalesce(max(version), 0) + 1 into v_ver from public.app_themes;
  update public.app_themes set status = 'published', version = v_ver, published_at = now(), updated_at = now() where id = p_id;
  perform private.audit(case when v_was = 'archived' then 'admin_theme_restore' else 'admin_theme_publish' end, 'theme', p_id::text,
                        jsonb_build_object('name', v_row.name, 'previous', v_prev, 'version', v_ver));
  return public.get_published_theme();
end;
$$;

-- Retour à l'apparence d'origine (aucun thème publié). Le thème retiré est archivé et reste restaurable.
create or replace function public.admin_theme_unpublish()
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_prev uuid;
begin
  perform private.require_admin();
  select id into v_prev from public.app_themes where status = 'published';
  update public.app_themes set status = 'archived', updated_at = now() where status = 'published';
  perform private.audit('admin_theme_reset', 'theme', coalesce(v_prev::text, '-'));
end;
$$;

-- Supprime un BROUILLON uniquement (un thème publié ou archivé ne se supprime pas).
create or replace function public.admin_theme_delete_draft(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform private.require_admin();
  delete from public.app_themes where id = p_id and status = 'draft';
  if not found then raise exception 'not_a_draft' using errcode = '22023'; end if;
  perform private.audit('admin_theme_discard', 'theme', p_id::text);
end;
$$;

-- 5. Stockage des images de thème (lecture publique, écriture réservée aux administrateurs) ----------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('theme', 'theme', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "theme_admin_insert" on storage.objects;
create policy "theme_admin_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'theme' and private.is_admin());
drop policy if exists "theme_admin_update" on storage.objects;
create policy "theme_admin_update" on storage.objects for update to authenticated
  using (bucket_id = 'theme' and private.is_admin());
drop policy if exists "theme_admin_delete" on storage.objects;
create policy "theme_admin_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'theme' and private.is_admin());

-- 6. Statistiques réelles (agrégats uniquement) ----------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  d0 timestamptz := date_trunc('day', now());
  w0 timestamptz := date_trunc('week', now());
  m0 timestamptz := date_trunc('month', now());
begin
  perform private.require_admin();
  return jsonb_build_object(
    'generated_at', now(),
    'tracking_since', (select min(created_at) from public.app_events),
    'users', jsonb_build_object(
      'total', (select count(*) from public.profiles),
      'suspended', (select count(*) from public.profiles where suspended_at is not null),
      'today', (select count(*) from public.profiles where created_at >= d0),
      'week', (select count(*) from public.profiles where created_at >= w0),
      'month', (select count(*) from public.profiles where created_at >= m0),
      'dau', (select count(distinct user_id) from public.app_events where created_at >= d0 and user_id is not null),
      'mau', (select count(distinct user_id) from public.app_events where created_at >= now() - interval '30 days' and user_id is not null)),
    'invoices', jsonb_build_object(
      'total', (select count(*) from public.invoices),
      'today', (select count(*) from public.invoices where created_at >= d0),
      'week', (select count(*) from public.invoices where created_at >= w0),
      'month', (select count(*) from public.invoices where created_at >= m0),
      'by_voice', (select count(*) from public.invoices where source = 'voice'),
      'shared', (select count(*) from public.app_events where kind = 'share'),
      'downloaded', (select count(*) from public.app_events where kind = 'download')),
    'conversations', jsonb_build_object(
      'total', (select count(*) from public.conversations),
      'active_today', (select count(distinct conversation_id) from public.messages where created_at >= d0),
      'messages_today', (select count(*) from public.messages where created_at >= d0),
      'messages_total', (select count(*) from public.messages),
      'voice_messages', (select count(*) from public.messages where kind = 'voice'),
      'voice_dictations', (select count(*) from public.app_events where kind = 'voice_dictation'),
      'voice_confirmations', (select count(*) from public.app_events where kind = 'voice_confirm')));
end;
$$;

create or replace function public.admin_series(p_from date, p_to date, p_bucket text default 'day')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_b text := case when p_bucket in ('day', 'week', 'month') then p_bucket else 'day' end; v_res jsonb;
begin
  perform private.require_admin();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 730 then
    raise exception 'invalid_period' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', to_char(b, 'YYYY-MM-DD'),
            'new_users',  (select count(*) from public.profiles x where date_trunc(v_b, x.created_at) = b),
            'invoices',   (select count(*) from public.invoices x where date_trunc(v_b, x.created_at) = b),
            'messages',   (select count(*) from public.messages x where date_trunc(v_b, x.created_at) = b),
            'active',     (select count(distinct x.user_id) from public.app_events x where date_trunc(v_b, x.created_at) = b and x.user_id is not null),
            'voice',      (select count(*) from public.app_events x where x.kind in ('voice_dictation', 'voice_confirm') and date_trunc(v_b, x.created_at) = b)
          ) order by b), '[]'::jsonb)
    into v_res
    from generate_series(date_trunc(v_b, p_from::timestamptz), date_trunc(v_b, p_to::timestamptz), ('1 ' || v_b)::interval) b;
  return v_res;
end;
$$;

create or replace function public.admin_health()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'generated_at', now(),
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects), 0),
    'storage_objects', (select count(*) from storage.objects),
    'connections', (select count(*) from pg_stat_activity where datname = current_database()),
    'rows', jsonb_build_object('profiles', (select count(*) from public.profiles), 'invoices', (select count(*) from public.invoices),
                               'messages', (select count(*) from public.messages), 'events', (select count(*) from public.app_events)),
    'errors_24h', (select count(*) from public.client_errors where created_at >= now() - interval '24 hours'),
    'errors_7d', (select count(*) from public.client_errors where created_at >= now() - interval '7 days'),
    'recent_errors', coalesce((select jsonb_agg(jsonb_build_object('at', created_at, 'message', message, 'source', source) order by created_at desc)
                               from (select * from public.client_errors order by created_at desc limit 15) e), '[]'::jsonb));
end;
$$;

-- 7. Gestion des utilisateurs (données de compte seulement) ----------------------------------------------
create or replace function public.admin_users(p_query text default '', p_limit integer default 25, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_q text := replace(replace(replace(btrim(coalesce(p_query, '')), '\', '\\'), '%', '\%'), '_', '\_');
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(row_to_json(u)::jsonb order by u.created_at desc) from (
    select p.id, p.display_name, p.shop_name, p.email, p.created_at, p.suspended_at, p.suspended_reason, p.is_admin,
           (select count(*) from public.invoices i where i.owner_id = p.id) as invoices,
           (select count(*) from public.invoices i where i.owner_id = p.id and i.source = 'voice') as voice_invoices,
           (select max(e.created_at) from public.app_events e where e.user_id = p.id) as last_active
      from public.profiles p
     where v_q = '' or p.email ilike '%' || v_q || '%' or p.display_name ilike '%' || v_q || '%' or p.shop_name ilike '%' || v_q || '%'
     order by p.created_at desc
     limit least(greatest(coalesce(p_limit, 25), 1), 50) offset greatest(coalesce(p_offset, 0), 0)) u), '[]'::jsonb);
end;
$$;

create or replace function public.admin_set_suspended(p_user uuid, p_suspended boolean, p_reason text default null)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_target public.profiles;
begin
  perform private.require_admin();
  select * into v_target from public.profiles where id = p_user;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_user = auth.uid() then raise exception 'cannot_suspend_self' using errcode = '42501'; end if;
  if v_target.is_admin then raise exception 'cannot_suspend_admin' using errcode = '42501'; end if;
  p_reason := left(btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:]]', ' ', 'g')), 300);
  if p_suspended then
    update public.profiles set suspended_at = now(), suspended_reason = nullif(p_reason, '') where id = p_user;
    update auth.users set banned_until = now() + interval '100 years' where id = p_user;   -- bloque aussi la connexion et le renouvellement de session
  else
    update public.profiles set suspended_at = null, suspended_reason = null where id = p_user;
    update auth.users set banned_until = null where id = p_user;
  end if;
  perform private.audit(case when p_suspended then 'admin_suspend' else 'admin_reactivate' end, 'user', p_user::text,
                        jsonb_build_object('reason', nullif(p_reason, '')));
end;
$$;

create or replace function public.admin_audit(p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'entity', a.entity, 'entity_id', a.entity_id,
                    'admin', (select coalesce(nullif(p.display_name, ''), p.email) from public.profiles p where p.id = a.user_id), 'meta', a.meta) order by a.at desc)
                   from (select * from public.audit_log where action like 'admin\_%' order by at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) a), '[]'::jsonb);
end;
$$;

-- 8. Droits d'exécution -------------------------------------------------------------------------------------
revoke execute on function public.report_client_error(text, text), public.admin_theme_list(), public.admin_theme_save(uuid, text, jsonb),
  public.admin_theme_publish(uuid), public.admin_theme_unpublish(), public.admin_theme_delete_draft(uuid), public.admin_overview(),
  public.admin_series(date, date, text), public.admin_health(), public.admin_users(text, integer, integer),
  public.admin_set_suspended(uuid, boolean, text), public.admin_audit(integer), public.track_event(text, uuid) from public, anon;
grant execute on function public.report_client_error(text, text), public.admin_theme_list(), public.admin_theme_save(uuid, text, jsonb),
  public.admin_theme_publish(uuid), public.admin_theme_unpublish(), public.admin_theme_delete_draft(uuid), public.admin_overview(),
  public.admin_series(date, date, text), public.admin_health(), public.admin_users(text, integer, integer),
  public.admin_set_suspended(uuid, boolean, text), public.admin_audit(integer), public.track_event(text, uuid) to authenticated;
