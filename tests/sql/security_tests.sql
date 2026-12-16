-- Tests de sécurité exécutés sur un PostgreSQL local (voir tests/sql/run.sh).
-- Chaque test lève une exception s'il échoue ; le script s'arrête à la première erreur.
\set ON_ERROR_STOP on
\set QUIET on

create schema testh;
grant usage on schema testh to anon, authenticated;

create function testh.as_user(p_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_id::text, false);
end $$;

-- Attend qu'une instruction échoue avec un message contenant p_expect
create function testh.expect_fail(p_sql text, p_expect text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expect in sqlerrm) = 0 then
      raise exception 'Erreur inattendue pour [%] : % (attendu : %)', p_sql, sqlerrm, p_expect;
    end if;
    return;
  end;
  raise exception 'Cette requête aurait dû échouer : %', p_sql;
end $$;

create function testh.assert_eq(p_label text, p_actual bigint, p_expected bigint) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'ECHEC [%] : obtenu %, attendu %', p_label, p_actual, p_expected;
  end if;
end $$;
create function testh.assert_eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'ECHEC [%] : obtenu %, attendu %', p_label, p_actual, p_expected;
  end if;
end $$;
create function testh.assert_eq(p_label text, p_actual boolean, p_expected boolean) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'ECHEC [%] : obtenu %, attendu %', p_label, p_actual, p_expected;
  end if;
end $$;
grant execute on all functions in schema testh to anon, authenticated;

-- Trois utilisateurs : alice (admin), bob, carol
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'alice@example.com'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'bob@example.com'),
  ('cccccccc-0000-0000-0000-000000000003', 'carol@example.com');

update public.profiles set onboarded = true, display_name = 'Alice A', shop_name = 'Boutique Alice',
  phone = '+22670123456', shop_phone = '+22670123456', is_admin = true
  where email = 'alice@example.com';
update public.profiles set onboarded = true, display_name = 'Bob B', phone = '+22676000000'
  where email = 'bob@example.com';
update public.profiles set onboarded = true, display_name = 'Carol C' where email = 'carol@example.com';

\echo '1. Profil créé automatiquement par le trigger'
select testh.assert_eq('profils', (select count(*) from public.profiles), 3);

-- ---------------------------------------------------------------------------
\echo '2. Anonyme : aucun accès'
set role anon;
select testh.expect_fail($$select * from public.profiles$$, 'permission denied');
select testh.expect_fail($$select * from public.invoices$$, 'permission denied');
select testh.expect_fail($$select * from public.messages$$, 'permission denied');
select testh.expect_fail($$select * from public.my_conversations()$$, 'permission denied');
select testh.expect_fail($$select public.admin_stats(30)$$, 'permission denied');
reset role;

\echo '3. Isolation des profils : bob ne voit que lui-même'
set role authenticated;
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select testh.assert_eq('bob voit 1 profil', (select count(*) from public.profiles), 1);

\echo '4. Bob ne peut pas se donner le rôle admin, ni changer invoice_seq / email'
select testh.expect_fail($$update public.profiles set is_admin = true where id = auth.uid()$$, 'permission denied');
select testh.expect_fail($$update public.profiles set invoice_seq = 999 where id = auth.uid()$$, 'permission denied');
select testh.expect_fail($$update public.profiles set email = 'x@y.z' where id = auth.uid()$$, 'permission denied');

\echo '5. Bob ne peut pas modifier le profil d''un autre'
do $$ declare n int; begin
  update public.profiles set display_name = 'Hack' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'modification du profil d''autrui possible'; end if;
end $$;

\echo '6. Validation des numéros de téléphone du profil'
select testh.expect_fail($$update public.profiles set phone = '0140' where id = auth.uid()$$, 'violates check constraint');

-- ---------------------------------------------------------------------------
\echo '7. Facture : numéro, totaux et lignes calculés par le serveur'
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
insert into public.invoices (owner_id, client_id, client_name, items, discount, advance)
values ('aaaaaaaa-0000-0000-0000-000000000001', gen_random_uuid(), '  Musa  ',
  '[{"name":"sacs de ciment","qty":20,"unit_price":5500},
    {"name":"pots de peinture","qty":100,"unit_price":4500,"unit":"pots"},
    {"name":"paquets de clous","qty":200,"unit_price":1500},
    {"name":"mètres de fil électrique","qty":100,"unit_price":150}]'::jsonb, 5000, 70000);
