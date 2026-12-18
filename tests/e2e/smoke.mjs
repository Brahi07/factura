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
backend.seedUser('ancien@example.com', { display_name: 'Ancien Client', first_name: 'Ancien', shop_name: 'Ancien Commerce', invoice_seq: 1 });
backend.state.invoices.push({ id: 'legacy-inv-1', owner_id: backend.state.users.get('ancien@example.com').id, client_id: 'legacy-c1', number: 1, client_name: 'Client Historique', items: [{ name: 'riz', qty: 2, unit: null, unit_price: 1000, amount: 2000 }], subtotal: 2000, discount: 0, total: 2000, advance: 0, balance: 2000, note: null, issued_on: '2026-10-01', source: 'manual', created_at: '2026-10-01T10:00:00.000Z', updated_at: '2026-10-01T10:00:00.000Z' });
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
    // continuous = dictée : dit __dictation. Sinon (réponse courte à l'assistant) : prend la réponse suivante de __answers, silence si vide.
    start() {
      setTimeout(() => {
        const say = (t) => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
        if (this.continuous) { say(window.__dictation); return; }
        const next = window.__answers.shift();
        if (next !== undefined) say(next);
        setTimeout(() => this.onend?.(), 10);
      }, 150);
    }
    stop() { setTimeout(() => this.onend?.(), 20); }
    abort() { this.onend?.(); }
  };
  window.__spoken = [];
  window.__answers = [];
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
const shot = (n) => (active || page).screenshot({ path: join(SHOTS, `${n}.png`) });
let active = null;
const own = () => backend.state.invoices.filter((i) => i.client_id !== 'legacy-c1');
const text = (sel) => (active || page).locator(sel).first().innerText();

