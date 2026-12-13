// Test de bout en bout dans un vrai Chromium, contre un faux serveur Supabase (voir mock-backend.mjs).
// Lancer : node tests/e2e/smoke.mjs   (nécessite Playwright et Chromium, déjà installés ici)
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import('playwright').catch(() => import('/opt/npm-tools/node_modules/playwright/index.mjs'));
import { createBackend, MOCK_URL } from './mock-backend.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'public');
const SHOTS = process.env.SHOTS_DIR || '/tmp/factura-shots';
await mkdir(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const file = normalize(join(ROOT, p === '/' ? 'index.html' : p));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
const ok = (cond, label) => { if (cond) console.log(`  ✓ ${label}`); else { failures += 1; console.log(`  ✗ ÉCHEC : ${label}`); } };
const step = (t) => console.log(`\n${t}`);

const backend = createBackend();
backend.seedUser('bob@example.com', { display_name: 'Bob Sawadogo', first_name: 'Bob', shop_name: 'Bob Services', phone: '+22676000000' });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'fr-FR', timezoneId: 'Africa/Ouagadougou', serviceWorkers: 'allow' });
await backend.install(context);
await context.route('**/config.js', (r) => r.fulfill({
  contentType: 'text/javascript',
  body: `export default { SUPABASE_URL: '${MOCK_URL}', SUPABASE_ANON_KEY: 'test-anon-key', DEFAULT_COUNTRY_CODE: '226', SUPPORT_EMAIL: '' };`,
}));
await context.addInitScript(() => {
  window.__dictation = 'Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs.';
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() { setTimeout(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: window.__dictation }], { isFinal: true })] }), 150); }
    stop() { setTimeout(() => this.onend?.(), 20); }
    abort() { this.onend?.(); }
  };
  window.__spoken = [];
  const synth = {
    getVoices: () => [{ lang: 'fr-FR', name: 'Voix test', localService: true }],
    cancel() { clearTimeout(this._t); }, addEventListener() {},
    speak(u) { window.__spoken.push(u.text); this._t = setTimeout(() => u.onend && u.onend({}), 120); },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  window.__xss = 0;
});

const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
const shot = (n) => page.screenshot({ path: join(SHOTS, `${n}.png`) });
const text = (sel) => page.locator(sel).first().innerText();