select testh.assert_eq('numéro', (select number from public.invoices where client_name = 'Musa'), 1);
select testh.assert_eq('sous-total', (select subtotal from public.invoices where client_name = 'Musa'), 875000);
select testh.assert_eq('total', (select total from public.invoices where client_name = 'Musa'), 870000);
select testh.assert_eq('reste', (select balance from public.invoices where client_name = 'Musa'), 800000);
select testh.assert_eq('montant ligne 1', (select (items -> 0 ->> 'amount')::bigint from public.invoices where client_name = 'Musa'), 110000);

\echo '8. Le client ne peut pas imposer total / numéro / sous-total'
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items, total)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":1,"unit_price":10}]', 1)$$, 'permission denied');
select testh.expect_fail($$update public.invoices set total = 1 where client_name = 'Musa'$$, 'permission denied');
select testh.expect_fail($$update public.invoices set number = 77 where client_name = 'Musa'$$, 'permission denied');
select testh.expect_fail($$update public.invoices set owner_id = 'bbbbbbbb-0000-0000-0000-000000000002'$$, 'permission denied');

\echo '9. Validation : quantité négative, prix décimal, remise/avance excessives, liste vide'
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":-1,"unit_price":10}]')$$, 'invalid_item_number');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":1,"unit_price":10.5}]')$$, 'invalid_item_number');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":"abc","unit_price":10}]')$$, 'invalid_item_number');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items, discount)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":1,"unit_price":10}]', 11)$$, 'invalid_discount');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items, advance)
    values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":1,"unit_price":10}]', 11)$$, 'invalid_advance');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), 'X', '[]')$$, 'invalid_items');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), 'X', '{"a":1}')$$, 'invalid_items');
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), gen_random_uuid(), '', '[{"name":"a","qty":1,"unit_price":10}]')$$, 'violates check constraint');

\echo '10. Idempotence : même client_id => une seule facture'
do $$ declare v uuid := gen_random_uuid(); n int; begin
  insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), v, 'Idem', '[{"name":"a","qty":1,"unit_price":10}]') on conflict (owner_id, client_id) do nothing;
  insert into public.invoices (owner_id, client_id, client_name, items)
    values (auth.uid(), v, 'Idem', '[{"name":"a","qty":1,"unit_price":10}]') on conflict (owner_id, client_id) do nothing;
  select count(*) into n from public.invoices where client_id = v;
  if n <> 1 then raise exception 'doublon créé'; end if;
end $$;

\echo '11. Numérotation séquentielle (max = nombre de factures)'
select testh.assert_eq('séquence',
  (select max(number) from public.invoices where owner_id = auth.uid()),
  (select count(*) from public.invoices where owner_id = auth.uid()));

\echo '12. Bob ne peut ni lire, ni modifier, ni usurper les factures d''Alice'
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select testh.assert_eq('bob ne voit aucune facture', (select count(*) from public.invoices), 0);
do $$ declare n int; begin
  update public.invoices set client_name = 'Hack';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'modification de facture d''autrui'; end if;
end $$;
select testh.expect_fail(
  $$insert into public.invoices (owner_id, client_id, client_name, items)
    values ('aaaaaaaa-0000-0000-0000-000000000001', gen_random_uuid(), 'Usurpation', '[{"name":"a","qty":1,"unit_price":10}]')$$,
  'forbidden');

-- ---------------------------------------------------------------------------
\echo '13. Découverte de contact : email exact / téléphone exact, email masqué'
select testh.assert_eq('email exact', (select count(*) from public.find_user_limited('alice@example.com')), 1);
select testh.assert_eq('téléphone avec espaces', (select count(*) from public.find_user_limited('+226 70 12 34 56')), 1);
select testh.assert_eq('email partiel', (select count(*) from public.find_user_limited('alice@example')), 0);
select testh.expect_fail($$select * from public.find_user_limited('ali')$$, 'invalid_query');
select testh.expect_fail($$select * from public.find_user_limited('0123456789')$$, 'invalid_query');
do $$ declare h text; begin
  select email_hint into h from public.find_user_limited('alice@example.com');
  if h <> 'a***@example.com' then raise exception 'email non masqué : %', h; end if;
end $$;
select testh.expect_fail($$select * from public.find_user('alice@example.com')$$, 'permission denied');

-- ---------------------------------------------------------------------------
\echo '14. Conversations : ouverture idempotente, pas d''écriture directe'
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select public.open_conversation('bbbbbbbb-0000-0000-0000-000000000002') as conv \gset
select testh.assert_eq('idempotence',
  (public.open_conversation('bbbbbbbb-0000-0000-0000-000000000002') = :'conv'::uuid)::int, 1);
