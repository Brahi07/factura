-- 0002 — Inscription avec nom complet.
-- Modification minimale et non destructive : la fonction qui crée le profil à l'inscription lit désormais
-- le nom complet transmis par l'application (raw_user_meta_data.full_name). Aucune table, aucune politique RLS,
-- aucun compte ni profil existant n'est touché. Les anciens utilisateurs (sans nom dans les métadonnées)
-- gardent leur profil tel quel ; les nouveaux comptes sans nom restent créés comme avant.
-- Idempotent : peut être rejoué.

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_full  text := left(btrim(regexp_replace(coalesce(new.raw_user_meta_data ->> 'full_name', ''), '[[:cntrl:]]', '', 'g')), 100);
  v_first text := left(split_part(v_full, ' ', 1), 60);
begin
  insert into public.profiles (id, email, display_name, first_name)
  values (new.id, lower(coalesce(new.email, '')), v_full, v_first)
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