try {
  // ------------------------------------------------------------------
  step('8. Accès sans connexion');
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#email');
  ok(await page.locator('#password').count() === 1 && await page.locator('#code').count() === 0, 'écran de connexion : e-mail + mot de passe');
  for (const route of ['#/history', '#/profile', '#/new', '#/messages', '#/admin', '#/invoice/abc', '#/password', '#/reset-password']) {
    await page.goto('about:blank').catch(() => {}); await page.goto(`${BASE}/${route}`);
    await page.waitForSelector('#email');
    ok(page.url().endsWith('#/login'), `${route} sans connexion : redirigé vers la connexion`);
  }
  ok(await page.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session créée');

  step('1. Inscription d’un nouvel utilisateur');
  await page.click('text=Pas encore de compte ? S’inscrire');
  await page.waitForSelector('#fullname');
  await shot('01-inscription');
  ok(await page.locator('button:has-text("Créer mon compte")').isVisible() && await page.locator('text=Déjà un compte ? Se connecter').isVisible(), 'champs et liens demandés présents');
  const tryForm = async (n, e, p1, p2) => {
    await page.fill('#fullname', n); await page.fill('#email', e); await page.fill('#password', p1); await page.fill('#password2', p2);
    await page.click('button[type=submit]');
  };
  await tryForm('', 'ibrahim@example.com', 'MotDePasse42', 'MotDePasse42');
  ok((await page.locator('.error-text').first().innerText()).includes('nom complet'), 'nom vide refusé');
  await tryForm('Ibrahim Ouedraogo', 'pas-un-email', 'MotDePasse42', 'MotDePasse42');
  ok((await text('#email ~ .error-text, .field:has(#email) .error-text')).includes('valide'), 'e-mail invalide refusé');
  await tryForm('Ibrahim Ouedraogo', 'ibrahim@example.com', 'court1', 'court1');
  ok((await text('.field:has(#password) .error-text')).includes('8 caractères'), 'mot de passe trop court refusé');
  await tryForm('Ibrahim Ouedraogo', 'ibrahim@example.com', 'abcdefghij', 'abcdefghij');
  ok((await text('.field:has(#password) .error-text')).includes('chiffre'), 'mot de passe sans chiffre refusé');
  await tryForm('Ibrahim Ouedraogo', 'ibrahim@example.com', 'MotDePasse42', 'MotDePasse43');
  ok((await text('.field:has(#password2) .error-text')).includes('ne correspondent pas'), 'mots de passe différents refusés');
  ok(backend.state.signups.length === 0, 'aucune requête envoyée tant que le formulaire est invalide');
  await tryForm('Ibrahim Ouedraogo', 'ibrahim@example.com', 'MotDePasse42', 'MotDePasse42');
  await page.waitForSelector('[data-resend]');
  ok((await text('.auth')).includes('Un e-mail de vérification vient de vous être envoyé'), 'écran « vérifiez votre boîte e-mail »');
  const su = backend.state.signups[0];
  ok(su.email === 'ibrahim@example.com' && su.fullName === 'Ibrahim Ouedraogo', 'signUp appelé avec e-mail et nom complet');
  ok(su.redirect === `${BASE}/`, `adresse de retour = adresse de l’application (${su.redirect})`);
  ok(backend.state.profiles.get(backend.state.users.get('ibrahim@example.com').id).display_name === 'Ibrahim Ouedraogo', 'nom complet enregistré dans le profil');
  ok(await page.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session ouverte avant la vérification');
  const leaked = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('MotDePasse42'));
  ok(!leaked, 'le mot de passe n’est jamais stocké sur l’appareil');
  await shot('01-verifiez-email');
  const t1 = backend.latestLink('ibrahim@example.com');
  await page.evaluate(() => { document.querySelector('[data-resend]').disabled = false; });
  await page.click('[data-resend]');
  await page.waitForSelector('text=E-mail de vérification renvoyé');
  const t2 = backend.latestLink('ibrahim@example.com');
  ok(backend.state.resends.length === 1 && t2 !== t1, 'renvoi de l’e-mail de vérification : nouveau lien émis');

  step('9. Compte non vérifié : accès refusé');
  await page.goto('about:blank').catch(() => {}); await page.goto(`${BASE}/`);
  await page.waitForSelector('#email');
  await page.fill('#email', 'ibrahim@example.com'); await page.fill('#password', 'MotDePasse42');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Renvoyer l’e-mail de vérification');
  ok((await text('.form-error')).includes('pas encore vérifiée'), 'connexion refusée : « adresse non vérifiée »');
  ok(await page.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session créée');
  await page.goto('about:blank').catch(() => {}); await page.goto(`${BASE}/#/home`);
  await page.waitForSelector('#email');
  ok(page.url().endsWith('#/login'), 'accès direct aux pages privées impossible');
  await page.fill('#email', 'ibrahim@example.com'); await page.fill('#password', 'MotDePasse42');
  await page.click('button[type=submit]');
  await page.click('text=Renvoyer l’e-mail de vérification');
  await page.waitForSelector('text=E-mail de vérification renvoyé');
  const t3 = backend.latestLink('ibrahim@example.com');
  ok(backend.state.resends.length === 2 && t3 !== t2, 'nouvel e-mail de confirmation demandé depuis la connexion');
  await page.goto('about:blank').catch(() => {});
  await page.goto(`${BASE}/${backend.clickLink(t2)}`);
  await page.waitForSelector('#email');
  ok((await text('.form-error')).includes('expiré'), 'ancien lien de vérification : message « expiré » clair');

  step('2. Clic sur le lien de vérification');
  await page.goto('about:blank').catch(() => {});
  await page.goto(`${BASE}/${backend.clickLink(t3)}`);
  await page.waitForSelector('#first');
  ok(!/access_token|refresh_token|error/.test(page.url()), `jetons retirés de la barre d’adresse (${page.url().replace(BASE, '')})`);
  const storedSession = await page.evaluate(() => JSON.parse(localStorage.getItem('factura.session.v1') || 'null'));
  ok(storedSession?.access_token && storedSession.user.email === 'ibrahim@example.com' && storedSession.user.confirmed === true, 'session créée, adresse vérifiée par le serveur');
  ok(page.url().endsWith('#/onboarding'), 'redirection vers l’onboarding (profil à compléter)');
  ok(await page.inputValue('#first') === 'Ibrahim' && await page.inputValue('#last') === 'Ouedraogo', 'nom complet de l’inscription repris dans le profil');
  await shot('02-onboarding');

  step('3. Première connexion : profil');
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
  await page.click('.actions .btn:has-text("Pause")'); // on arrête de parler...
  await page.waitForSelector('.actions #create-voice:not([disabled])'); // ...et le bouton ne s'active qu'à la VRAIE fin de reconnaissance
  await page.click('.actions .btn:has-text("Créer la facture")');
  await page.waitForSelector('#client');
  ok(await page.inputValue('#client') === 'Ibrahim', 'client reconnu : Ibrahim');
  ok((await text('.item-card .card-name')) === 'sacs de ciment', 'produit reconnu : sacs de ciment');
  ok((await text('.item-card .card-sub')).replace(/\s/g, '').includes('20×5500FCFA'), 'quantité et prix reconnus : 20 × 5 500 F CFA');
  await page.waitForFunction(() => !document.querySelector('.assistant-state')?.textContent); // l'assistant s'arrête après deux silences
  ok((await text('.totals-box')).replace(/\s/g, '').includes('110000FCFA'), 'total en direct : 110 000 F CFA');
  await shot('06-review');
  await page.click('#save');
  await page.waitForSelector('.inv-card');
  ok((await text('.created-flag')).includes('Facture créée'), '« Facture créée ✓ » affichée');
  ok((await text('.inv-card')).includes('FAC-0001'), 'numéro attribué par le serveur : FAC-0001');
  ok((await text('.inv-card .total')).replace(/\s/g, '').includes('110000FCFA'), 'total de la carte correct');
  await shot('07-invoice');

  step('5. Lecture vocale de la facture');
  await page.evaluate(() => { window.__spoken.length = 0; });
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
  const uniq = [...new Set(spoken)]; // la reprise après pause relit la phrase interrompue (jamais celles déjà terminées)
  ok(/^Client : /.test(uniq[0]) && uniq.length === 2, 'lecture simple : le client, puis le produit (rien d’autre)');
  ok(!spoken.some((x) => /Bonjour|Facture numéro|Établie|Cette facture contient|montant total/.test(x)), 'ni numéro, ni date, ni introduction, ni conclusion');
  ok(spoken.some((s) => s.includes('sacs de ciment') && s.includes('cinq mille cinq cents francs') && s.includes('cent dix mille francs')), 'produit, prix unitaire et montant lus en lettres');
  ok(/l’unité, total cent dix mille francs\.$/.test(spoken.at(-1)), 'le produit se termine par son total');
  await page.click('.player .pbtn.main'); // Recommencer
  await page.waitForFunction(() => window.__spoken.length >= 5);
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
  await page.click('#save');
  await page.waitForSelector('.pending-note, .banner.warn');
  ok((await text('.banner.warn')).includes('en attente'), 'facture enregistrée localement (en attente)');
  await shot('09-pending');
  ok(own().length === 1, 'rien n’a été envoyé au serveur hors connexion');
  backend.state.offline = false;
  await context.setOffline(false);
  await page.waitForFunction(() => document.querySelector('#offline').hidden);
  await page.waitForFunction(() => true);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => true);
  for (let i = 0; i < 30 && own().length < 2; i += 1) await page.waitForTimeout(200);
  ok(own().length === 2, 'synchronisation automatique au retour du réseau');
  ok(own().find((i) => i.client_name === 'Awa Service')?.number === 2, 'numéro attribué à l’envoi : FAC-0002');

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
  await page.waitForFunction(() => window.__spoken.length >= 2);
  ok(await page.evaluate(() => /^Client : /.test(window.__spoken[0])), 'lecture dans la conversation : commence directement par le client');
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
  ok((await text('.banner.error')).includes('réservé aux administrateurs'), 'utilisateur ordinaire : accès refusé');
  const me = [...backend.state.profiles.values()].find((p) => p.email === 'ibrahim@example.com');
  me.is_admin = true;
  await page.goto(`${BASE}/#/messages`); await page.goto(`${BASE}/#/admin`);
  await page.waitForSelector('.stat-tile');
  ok(await page.locator('.stat-grid').count() >= 4, 'administrateur : groupes d’indicateurs affichés');
  await page.waitForSelector('.chart-wrap svg');
  await shot('13-admin');
  ok(await page.locator('.chart-wrap svg').count() === 5, 'cinq graphiques d’évolution');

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
  await page.click('[aria-label="Se déconnecter"] >> nth=0');
  await page.click('.sheet .btn:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
  const leftovers = await page.evaluate(() => ({ session: localStorage.getItem('factura.session.v1'), pin: localStorage.getItem('factura.pin.v1') }));
  ok(!leftovers.session && !leftovers.pin, 'session et PIN effacés de l’appareil');

  step('3. Connexion avec e-mail et mot de passe');
  const countsBefore = () => `${backend.state.signups.length}/${backend.state.resends.length}/${backend.state.recoveries.length}/${backend.state.otpRequests.length}`;
  await page.waitForSelector('#email');
  await page.fill('#email', 'ibrahim@example.com'); await page.fill('#password', 'MauvaisMotDePasse1');
  await page.click('button[type=submit]');
  await page.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('incorrect'), 'mauvais mot de passe : message clair');
  ok(await page.inputValue('#password') === '', 'champ mot de passe vidé après l’échec');
  const mailsBeforeLogin = countsBefore();
  await page.fill('#password', 'MotDePasse42');
  await page.click('.pw-toggle');
  ok(await page.getAttribute('#password', 'type') === 'text', 'bouton afficher le mot de passe');
  await page.click('button[type=submit]');
  await page.waitForSelector('.greet');
  ok((await text('.greet')).includes('Bonjour Ibrahim'), 'connexion réussie : accueil de l’utilisateur');
  ok(countsBefore() === mailsBeforeLogin, 'aucun e-mail envoyé à la connexion');
  ok(page.url().endsWith('#/home'), 'redirigé vers l’espace FACTURA');

  step('4. Fermeture puis réouverture sans nouvelle connexion');
  const loginsBefore = backend.state.logins.length;
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(`${BASE}/`);
  await reopened.waitForSelector('.greet');
  ok((await reopened.innerText('.greet')).includes('Bonjour Ibrahim'), 'espace FACTURA retrouvé directement');
  ok(backend.state.logins.length === loginsBefore && countsBefore() === mailsBeforeLogin, 'aucun mot de passe redemandé, aucun e-mail envoyé');
  await reopened.reload();
  await reopened.waitForSelector('.greet');
  ok(true, 'rechargement de la page : session conservée');
  // Jeton d'accès expiré : rafraîchissement silencieux
  await reopened.evaluate(() => { const k = 'factura.session.v1'; const s = JSON.parse(localStorage.getItem(k)); s.expires_at = 1; localStorage.setItem(k, JSON.stringify(s)); });
  await reopened.reload();
  await reopened.waitForSelector('.greet');
  ok((await reopened.evaluate(() => JSON.parse(localStorage.getItem('factura.session.v1')).expires_at)) > Date.now() / 1000, 'jeton expiré : rafraîchi sans redemander le mot de passe');
  await reopened.close();
  const page2 = await context.newPage();
  active = page2;
  page2.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page2.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });

  step('5. Déconnexion volontaire, puis 6. nouvelle connexion');
  await page2.goto(`${BASE}/#/profile`);
  await page2.click('[aria-label="Se déconnecter"] >> nth=0');
  await page2.click('.sheet .btn:has-text("Se déconnecter")');
  await page2.waitForSelector('#email');
  ok(await page2.evaluate(() => !localStorage.getItem('factura.session.v1')), 'session effacée');
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/#/history`);
  await page2.waitForSelector('#email');
  ok(page2.url().endsWith('#/login'), 'pages privées inaccessibles après déconnexion');
  await page2.fill('#email', 'IBRAHIM@example.com'); await page2.fill('#password', 'MotDePasse42');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.greet');
  ok(true, 'nouvelle connexion réussie (e-mail insensible à la casse)');

  step('7. Réinitialisation du mot de passe');
  await page2.goto(`${BASE}/#/profile`);
  await page2.click('[aria-label="Se déconnecter"] >> nth=0');
  await page2.click('.sheet .btn:has-text("Se déconnecter")');
  await page2.waitForSelector('#email');
  await page2.click('text=Mot de passe oublié ?');
  await page2.waitForSelector('button:has-text("Envoyer le lien")');
  await page2.fill('#email', 'ibrahim@example.com');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('[data-resend]');
  ok(backend.state.recoveries.length === 1 && backend.state.recoveries[0].redirect === `${BASE}/`, 'e-mail de réinitialisation demandé (resetPasswordForEmail)');
  await shot('14-reinitialisation');
  const rt = backend.latestLink('ibrahim@example.com');
  await page2.goto('about:blank').catch(() => {});
  await page2.goto(`${BASE}/${backend.clickLink(rt)}`);
  await page2.waitForSelector('#password2');
  ok(page2.url().endsWith('#/reset-password') && !/access_token/.test(page2.url()), 'lien de réinitialisation : écran « nouveau mot de passe », jetons effacés');
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/#/home`);
  await page2.waitForSelector('#password2');
  ok(page2.url().endsWith('#/reset-password'), 'impossible de quitter l’écran sans définir le mot de passe');
  await page2.fill('#password', 'faible'); await page2.fill('#password2', 'faible');
  await page2.click('button[type=submit]');
  ok((await text('.field:has(#password) .error-text')).length > 5, 'mot de passe faible refusé');
  await page2.fill('#password', 'MotDePasse42'); await page2.fill('#password2', 'MotDePasse42');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('différent'), 'même mot de passe que l’ancien refusé par le serveur');
  await page2.fill('#password', 'NouveauPass77'); await page2.fill('#password2', 'NouveauPass77');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.greet');
  ok(backend.state.passwordUpdates.includes('ibrahim@example.com'), 'nouveau mot de passe enregistré (updateUser)');
  await page2.goto(`${BASE}/#/profile`);
  await page2.click('[aria-label="Se déconnecter"] >> nth=0');
  await page2.click('.sheet .btn:has-text("Se déconnecter")');
  await page2.waitForSelector('#email');
  await page2.fill('#email', 'ibrahim@example.com'); await page2.fill('#password', 'MotDePasse42');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('incorrect'), 'ancien mot de passe refusé');
  await page2.fill('#password', 'NouveauPass77');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.greet');
  ok(true, 'connexion normale avec le nouveau mot de passe');
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/${backend.clickLink(rt)}`);
  await page2.waitForSelector('.greet');
  ok(!/access_token/.test(page2.url()), 'lien de réinitialisation déjà utilisé : session conservée sans effet');
  await page2.evaluate(() => localStorage.clear());
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/${backend.clickLink(rt)}`);
  await page2.waitForSelector('#email');
  ok((await text('.form-error')).includes('expiré'), 'lien déjà utilisé : message clair, retour à la connexion');

  step('10. Ancien utilisateur (lien magique, sans mot de passe) : données conservées');
  const legacyId = backend.state.users.get('ancien@example.com').id;
  const usersBefore = backend.state.users.size;
  await page2.fill('#email', 'ancien@example.com'); await page2.fill('#password', 'JeNeSaisPas1');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.auth')).includes('avant la mise à jour'), 'conseil affiché : utiliser « Mot de passe oublié »');
  // S'inscrire avec la même adresse ne crée pas de doublon
  await page2.click('text=Pas encore de compte ? S’inscrire');
  await page2.fill('#fullname', 'Intrus Test'); await page2.fill('#email', 'ancien@example.com');
  await page2.fill('#password', 'Intrus12345'); await page2.fill('#password2', 'Intrus12345');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('[data-resend]');
  ok(backend.state.users.size === usersBefore, 'inscription avec une adresse existante : aucun compte en double');
  ok(backend.state.profiles.get(legacyId).display_name === 'Ancien Client', 'profil existant non modifié');
  await page2.click('text=Retour à la connexion');
  await page2.waitForSelector('button:has-text("Se connecter")');
  await page2.click('text=Mot de passe oublié ?');
  await page2.waitForSelector('button:has-text("Envoyer le lien")');
  await page2.fill('#email', 'ancien@example.com');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('[data-resend]');
  await page2.goto('about:blank').catch(() => {});
  await page2.goto(`${BASE}/${backend.clickLink(backend.latestLink('ancien@example.com'))}`);
  await page2.waitForSelector('#password2');
  await page2.fill('#password', 'BaobabSoleil55'); await page2.fill('#password2', 'BaobabSoleil55');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.greet');
  const sess = await page2.evaluate(() => JSON.parse(localStorage.getItem('factura.session.v1')));
  ok(sess.user.id === legacyId, 'même identifiant utilisateur Supabase conservé');
  ok(backend.state.users.size === usersBefore, 'aucun compte créé ni supprimé');
  await page2.goto(`${BASE}/#/history`);
  await page2.waitForSelector('.inv-row');
  await page2.waitForFunction(() => document.querySelector('main')?.innerText.includes('Client Historique'), null, { timeout: 8000 }).catch(() => {});
  const histText = await page2.innerText('main');
  ok(histText.includes('Client Historique'), `ancienne facture toujours là après le changement${histText.includes('Client Historique') ? '' : ' — affiché : ' + histText.replace(/\\s+/g, ' ')}`);
  await shot('15-ancien-utilisateur');
  await page2.goto(`${BASE}/#/profile`);
  await page2.waitForSelector('a[href="#/password"]');
  ok(true, 'rubrique « Mot de passe » disponible dans le profil');
  await page2.click('a[href="#/password"]');
  await page2.waitForSelector('#password2');
  ok((await text('h1')) === 'Mot de passe', 'changement de mot de passe depuis le profil');

  step('Sécurité de la configuration et limites');
  await page2.evaluate(() => localStorage.clear());
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/#/signup`);
  backend.state.confirmDisabled = true;
  await page2.waitForSelector('#fullname');
  await page2.fill('#fullname', 'Test Config'); await page2.fill('#email', 'config@example.com');
  await page2.fill('#password', 'Zebre-Lune2026'); await page2.fill('#password2', 'Zebre-Lune2026');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('vérification des e-mails doit être activée'), 'vérification désactivée côté Supabase : refus explicite, aucune session');
  ok(await page2.evaluate(() => !localStorage.getItem('factura.session.v1')), 'aucune session ouverte sans vérification');
  backend.state.confirmDisabled = false;
  backend.state.rateLimitLinks = true;
  await page2.fill('#email', 'autre@example.com');
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('Patientez'), 'trop de demandes : message clair');
  backend.state.rateLimitLinks = false;
  backend.state.offline = true;
  await page2.click('button[type=submit]');
  await page2.waitForSelector('.form-error:not(:empty)');
  ok((await text('.form-error')).includes('connexion'), 'hors-ligne : message clair');
  backend.state.offline = false;
  await page2.goto('about:blank').catch(() => {}); await page2.goto(`${BASE}/?code=abc123`);
  await page2.waitForSelector('#email');
  ok((await text('.form-error')).length > 10, 'format inattendu (?code=) : message clair, pas de plantage');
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