select testh.expect_fail($$select public.open_conversation(auth.uid())$$, 'invalid_target');
select testh.expect_fail($$select public.open_conversation(gen_random_uuid())$$, 'user_not_found');
select testh.expect_fail(
  $$insert into public.conversations (user_a, user_b, created_by) values (auth.uid(), 'cccccccc-0000-0000-0000-000000000003', auth.uid())$$,
  'permission denied');

\echo '15. Messages : texte, instantané de facture construit par le serveur'
insert into public.messages (conversation_id, sender_id, kind, body)
  values (:'conv', auth.uid(), 'text', '  Bonjour Bob  ');
select testh.assert_eq('texte trimé',
  (select count(*) from public.messages where body = 'Bonjour Bob'), 1);
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, body) values (%L, auth.uid(), 'text', '   ')$$, :'conv'),
  'empty_message');

insert into public.messages (conversation_id, sender_id, kind, invoice_id)
  select :'conv', auth.uid(), 'invoice', id from public.invoices where client_name = 'Musa';
select testh.assert_eq('snapshot total',
  (select (invoice_snapshot ->> 'total')::bigint from public.messages where kind = 'invoice'), 870000);
select testh.assert_eq('snapshot vendeur',
  (select (invoice_snapshot ->> 'seller_name' = 'Boutique Alice')::int from public.messages where kind = 'invoice'), 1);

\echo '16. Impossible de forger un instantané ou de partager la facture d''un autre'
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, invoice_id, invoice_snapshot) values (%L, auth.uid(), 'invoice', gen_random_uuid(), '{"total":1}')$$, :'conv'),
  'permission denied');
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.invoices (owner_id, client_id, client_name, items)
  values (auth.uid(), gen_random_uuid(), 'FactureBob', '[{"name":"a","qty":1,"unit_price":10}]');
select id as bobinv from public.invoices where client_name = 'FactureBob' \gset
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, invoice_id) values (%L, auth.uid(), 'invoice', %L)$$, :'conv', :'bobinv'),
  'invoice_not_found');

\echo '17. L''instantané reste intact après modification de la facture'
select testh.expect_fail($$update public.invoices set items = '[{"name":"autre","qty":1,"unit_price":1}]'::jsonb where client_name = 'Musa'$$, 'invalid_discount');
update public.invoices set items = '[{"name":"autre","qty":1,"unit_price":1}]'::jsonb, discount = 0, advance = 0 where client_name = 'Musa';
select testh.assert_eq('total facture modifié', (select total from public.invoices where client_name = 'Musa'), 1 - 0);
select testh.assert_eq('snapshot inchangé',
  (select (invoice_snapshot ->> 'total')::bigint from public.messages where kind = 'invoice'), 870000);

\echo '18. Usurpation d''expéditeur et message dans une conversation étrangère'
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, body) values (%L, 'bbbbbbbb-0000-0000-0000-000000000002', 'text', 'faux')$$, :'conv'),
  'forbidden');
select testh.as_user('cccccccc-0000-0000-0000-000000000003');
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, body) values (%L, auth.uid(), 'text', 'intrus')$$, :'conv'),
  'forbidden');
select testh.assert_eq('carol ne lit rien', (select count(*) from public.messages), 0);
select testh.assert_eq('carol sans conversation', (select count(*) from public.conversations), 0);
select testh.expect_fail(format($$select public.mark_read(%L)$$, :'conv'), 'forbidden');
select testh.assert_eq('carol: liste vide', (select count(*) from public.my_conversations()), 0);
select testh.assert_eq('carol: info vide', (select count(*) from public.conversation_info(:'conv')), 0);

\echo '19. Messages immuables côté client'
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select testh.expect_fail($$update public.messages set body = 'modifié'$$, 'permission denied');
select testh.expect_fail($$update public.messages set read_at = now()$$, 'permission denied');
select testh.expect_fail($$delete from public.messages$$, 'permission denied');

\echo '20. Accusés de lecture : mark_read ne marque que les messages reçus'
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select testh.assert_eq('bob: 2 non lus', (select unread from public.my_conversations()), 2);
select public.mark_read(:'conv');
select testh.assert_eq('bob: 0 non lu', (select unread from public.my_conversations()), 0);
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select testh.assert_eq('alice: ses messages sont lus', (select count(*) from public.messages where read_at is not null), 2);

\echo '21. Messages vocaux : chemin obligatoirement dans le dossier de la conversation'
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, voice_path, voice_seconds) values (%L, auth.uid(), 'voice', 'autre/chemin.webm', 5)$$, :'conv'),
  'invalid_voice');
insert into public.messages (conversation_id, sender_id, kind, voice_path, voice_seconds)
  values (:'conv', auth.uid(), 'voice', :'conv' || '/abc.webm', 5);

