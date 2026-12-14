-- 0003 — Mémoire personnelle des produits (apprentissage par utilisateur).
-- Chaque commerçant a SA liste : noms, unités, derniers prix et façons de prononcer chaque produit.
-- Isolation : RLS (un utilisateur ne voit et ne supprime que ses lignes) ; l'écriture passe uniquement par
-- la fonction remember_products(), qui travaille toujours pour l'utilisateur connecté (auth.uid()).
-- Aucune table, politique ni donnée existante n'est modifiée. Idempotent.

create table if not exists public.user_products (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 120),
  name_key     text not null check (char_length(name_key) between 1 and 120),
  unit         text check (unit is null or char_length(unit) between 1 and 20),
  aliases      text[] not null default '{}' check (cardinality(aliases) <= 20),
  prices       integer[] not null default '{}' check (cardinality(prices) <= 5),
  uses         integer not null default 0 check (uses >= 0),
  last_used_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  unique (owner_id, name_key)
);
create index if not exists user_products_owner_idx on public.user_products (owner_id, last_used_at desc);

alter table public.user_products enable row level security;

drop policy if exists user_products_select_own on public.user_products;
create policy user_products_select_own on public.user_products
  for select to authenticated using (owner_id = auth.uid());
drop policy if exists user_products_delete_own on public.user_products;
create policy user_products_delete_own on public.user_products
  for delete to authenticated using (owner_id = auth.uid());

revoke all on public.user_products from anon, authenticated;
grant select, delete on public.user_products to authenticated;

-- Clé de comparaison : minuscules, sans accents, espaces simplifiés
create or replace function private.product_key(p_name text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(p_name, '')), 'àâäáãéèêëíìîïóòôöõúùûüçñœ', 'aaaaaeeeeiiiiooooouuuucnoe'),
    '\s+', ' ', 'g'))
$$;

-- Enregistre / met à jour des produits pour l'utilisateur connecté.
-- p_items : [{ "name": "sacs de ciment", "unit": "sacs", "price": 5500, "heard": "sacs de simon" }, …]
create or replace function public.remember_products(p_items jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_item  jsonb;
  v_name  text;
  v_key   text;
  v_unit  text;
  v_heard text;
  v_hkey  text;
  v_price integer;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 30 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  perform private.rl_hit('prod:' || v_uid::text, 200, 3600);

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_name  := left(btrim(regexp_replace(coalesce(v_item ->> 'name', ''), '[[:cntrl:]]', '', 'g')), 120);
    v_key   := private.product_key(v_name);
    continue when char_length(v_key) = 0 or v_key ~ '^[0-9 ]+$';
    v_unit  := nullif(left(btrim(regexp_replace(coalesce(v_item ->> 'unit', ''), '[[:cntrl:]]', '', 'g')), 20), '');
    v_heard := left(btrim(regexp_replace(coalesce(v_item ->> 'heard', ''), '[[:cntrl:]]', '', 'g')), 60);
    v_hkey  := private.product_key(v_heard);
    if char_length(v_hkey) = 0 or v_hkey = v_key then v_hkey := null; end if;
    v_price := null;
    if (v_item ->> 'price') ~ '^[0-9]{1,9}$' and (v_item ->> 'price')::bigint between 1 and 999999999 then
      v_price := (v_item ->> 'price')::integer;
    end if;

    select count(*) into v_count from public.user_products where owner_id = v_uid;
    if v_count >= 500 and not exists (select 1 from public.user_products where owner_id = v_uid and name_key = v_key) then
      continue; -- plafond de 500 produits par commerçant
    end if;

    insert into public.user_products as p (owner_id, name, name_key, unit, aliases, prices, uses)
    values (v_uid, v_name, v_key, v_unit,
            case when v_hkey is null then '{}' else array[v_hkey] end,
            case when v_price is null then '{}' else array[v_price] end, 1)
    on conflict (owner_id, name_key) do update set
      name = excluded.name,
      unit = coalesce(excluded.unit, p.unit),
      uses = p.uses + 1,
      last_used_at = now(),
      prices = case when v_price is null then p.prices
                    else (select coalesce(array_agg(x order by ord), '{}') from (
                            select x, min(ord) as ord from unnest(array[v_price] || p.prices) with ordinality as t(x, ord)
                            group by x order by min(ord) limit 5) q) end,
      aliases = case when v_hkey is null or v_hkey = any (p.aliases) then p.aliases
                     else (array[v_hkey] || p.aliases)[1:20] end;
  end loop;
end;
$$;

revoke execute on function public.remember_products(jsonb) from public, anon;
grant execute on function public.remember_products(jsonb) to authenticated;