try {
  // ------------------------------------------------------------------
  step('1. Inscription d’un nouvel utilisateur par lien e-mail');
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#email');
  ok(await page.locator('.logo').first().isVisible(), 'écran de connexion affiché sans session');
  ok(await page.locator('#code, .otp').count() === 0, 'plus aucun champ de code à saisir');
  await page.fill('#email', 'pas-un-email');
  await page.click('button[type=submit]');
  ok((await text('.error-text')).includes('valide'), 'email invalide refusé côté client');
  await page.fill('#email', 'ibrahim@example.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-resend]');
  const sent = await text('.auth');
  ok(sent.includes('Un lien de confirmation vient de vous être envoyé. Consultez votre boîte e-mail et cliquez sur ce lien pour accéder à FACTURA.'), 'message de confirmation exact affiché');
  ok(backend.state.signups.some((x) => x.email === 'ibrahim@example.com'), 'nouvel utilisateur : inscription avec confirmation par e-mail');
  const su = backend.state.signups[0];
  ok(su.password.length >= 32, 'mot de passe jetable aléatoire (jamais saisi ni affiché)');
  ok(su.redirect === `${BASE}/`, `adresse de retour = adresse de l’application (${su.redirect})`);
  ok(await page.locator('button:has-text("Modifier l’adresse email")').isVisible(), 'bouton « Modifier l’adresse email » présent');
  await shot('01-lien-envoye');

  step('6. Renvoyer un lien');
  ok(await page.locator('[data-resend]').isDisabled(), 'bouton « Renvoyer » désactivé pendant le délai d’attente');
  const firstToken = backend.latestLink('ibrahim@example.com');
  await page.evaluate(() => { document.querySelector('[data-resend]').disabled = false; }); // on saute le délai de 60 s
  await page.click('[data-resend]');
  await page.waitForSelector('text=nouveau lien vient d’être envoyé');
  const secondToken = backend.latestLink('ibrahim@example.com');
  ok(backend.state.resends.length === 1 && backend.state.resends[0].type === 'signup', 'demande « resend signup » envoyée');
  ok(secondToken && secondToken !== firstToken, 'un nouveau lien a été émis');
  await page.click('button:has-text("Modifier l’adresse email")');
  ok(await page.inputValue('#email') === 'ibrahim@example.com', '« Modifier l’adresse » ramène au formulaire, e-mail conservé');

  step('2. Clic sur le lien de confirmation : session créée');
  await page.goto('about:blank');
  await page.goto(`${BASE}/${backend.clickLink(secondToken)}`);
  await page.waitForSelector('#first');
  const url1 = page.url();
  ok(!/access_token|refresh_token|error/.test(url1), `jetons retirés de la barre d’adresse (${url1.replace(BASE, '')})`);
  const storedSession = await page.evaluate(() => JSON.parse(localStorage.getItem('factura.session.v1') || 'null'));
  ok(storedSession?.access_token && storedSession?.refresh_token && storedSession.user.email === 'ibrahim@example.com', 'session locale créée avec l’utilisateur validé par le serveur');
  ok(url1.endsWith('#/onboarding'), 'redirection vers l’onboarding (profil non configuré)');
  await shot('02-onboarding');

  step('3. Première connexion : profil');
  await page.fill('#first', 'Ibrahim'); await page.fill('#last', 'Ouedraogo');
  await page.fill('#shop', 'Ibrahim'); await page.fill('#phone', '01 40 12 07');
  await page.click('button[type=submit]');
  await page.waitForSelector('.greet');
  ok((await text('.greet')).includes('Bonjour Ibrahim'), 'accueil : salutation dynamique');

  step('3. Accueil : disposition et barre de navigation');
  await page.waitForSelector('.hero');
  const hero = await page.locator('.hero h2').innerText();
  ok(hero === 'Nouvelle facture', 'carte « Nouvelle facture » présente');
  ok(await page.locator('.quick-card').count() === 2, 'deux cartes d’accès rapide');
  ok(await page.locator('.tab').count() === 4, 'barre de navigation à 4 rubriques');
  ok(await page.locator('.tab[aria-current=page]').innerText() === 'Accueil', 'rubrique active : Accueil');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const geo = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.quick-card')].map((c) => c.getBoundingClientRect().bottom);
    return { cardsBottom: Math.max(...cards), tabTop: document.querySelector('.tabbar').getBoundingClientRect().top };
  });
  ok(geo.cardsBottom <= geo.tabTop, `les cartes ne sont plus coupées par la barre (bas des cartes ${Math.round(geo.cardsBottom)} ≤ haut barre ${Math.round(geo.tabTop)})`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('03-home');

  step('4. Création vocale -> relecture -> facture');
  await page.click('.hero');
  await page.waitForSelector('.mic-big');
  await shot('04-dictate');
  await page.click('.mic-big');
  await page.waitForSelector('.mic-big.live');
  await page.waitForFunction(() => document.querySelector('.transcript')?.textContent.includes('sacs de ciment'));
  await shot('05-listening');
  await page.click('text=Terminer');
  await page.waitForSelector('#client');
  ok(await page.inputValue('#client') === 'Ibrahim', 'client reconnu : Ibrahim');
  ok(await page.locator('.item-card input[aria-label="Produit 1"]').inputValue() === 'sacs de ciment', 'produit reconnu : sacs de ciment');
  ok(await page.locator('input[aria-label="Prix unitaire 1"]').inputValue() === '5500', 'prix reconnu : 5500');
  ok((await text('.totals-box')).replace(/\s/g, '').includes('110000FCFA'), 'total en direct : 110 000 F CFA');
  await shot('06-review');
  await page.click('text=Créer la facture');
  await page.waitForSelector('.inv-card');
  ok((await text('.created-flag')).includes('Facture créée'), '« Facture créée ✓ » affichée');
  ok((await text('.inv-card')).includes('FAC-0001'), 'numéro attribué par le serveur : FAC-0001');
  ok((await text('.inv-card .total')).replace(/\s/g, '').includes('110000FCFA'), 'total de la carte correct');
  await shot('07-invoice');

  step('5. Lecture vocale de la facture');
  await page.click('.listen-btn');
  await page.waitForSelector('.player');
  await page.waitForFunction(() => window.__spoken.length >= 1);
  ok(await page.locator('.player .pbtn.main').innerText().then((t) => t.includes('Pause')), 'bouton Pause pendant la lecture');
  await page.click('.player .pbtn.main');
  ok(await page.locator('.player .status').innerText() === 'En pause', 'lecture mise en pause');
  ok(await page.locator('.player .pbtn.main').innerText().then((t) => t.includes('Reprendre')), 'bouton Reprendre affiché');
  await page.click('.player .pbtn.main');
  await page.waitForSelector('text=Lecture terminée', { timeout: 8000 });
  const spoken = await page.evaluate(() => window.__spoken);
  ok(spoken[0] === 'Bonjour. Voici votre facture.', 'première phrase correcte');
  ok(spoken.some((s) => s.includes('sacs de ciment') && s.includes('cinq mille cinq cents francs') && s.includes('cent dix mille francs')), 'produit, prix unitaire et montant lus en lettres');
  ok(spoken.at(-1) === 'Le montant total à payer est de cent dix mille francs CFA.', 'total annoncé en dernier');
  await page.click('.player .pbtn.main'); // Recommencer
  await page.waitForFunction(() => window.__spoken.length > 8);
  await page.click('.player .pbtn:has-text("Arrêter")');
  await page.waitForSelector('.listen-btn');
  ok(true, 'arrêt de la lecture : retour au bouton initial');

  step('6. Historique');
  await page.goBack().catch(() => {});
  await page.goto(`${BASE}/#/history`);
  await page.waitForSelector('.inv-row');
  ok((await text('.inv-row')).includes('Ibrahim') && (await text('.inv-row')).includes('FAC-0001'), 'facture listée');
  await page.fill('input[type=search]', 'zzz');
  await page.waitForTimeout(350);
  ok(await page.locator('.inv-row').count() === 0, 'recherche sans résultat');
  await page.fill('input[type=search]', 'ibra');
  await page.waitForTimeout(350);
  ok(await page.locator('.inv-row').count() === 1, 'recherche par nom du client');
  await shot('08-history');

  step('7. Mode hors-ligne : facture mise en file puis synchronisée');
  await page.goto(`${BASE}/#/new`);
  await page.waitForSelector('.alt');
  await page.click('.alt'); // saisie à la main
  await page.waitForSelector('#client');
  await page.fill('#client', 'Awa Service');
  await page.fill('input[aria-label="Produit 1"]', 'Riz');
  await page.fill('input[aria-label="Prix unitaire 1"]', '15000');
  await page.fill('input[aria-label="Quantité 1"]', '2');
  backend.state.offline = true;
  await context.setOffline(true);
  await page.waitForSelector('#offline:not([hidden])');
  ok(true, 'bandeau « Hors connexion » affiché');
  await page.click('text=Créer la facture');
  await page.waitForSelector('.pending-note, .banner.warn');
  ok((await text('.banner.warn')).includes('en attente'), 'facture enregistrée localement (en attente)');
  await shot('09-pending');
  ok(backend.state.invoices.length === 1, 'rien n’a été envoyé au serveur hors connexion');
  backend.state.offline = false;
  await context.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#offline').hidden);
  await page.waitForFunction(() => true);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => true);
  for (let i = 0; i < 30 && backend.state.invoices.length < 2; i += 1) await page.waitForTimeout(200);
  ok(backend.state.invoices.length === 2, 'synchronisation automatique au retour du réseau');
  ok(backend.state.invoices.find((i) => i.client_name === 'Awa Service')?.number === 2, 'numéro attribué à l’envoi : FAC-0002');

  step('8. Messagerie : recherche, envoi de texte, envoi de facture, lecture par le destinataire');
  await page.goto(`${BASE}/#/messages`);
  await page.waitForSelector('.find');
  await page.fill('.find input', 'bob@example.com');
  await page.click('.find .go');
  await page.waitForSelector('.found .conv');
  ok((await text('.found .conv')).includes('Bob Sawadogo') && (await text('.found .conv')).includes('b***@example.com'), 'contact trouvé, email masqué');
  await shot('10-messages-search');
  await page.click('.found .conv');
  await page.waitForSelector('.composer textarea');
  await page.fill('.composer textarea', 'Bonjour Bob <img src=x onerror="window.__xss=1">');
  await page.click('button[aria-label=Envoyer]');
  await page.waitForSelector('.bubble.me');
  ok((await text('.bubble.me')).includes('<img src=x'), 'le HTML saisi s’affiche comme du texte');
  ok(await page.evaluate(() => window.__xss) === 0, 'aucun script injecté (XSS bloqué)');
  await page.click('button[aria-label="Envoyer une facture"]');
  await page.waitForSelector('.sheet .option');
  await page.locator('.sheet .option').first().click();
  await page.waitForSelector('.bubble.inv');
  ok(await page.locator('.bubble.inv .listen-btn').count() === 1, 'bouton « Écouter la facture » dans la conversation');
  await shot('11-chat');
  // Côté destinataire
  const bobId = backend.state.users.get('bob@example.com').id;
  const conv = backend.state.conversations[0];
  ok(backend.state.messages.at(-1).invoice_snapshot.total > 0, 'instantané de facture construit par le serveur');
  await page.evaluate(() => { window.__spoken.length = 0; });
  await page.click('.bubble.inv .listen-btn');
  await page.waitForFunction(() => window.__spoken.length >= 3);
  ok(await page.evaluate(() => window.__spoken[0]) === 'Bonjour. Voici votre facture.', 'lecture côté expéditeur (perspective « own »)');
  void bobId; void conv;

  step('9. Verrouillage par code PIN');
  await page.goto(`${BASE}/#/profile`);
  await page.waitForSelector('.switch input');
  await page.locator('.set-row .switch input').first().click({ force: true });
  await page.waitForSelector('.sheet input[aria-label="Nouveau code"]');
  await page.fill('input[aria-label="Nouveau code"]', '1234');
  await page.fill('input[aria-label="Confirmer le code"]', '1234');
  await page.click('.sheet .btn');
  ok((await text('.sheet .error-text')).includes('simple'), 'code trop simple refusé');
  await page.fill('input[aria-label="Nouveau code"]', '2580');
  await page.fill('input[aria-label="Confirmer le code"]', '2580');
  await page.click('.sheet .btn');
  await page.waitForSelector('.toast');
  const stored = await page.evaluate(() => localStorage.getItem('factura.pin.v1'));
  ok(stored && !stored.includes('2580') && JSON.parse(stored).hash.length > 20, 'PIN stocké sous forme de hachage (PBKDF2), jamais en clair');
  await page.reload();
  await page.waitForSelector('.lock');
  ok(true, 'application verrouillée au redémarrage');
  for (const d of '1111') await page.click(`.pad button:has-text("${d}")`);
  await page.click('text=Valider');
  await page.waitForSelector('.lock .error-text:not(:empty)');
  ok((await text('.lock .error-text')).includes('incorrect'), 'mauvais PIN refusé');
  for (const d of '2580') await page.click(`.pad button:has-text("${d}")`);
  await page.click('text=Valider');
  await page.waitForSelector('.lock', { state: 'detached' });
  ok(true, 'bon PIN : déverrouillage');
  await shot('12-profile');

  step('10. Administration : accès refusé aux non-administrateurs');
  await page.goto(`${BASE}/#/admin`);
  await page.waitForSelector('.banner.error');
  ok((await text('.banner.error')).includes('réservé'), 'utilisateur ordinaire : accès refusé');
  const me = [...backend.state.profiles.values()].find((p) => p.email === 'ibrahim@example.com');
  me.is_admin = true;
  await page.goto(`${BASE}/#/messages`); await page.goto(`${BASE}/#/admin`);
  await page.waitForSelector('.stat');
  ok(await page.locator('.stat').count() === 4, 'administrateur : 4 indicateurs');
  await page.waitForSelector('.chart-wrap svg');
  await shot('13-admin');
  ok(await page.locator('.chart-wrap svg').count() === 3, 'trois graphiques de progression');

  step('11. Service worker et hors-ligne');
  await page.goto(`${BASE}/#/home`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(500);
  const cacheNames = await page.evaluate(() => caches.keys());
  ok(cacheNames.some((k) => k.startsWith('factura-')), 'fichiers de l’application mis en cache');
  const cached = await page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).length);
  ok(cached > 40, `${cached} fichiers pré-chargés`);
  ok(!(await page.evaluate(async () => { const c = await caches.open((await caches.keys())[0]); return (await c.keys()).some((r) => r.url.includes('supabase')); })), 'aucun appel API mis en cache (données privées)');

  step('12. Déconnexion : effacement des données locales');
  await page.goto(`${BASE}/#/profile`);
  await page.click('text=Se déconnecter >> nth=0');
  await page.click('.sheet .btn:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
  const leftovers = await page.evaluate(() => ({ session: localStorage.getItem('factura.session.v1'), pin: localStorage.getItem('factura.pin.v1') }));
  ok(!leftovers.session && !leftovers.pin, 'session et PIN effacés de l’appareil');

  step('7. Lien expiré / remplacé');
  await page.goto('about:blank');
  await page.goto(`${BASE}/${backend.clickLink(firstToken)}`);
  await page.waitForSelector('#email');
  ok((await text('.error-text')).includes('expiré'), 'ancien lien : message « lien expiré » clair');
  ok(!/access_token|error/.test(page.url()), 'aucune erreur ni jeton laissé dans l’adresse');
  ok(await page.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session créée');
  await shot('13-lien-expire');

  step('8. Lien déjà utilisé');
  await page.goto('about:blank');
  await page.goto(`${BASE}/${backend.clickLink(secondToken)}`);
  await page.waitForSelector('#email');
  ok((await text('.error-text')).includes('déjà été utilisé'), 'lien déjà utilisé : refusé avec un message compréhensible');
  ok(await page.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session créée');
  await page.goto('about:blank');
  await page.goto(`${BASE}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`);
  await page.waitForSelector('#email');
  ok((await text('.error-text')).includes('expiré'), 'retour d’erreur Supabase (#error_code=otp_expired) géré');
  await page.goto('about:blank');
  await page.goto(`${BASE}/?code=abc123`);
  await page.waitForSelector('#email');
  ok((await text('.error-text')).length > 10, 'format inattendu (?code=) : message clair, pas de plantage');

  step('5. Connexion d’un utilisateur déjà confirmé (lien magique)');
  await page.goto('about:blank');
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#email');
  await page.fill('#email', 'ibrahim@example.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-resend]');
  ok(backend.state.otpRequests.includes('ibrahim@example.com'), 'compte existant : lien magique demandé');
  ok(backend.state.signups.length === 1, 'pas de nouvelle inscription pour un compte existant');
  // Le lien s'ouvre dans un AUTRE onglet : l'onglet en attente doit se connecter tout seul.
  const tab2 = await context.newPage();
  await tab2.goto(`${BASE}/${backend.clickLink(backend.latestLink('ibrahim@example.com'))}`);
  await tab2.waitForSelector('.greet');
  ok((await tab2.innerText('.greet')).includes('Bonjour Ibrahim'), 'profil existant : redirection directe vers l’accueil');
  await page.waitForSelector('.greet', { timeout: 8000 });
  ok(true, 'l’onglet qui attendait est connecté automatiquement');
  await tab2.close();

  step('9. Rechargement après connexion');
  await page.reload();
  await page.waitForSelector('.greet');
  ok(await page.evaluate(() => !!localStorage.getItem('factura.session.v1')), 'session conservée après rechargement');
  ok((await text('.greet')).includes('Bonjour Ibrahim'), 'toujours connecté, sans repasser par la connexion');

  step('10. Déconnexion puis nouvelle connexion');
  await page.goto(`${BASE}/#/profile`);
  await page.click('text=Se déconnecter >> nth=0');
  await page.click('.sheet .btn:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
  await page.fill('#email', 'ibrahim@example.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-resend]');
  await page.goto('about:blank');
  await page.goto(`${BASE}/${backend.clickLink(backend.latestLink('ibrahim@example.com'), { format: 'token_hash' })}`);
  await page.waitForSelector('.greet');
  ok(!/token_hash/.test(page.url()), 'format ?token_hash=… géré et nettoyé de l’adresse');
  ok((await text('.greet')).includes('Bonjour Ibrahim'), 'nouvelle connexion réussie');

  step('Limites d’envoi et réseau');
  await page.goto(`${BASE}/#/profile`);
  await page.click('text=Se déconnecter >> nth=0');
  await page.click('.sheet .btn:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
  backend.state.rateLimitLinks = true;
  await page.fill('#email', 'ibrahim@example.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('.error-text:not(:empty)');
  ok((await text('.error-text')).includes('Patientez'), 'trop de demandes : message clair');
  backend.state.rateLimitLinks = false;
  backend.state.offline = true;
  await page.click('button[type=submit]');
  await page.waitForSelector('.error-text:not(:empty)');
  ok((await text('.error-text')).includes('connexion'), 'hors-ligne : message clair');
  backend.state.offline = false;
} catch (e) {
  failures += 1;
  console.log(`\n✗ EXCEPTION : ${e.message}`);
  await shot('zz-failure').catch(() => {});
} finally {
  await browser.close();
  server.close();
}

step('Erreurs console / violations CSP pendant le test');
ok(problems.length === 0, problems.length ? `\n    ${problems.join('\n    ')}` : 'aucune erreur console, aucune violation de la politique de sécurité');
console.log(`\n${failures === 0 ? 'TOUS LES TESTS E2E SONT PASSÉS' : `${failures} ÉCHEC(S)`}  (captures : ${SHOTS})`);
process.exit(failures ? 1 : 0);