\echo '22. Blocage : plus de messages, plus de découverte'
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select public.set_blocked('aaaaaaaa-0000-0000-0000-000000000001', true);
select testh.assert_eq('bob a bloqué alice', (select (blocked)::int from public.my_conversations()), 1);
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, body) values (%L, auth.uid(), 'text', 'salut')$$, :'conv'),
  'blocked');
select testh.assert_eq('alice ne retrouve plus bob', (select count(*) from public.find_user_limited('bob@example.com')), 0);
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select testh.expect_fail(
  format($$insert into public.messages (conversation_id, sender_id, kind, body) values (%L, auth.uid(), 'text', 'salut')$$, :'conv'),
  'blocked');
select public.set_blocked('aaaaaaaa-0000-0000-0000-000000000001', false);
insert into public.messages (conversation_id, sender_id, kind, body) values (:'conv', auth.uid(), 'text', 'de nouveau ok');

\echo '23. Stockage : avatars dans son dossier, vocaux réservés aux membres'
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
insert into storage.objects (bucket_id, name) values ('avatars', 'aaaaaaaa-0000-0000-0000-000000000001/a.jpg');
select testh.expect_fail(
  $$insert into storage.objects (bucket_id, name) values ('avatars', 'bbbbbbbb-0000-0000-0000-000000000002/a.jpg')$$,
  'row-level security');
insert into storage.objects (bucket_id, name) values ('voice', :'conv' || '/ok.webm');
select testh.expect_fail(
  $$insert into storage.objects (bucket_id, name) values ('voice', 'pas-un-uuid/x.webm')$$, 'row-level security');
select testh.as_user('cccccccc-0000-0000-0000-000000000003');
select testh.expect_fail(
  format($$insert into storage.objects (bucket_id, name) values ('voice', %L)$$, :'conv' || '/intrus.webm'),
  'row-level security');
select testh.assert_eq('carol ne voit aucun vocal', (select count(*) from storage.objects where bucket_id = 'voice'), 0);
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select testh.assert_eq('bob voit le vocal', (select count(*) from storage.objects where bucket_id = 'voice'), 1);

-- ---------------------------------------------------------------------------
\echo '24. Statistiques : réservées à l''admin, dédoublonnées côté serveur'
select testh.expect_fail($$select public.admin_stats(30)$$, 'forbidden');
select testh.expect_fail($$select * from public.app_events$$, 'permission denied');
select testh.expect_fail($$select * from public.audit_log$$, 'permission denied');
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select public.track_event('visit', 'dddddddd-0000-0000-0000-000000000001');
select public.track_event('visit', 'dddddddd-0000-0000-0000-000000000001');
select public.track_event('install', 'dddddddd-0000-0000-0000-000000000002');
select testh.expect_fail($$select public.track_event('invoice', gen_random_uuid())$$, 'invalid_event');
select testh.assert_eq('visites dédoublonnées', (public.admin_stats(30) -> 'totals' ->> 'visit')::bigint, 1);
select testh.assert_eq('installations', (public.admin_stats(30) -> 'totals' ->> 'install')::bigint, 1);
select testh.assert_eq('factures comptées par le serveur', (public.admin_stats(30) -> 'totals' ->> 'invoice')::bigint, 3);
select testh.assert_eq('série de 30 jours', jsonb_array_length(public.admin_stats(30) -> 'series'), 30);
select testh.assert_eq('aujourd''hui', (public.admin_stats(30) -> 'today' ->> 'invoice')::bigint, 3);

\echo '25. Corrections vocales : filtre chiffres, opt-in'
select public.submit_corrections('[{"heard":"malia","corrected":"Maria"},{"heard":"cinq 5","corrected":"x 5"},{"heard":"a@b","corrected":"ccc"}]'::jsonb);
reset role;
select testh.assert_eq('une seule correction retenue', (select count(*) from public.voice_corrections), 1);
set role authenticated;
select testh.as_user('aaaaaaaa-0000-0000-0000-000000000001');
update public.profiles set improve_opt_in = false where id = auth.uid();
select public.submit_corrections('[{"heard":"zzz","corrected":"yyy"}]'::jsonb);
reset role;
select testh.assert_eq('opt-out respecté', (select count(*) from public.voice_corrections), 1);
set role authenticated;

\echo '26. Suppression de compte : cascade complète'
select testh.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select public.delete_my_account();
reset role;
select testh.assert_eq('bob supprimé', (select count(*) from public.profiles where email = 'bob@example.com'), 0);
select testh.assert_eq('conversations supprimées', (select count(*) from public.conversations), 0);
select testh.assert_eq('messages supprimés', (select count(*) from public.messages), 0);
select testh.assert_eq('factures de bob supprimées', (select count(*) from public.invoices where client_name = 'FactureBob'), 0);

-- ---------------------------------------------------------------------------
\echo '27. Limitation de débit des recherches (30/heure) — erreurs 429 attendues ci-dessous'
set role authenticated;
select testh.as_user('cccccccc-0000-0000-0000-000000000003');
\set ON_ERROR_STOP off
\o /dev/null
select format('select 1 from public.find_user_limited(%L);', 'n' || i || '@example.com') from generate_series(1, 35) i \gexec
\o
\set ON_ERROR_STOP on
select testh.expect_fail($$select * from public.find_user_limited('x@example.com')$$, 'rate_limited');

-- ---------------------------------------------------------------------------
\echo '28. Inscription : nom complet enregistré dans le profil ; anciens profils intacts'
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('dddddddd-0000-0000-0000-000000000004', 'Dina@Example.com', '{"full_name": "  Dina   Kaboré\u0007 "}'),
  ('eeeeeeee-0000-0000-0000-000000000005', 'eve@example.com', null),
  ('ffffffff-0000-0000-0000-000000000006', 'fay@example.com', ('{"full_name": "' || repeat('x', 300) || '"}')::jsonb);
select testh.assert_eq('nom complet', (select display_name from public.profiles where email = 'dina@example.com'), 'Dina   Kaboré');
select testh.assert_eq('prénom', (select first_name from public.profiles where email = 'dina@example.com'), 'Dina');
select testh.assert_eq('sans métadonnées : profil créé, nom vide', (select display_name from public.profiles where email = 'eve@example.com'), ''::text);
select testh.assert_eq('nom trop long tronqué', (select char_length(display_name) from public.profiles where email = 'fay@example.com'), 100);
select testh.assert_eq('profil non onboardé', (select onboarded from public.profiles where email = 'dina@example.com'), false);
select testh.assert_eq('anciens profils inchangés', (select display_name from public.profiles where email = 'alice@example.com'), 'Alice A'::text);

-- ---------------------------------------------------------------------------
\echo '29. Mémoire des produits : isolation entre utilisateurs, écriture contrôlée'
reset role;
insert into auth.users (id, email) values
  ('a1a1a1a1-0000-0000-0000-000000000011', 'pa@example.com'),
  ('b2b2b2b2-0000-0000-0000-000000000022', 'pb@example.com'),
  ('c3c3c3c3-0000-0000-0000-000000000033', 'pc@example.com');
set role authenticated;
select testh.as_user('a1a1a1a1-0000-0000-0000-000000000011');
select public.remember_products('[{"name":"Sacs de ciment","unit":"sacs","price":5500,"heard":"sacs de simon"},{"name":"fer de 12","price":4500}]'::jsonb);
select public.remember_products('[{"name":"sacs de CIMENT","price":6000,"heard":"sac de simon"},{"name":"sacs de ciment","price":5500}]'::jsonb);
select testh.assert_eq('alice : 2 produits', (select count(*) from public.user_products), 2);
select testh.assert_eq('même produit (accents/majuscules) : fusionné, utilisations comptées', (select uses from public.user_products where name_key = 'sacs de ciment'), 3::bigint);
select testh.assert_eq('derniers prix distincts, le plus récent d''abord', (select prices::text from public.user_products where name_key = 'sacs de ciment'), '{5500,6000}');
select testh.assert_eq('façons de prononcer mémorisées', (select cardinality(aliases) from public.user_products where name_key = 'sacs de ciment'), 2);
select testh.assert_eq('unité conservée', (select unit from public.user_products where name_key = 'sacs de ciment'), 'sacs');
select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');
select testh.assert_eq('bob ne voit aucun produit d''alice', (select count(*) from public.user_products), 0);
select public.remember_products('[{"name":"sacs de ciment","price":9999}]'::jsonb);
select testh.assert_eq('bob a sa propre ligne', (select count(*) from public.user_products), 1);
select testh.assert_eq('prix de bob indépendants', (select prices::text from public.user_products), '{9999}');
delete from public.user_products where name_key = 'fer de 12';
select testh.as_user('a1a1a1a1-0000-0000-0000-000000000011');
select testh.assert_eq('bob ne peut pas supprimer les produits d''alice', (select count(*) from public.user_products), 2);
select testh.assert_eq('prix d''alice intacts', (select prices::text from public.user_products where name_key = 'sacs de ciment'), '{5500,6000}');
select testh.expect_fail($$insert into public.user_products (owner_id, name, name_key) values ('a1a1a1a1-0000-0000-0000-000000000011', 'x', 'x')$$, 'permission denied');
select testh.expect_fail($$update public.user_products set name = 'pirate'$$, 'permission denied');
select testh.expect_fail($$select public.remember_products('{"a":1}'::jsonb)$$, 'invalid_items');
select public.remember_products('[{"name":"   "},{"name":"12345"},{"name":"riz","price":-5},{"name":"riz","price":"abc"}]'::jsonb);
select testh.assert_eq('noms vides ou numériques ignorés ; prix invalides ignorés', (select count(*) from public.user_products), 3);
select testh.assert_eq('riz sans prix valide', (select cardinality(prices) from public.user_products where name_key = 'riz'), 0);
delete from public.user_products where name_key = 'riz';
select testh.assert_eq('alice supprime son produit', (select count(*) from public.user_products), 2);
reset role;
set role anon;
select testh.expect_fail($$select public.remember_products('[]'::jsonb)$$, 'permission denied');
select testh.expect_fail($$select * from public.user_products$$, 'permission denied');
reset role;
-- plafond de 500 produits par commerçant
insert into public.user_products (owner_id, name, name_key)
  select 'c3c3c3c3-0000-0000-0000-000000000033', 'p' || g, 'p' || g from generate_series(1, 500) g;
set role authenticated;
select testh.as_user('c3c3c3c3-0000-0000-0000-000000000033');
select public.remember_products('[{"name":"produit en trop"}]'::jsonb);
select testh.assert_eq('plafond de 500 produits', (select count(*) from public.user_products), 500);
reset role;

-- ---------------------------------------------------------------------------
\echo '30. Administration : accès réservé, statistiques réelles, suspension, journal'
reset role;
insert into auth.users (id, email) values ('dddddddd-0000-0000-0000-000000000044', 'admin@example.com');
update public.profiles set is_admin = true, display_name = 'Admin Test' where email = 'admin@example.com';
set role authenticated;
select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');   -- bob : utilisateur ordinaire
select testh.expect_fail($$select public.admin_overview()$$, 'forbidden');
select testh.expect_fail($$select public.admin_users('', 10, 0)$$, 'forbidden');
select testh.expect_fail($$select public.admin_health()$$, 'forbidden');
select testh.expect_fail($$select public.admin_audit(10)$$, 'forbidden');
select testh.expect_fail($$select public.admin_series(current_date - 7, current_date, 'day')$$, 'forbidden');
select testh.expect_fail($$select public.admin_theme_list()$$, 'forbidden');
select testh.expect_fail($$select public.admin_theme_save(null, 'x', '{"primary":"#112233"}'::jsonb)$$, 'forbidden');
select testh.expect_fail($$select public.admin_set_suspended('c3c3c3c3-0000-0000-0000-000000000033', true, 'test')$$, 'forbidden');
-- impossible de s'attribuer le rôle admin ou de se « dé-suspendre »
select testh.expect_fail($$update public.profiles set is_admin = true where id = auth.uid()$$, 'permission denied');
select testh.expect_fail($$update public.profiles set suspended_at = null where id = auth.uid()$$, 'permission denied');
select testh.expect_fail($$select * from public.app_themes$$, 'permission denied');
select testh.expect_fail($$select * from public.client_errors$$, 'permission denied');
select testh.expect_fail($$insert into storage.objects (bucket_id, name) values ('theme', 'themes/x/y.png')$$, 'row-level security');
reset role; set role anon;
select testh.expect_fail($$select public.admin_overview()$$, 'permission denied');
select testh.assert_eq('anon peut lire le thème publié (aucun thème pour l''instant)', (public.get_published_theme())::text, 'null');
reset role;
-- données réelles pour les statistiques
insert into public.app_events (id, user_id, kind) values
  (gen_random_uuid(), 'b2b2b2b2-0000-0000-0000-000000000022', 'visit'),
  (gen_random_uuid(), 'b2b2b2b2-0000-0000-0000-000000000022', 'share'),
  (gen_random_uuid(), 'c3c3c3c3-0000-0000-0000-000000000033', 'download'),
  (gen_random_uuid(), 'c3c3c3c3-0000-0000-0000-000000000033', 'download'),
  (gen_random_uuid(), 'c3c3c3c3-0000-0000-0000-000000000033', 'voice_dictation');
create temp table t_exp as select (select count(*) from public.profiles) as p, (select count(*) from public.invoices) as i, (select count(distinct user_id) from public.app_events where created_at >= date_trunc('day', now())) as d;
grant select on t_exp to authenticated;
set role authenticated;
select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');
select public.track_event('voice_confirm', gen_random_uuid());
select testh.expect_fail($$select public.track_event('admin', gen_random_uuid())$$, 'invalid_event');
select testh.as_user('dddddddd-0000-0000-0000-000000000044');   -- alice : administratrice
select testh.assert_eq('admin : total inscrits = profils réels', ((public.admin_overview())->'users'->>'total')::bigint, (select p from t_exp));
select testh.assert_eq('admin : factures = invoices réelles', ((public.admin_overview())->'invoices'->>'total')::bigint, (select i from t_exp));
select testh.assert_eq('admin : téléchargements comptés', ((public.admin_overview())->'invoices'->>'downloaded')::bigint, 2);
select testh.assert_eq('admin : partages comptés', ((public.admin_overview())->'invoices'->>'shared')::bigint, 1);
select testh.assert_eq('admin : usage vocal compté', ((public.admin_overview())->'conversations'->>'voice_confirmations')::bigint, 1);
select testh.assert_eq('admin : actifs du jour = utilisateurs distincts réels', ((public.admin_overview())->'users'->>'dau')::bigint, (select d from t_exp));
select testh.assert_eq('admin : séries sur 7 jours', jsonb_array_length(public.admin_series(current_date - 6, current_date, 'day')), 7);
select testh.assert_eq('admin : série mensuelle', jsonb_array_length(public.admin_series(current_date - 60, current_date, 'month')) >= 2, true);
select testh.expect_fail($$select public.admin_series(current_date, current_date - 3, 'day')$$, 'invalid_period');
select testh.assert_eq('admin : recherche par e-mail', jsonb_array_length(public.admin_users('pb@', 10, 0)), 1);
select testh.assert_eq('admin : la recherche traite % comme un caractère', jsonb_array_length(public.admin_users('%', 10, 0)), 0);
select testh.assert_eq('admin : santé : base > 0', ((public.admin_health())->>'db_bytes')::bigint > 0, true);
-- la liste des utilisateurs ne contient jamais de contenu privé
select testh.assert_eq('admin : pas de champs sensibles dans la liste', (select count(*) from jsonb_object_keys((public.admin_users('pb@', 1, 0))->0) k where k in ('items','body','password','token','phone')), 0);
-- suspension
select testh.expect_fail($$select public.admin_set_suspended('dddddddd-0000-0000-0000-000000000044', true, 'moi')$$, 'cannot_suspend_self');
select public.admin_set_suspended('c3c3c3c3-0000-0000-0000-000000000033', true, 'Abus signalé');
reset role;
select testh.assert_eq('carol suspendue', (select suspended_at is not null from public.profiles where email = 'pc@example.com'), true);
select testh.assert_eq('connexion de carol bloquée (banned_until)', (select banned_until > now() + interval '10 years' from auth.users where email = 'pc@example.com'), true);
set role authenticated;
select testh.as_user('c3c3c3c3-0000-0000-0000-000000000033');
select testh.expect_fail($$insert into public.invoices (owner_id, client_id, client_name, items) values (auth.uid(), gen_random_uuid(), 'X', '[{"name":"a","qty":1,"unit_price":10}]')$$, 'suspended');
select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select public.admin_set_suspended('c3c3c3c3-0000-0000-0000-000000000033', false, null);
reset role;
select testh.assert_eq('carol réactivée', (select suspended_at is null and (select banned_until from auth.users where email = 'pc@example.com') is null from public.profiles where email = 'pc@example.com'), true);
-- un admin n'est pas suspendable
update public.profiles set is_admin = true where email = 'pb@example.com';
set role authenticated; select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select testh.expect_fail($$select public.admin_set_suspended('b2b2b2b2-0000-0000-0000-000000000022', true, 'x')$$, 'cannot_suspend_admin');
reset role; update public.profiles set is_admin = false where email = 'pb@example.com';
set role authenticated; select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select testh.assert_eq('journal : suspension et réactivation tracées', (select count(*) from jsonb_array_elements(public.admin_audit(50)) a where a->>'action' in ('admin_suspend','admin_reactivate')), 2);
reset role;

\echo '31. Thèmes : validation, brouillon, publication, restauration, stockage'
set role authenticated; select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select testh.expect_fail($$select public.admin_theme_save(null, 'Mauvais', '{"primary":"red"}'::jsonb)$$, 'invalid_theme_value');
select testh.expect_fail($$select public.admin_theme_save(null, 'Mauvais', '{"css":"body{display:none}"}'::jsonb)$$, 'invalid_theme_key');
select testh.expect_fail($$select public.admin_theme_save(null, 'Mauvais', '{"radius_card":999}'::jsonb)$$, 'invalid_theme_value');
select testh.expect_fail($$select public.admin_theme_save(null, 'Mauvais', '{"chat_bg_image":"https://evil.example/x.png"}'::jsonb)$$, 'invalid_theme_value');
select testh.expect_fail($$select public.admin_theme_save(null, 'Mauvais', '[1]'::jsonb)$$, 'invalid_theme');
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
insert into t_ids select 'a', public.admin_theme_save(null, 'Bleu', '{"primary":"#0562D2","radius_card":12,"home_title":"Bonjour <b>chez nous</b>","chat_bg_opacity":40}'::jsonb);
insert into t_ids select 'b', public.admin_theme_save(null, 'Vert', '{"primary":"#0b8f58","bubble_mine":"#dcf8c6","card_style":"shadow"}'::jsonb);
select testh.assert_eq('couleur normalisée en minuscules', (select t->'config'->>'primary' from jsonb_array_elements(public.admin_theme_list()) t where t->>'id' = (select id from t_ids where k = 'a')::text), '#0562d2');
select testh.assert_eq('HTML retiré des textes', (select t->'config'->>'home_title' from jsonb_array_elements(public.admin_theme_list()) t where t->>'id' = (select id from t_ids where k = 'a')::text), 'Bonjour bchez nous/b');
select testh.assert_eq('rien de publié tant qu''on ne publie pas', (public.get_published_theme())::text, 'null');
select public.admin_theme_publish((select id from t_ids where k = 'a'));
select testh.assert_eq('thème A publié', (public.get_published_theme())->>'name', 'Bleu');
select testh.assert_eq('version 1', ((public.get_published_theme())->>'version')::bigint, 1);
select public.admin_theme_publish((select id from t_ids where k = 'b'));
select testh.assert_eq('thème B publié', (public.get_published_theme())->>'name', 'Vert');
select testh.assert_eq('A archivé (pas supprimé)', (select t->>'status' from jsonb_array_elements(public.admin_theme_list()) t where t->>'id' = (select id from t_ids where k = 'a')::text), 'archived');
select testh.expect_fail($$select public.admin_theme_delete_draft((select id from t_ids where k = 'a'))$$, 'not_a_draft');
select testh.expect_fail($$select public.admin_theme_publish((select id from t_ids where k = 'b'))$$, 'already_published');
select public.admin_theme_publish((select id from t_ids where k = 'a'));  -- restauration de l'ancien thème
select testh.assert_eq('restauration : A de nouveau publié', (public.get_published_theme())->>'name', 'Bleu');
select testh.assert_eq('restauration : version incrémentée', ((public.get_published_theme())->>'version')::bigint, 3);
select testh.assert_eq('un seul thème publié', (select count(*) from jsonb_array_elements(public.admin_theme_list()) t where t->>'status' = 'published'), 1);
select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');
select testh.assert_eq('un autre compte voit le thème publié', (public.get_published_theme())->'config'->>'primary', '#0562d2');
select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select testh.assert_eq('journal : publication, restauration tracées', (select count(*) from jsonb_array_elements(public.admin_audit(100)) a where a->>'action' in ('admin_theme_publish','admin_theme_restore')), 3);
select public.admin_theme_unpublish();
select testh.assert_eq('retour au design d''origine', (public.get_published_theme())::text, 'null');
-- stockage : seul un admin écrit dans le bucket « theme »
insert into storage.objects (bucket_id, name, owner) values ('theme', 'themes/aaaaaaaa-0000-0000-0000-00000000000a/bg.webp', auth.uid());
reset role;
select testh.assert_eq('admin : image de fond enregistrée', (select count(*) from storage.objects where bucket_id = 'theme'), 1);
set role authenticated;
select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');
select testh.expect_fail($$insert into storage.objects (bucket_id, name, owner) values ('theme', 'themes/x/pirate.webp', auth.uid())$$, 'row-level security');
delete from storage.objects where bucket_id = 'theme';
reset role;
select testh.assert_eq('utilisateur ordinaire ne supprime pas l''image', (select count(*) from storage.objects where bucket_id = 'theme'), 1);
set role authenticated; select testh.as_user('b2b2b2b2-0000-0000-0000-000000000022');
select testh.assert_eq('erreur client signalée', (select 1::bigint from (select public.report_client_error('TypeError: x is undefined', 'app.js:1')) q), 1);
reset role;
select testh.assert_eq('erreur enregistrée', (select count(*) from public.client_errors), 1);
set role authenticated; select testh.as_user('dddddddd-0000-0000-0000-000000000044');
select testh.assert_eq('admin lit les erreurs (24 h)', ((public.admin_health())->>'errors_24h')::bigint, 1);
reset role;

\echo 'TOUS LES TESTS SQL SONT PASSÉS'
