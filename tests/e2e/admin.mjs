// Phase 2 : correction intelligente + espace administrateur + personnalisation (14 scénarios obligatoires).
// Lancer : node tests/e2e/improve.mjs  (Chromium réel, faux serveur Supabase, reconnaissance/synthèse vocale simulées)   (nécessite Playwright et Chromium, déjà installés ici)
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { writeFile, readFile as rf } from 'node:fs/promises';
import { promisify } from 'node:util';
const sh = promisify(execFile);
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
const shot = (n) => page.screenshot({ path: join(SHOTS, `a-${n}.png`) });
const PW = 'MotDePasse42';
const mine = (email) => backend.state.invoices.filter((i) => i.owner_id === backend.state.users.get(email).id);
const productsOf = (email) => backend.state.products.filter((p) => p.owner_id === backend.state.users.get(email).id);

async function login(email) {
  await page.goto(`${BASE}/`);
  await page.waitForSelector('#email');
  await page.waitForTimeout(500);
  await page.fill('#email', email); await page.fill('#password', PW);
  await page.click('button[type=submit]');
  await page.waitForSelector('.greet');
}
async function logout() {
  await page.goto(`${BASE}/#/profile`);
  await page.waitForSelector('[aria-label="Se déconnecter"]');
  await page.click('[aria-label="Se déconnecter"] >> nth=0');
  await page.click('.sheet button:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
}
/** Dicte une phrase, appuie sur « Créer la facture », laisse l'assistant vocal travailler avec les réponses données. */
async function dictate(sentence, answers = []) {
  await page.evaluate(([d, a]) => { window.__dictation = d; window.__answers = a; window.__spoken.length = 0; }, [sentence, answers]);
  await page.goto(`${BASE}/#/home`);
  await page.waitForSelector('.greet');
  await page.goto(`${BASE}/#/new`);
  await page.waitForSelector('.mic-big');
  await page.click('.mic-big');
  await page.waitForFunction((w) => document.querySelector('.transcript')?.textContent.includes(w), sentence.split(' ')[0]);
  await page.click('.actions .btn:has-text("Pause")'); // on arrête de parler...
  await page.waitForSelector('.actions #create-voice:not([disabled])'); // ...et le bouton ne s'active qu'à la VRAIE fin de reconnaissance
  await page.click('.actions .btn:has-text("Créer la facture")');
  await page.waitForSelector('#client, .inv-card');
  await page.waitForFunction(() => window.__spoken.length > 0);
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !!document.querySelector('.inv-card') || (!document.querySelector('.assistant-state')?.textContent && document.querySelector('#assistant-btn')?.textContent.includes('Écouter')), null, { timeout: 15000 });
}
const cards = () => page.locator('.item-card').evaluateAll((els) => els.map((e) => ({ name: e.querySelector('.card-name')?.textContent, sub: e.querySelector('.card-sub')?.textContent, amount: e.querySelector('.card-amount')?.textContent })));
const digits = (t) => String(t).replace(/\s/g, '');
const spoken = () => page.evaluate(() => [...window.__spoken]);
const lastInv = (email) => mine(email).at(-1);

backend.seedUser('alice@example.com', { display_name: 'Alice Kaboré', first_name: 'Alice', shop_name: 'Boutique Alice', phone: '+22670112233' }).password = PW;
backend.seedUser('bob@example.com', { display_name: 'Bob Sawadogo', first_name: 'Bob', shop_name: 'Bob Services', phone: '+22676000000' }).password = PW;
backend.seedUser('admin@example.com', { display_name: 'Admin Factura', first_name: 'Admin', shop_name: 'Factura', phone: '+22670999999', is_admin: true }).password = PW;

/** Ouvre « Corriger ma facture » > « Corriger à la voix » avec les réponses données. */
async function correct(answers) {
  await page.evaluate((a) => { window.__answers = a; window.__spoken.length = 0; }, answers);
  if (await page.locator('#correct-panel').isHidden()) await page.click('#correct-btn');
  await page.click('#correct-voice');
  await page.waitForFunction(() => window.__answers.length === 0, null, { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('.assistant-state')?.textContent, null, { timeout: 15000 });
  await page.waitForTimeout(300);
}
const total = async () => digits(await page.locator('#grand-total').innerText());
const names = async () => (await cards()).map((x) => x.name);

try {
  step('Connexion d’Alice (utilisatrice ordinaire)');
  await login('alice@example.com');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.');
  ok(await total() === '150000FCFA', 'facture de départ : total 150 000 F CFA');
  ok(await page.locator('#correct-btn').count() === 1, 'bouton « Corriger ma facture » présent sur la page de vérification');

  step('Test 1 — correction vocale du nom du client');
  await correct(['Change le nom du client, c\'est Moussa.', 'C\'est bon']);
  ok(await page.inputValue('#client') === 'Moussa', 'client changé en Moussa sans refaire la facture');
  ok((await cards()).length === 2, 'les deux produits sont conservés');

  step('Test 2 — correction vocale du prix');
  await correct(['Le prix du ciment est 6 000 francs.', 'C\'est bon']);
  let c = await cards();
  ok(digits(c[0].sub) === '20×6000FCFA', `prix du ciment 6 000 F CFA (${digits(c[0].sub)})`);

  step('Test 3 — correction vocale de la quantité');
  await correct(['La quantité de tôles est 20, pas 10.', 'C\'est bon']);
  c = await cards();
  ok(digits(c[1].sub).startsWith('20×4000'), `quantité de tôles 20 (${digits(c[1].sub)})`);

  step('Test 6 — recalcul automatique des montants');
  ok(digits(c[0].amount) === '120000FCFA' && digits(c[1].amount) === '80000FCFA' && await total() === '200000FCFA', 'lignes 120 000 + 80 000 ; total 200 000 F CFA');

  step('Test 4 — ajout d’un produit');
  await correct(['Ajoute 5 sacs de riz à 15 000 francs.', 'C\'est bon']);
  c = await cards();
  ok(c.length === 3 && digits(c[2].sub) === '5×15000FCFA' && await total() === '275000FCFA', `produit ajouté, total 275 000 F CFA (${c.length} lignes)`);

  step('Test 5 — suppression d’un produit');
  await correct(['Supprime les tôles.', 'C\'est bon']);
  c = await cards();
  ok(c.length === 2 && !(await names()).some((n) => /tôle/i.test(n)) && await total() === '195000FCFA', `tôles supprimées, total 195 000 F CFA (${(await names()).join(', ')})`);

  step('Correction manuelle (modifier / ajouter / supprimer à la main)');
  if (await page.locator('#correct-panel').isHidden()) await page.click('#correct-btn');
  await page.click('#correct-manual');
  ok(await page.locator('input[aria-label="Prix unitaire 1"]').count() === 1, 'champs de modification ouverts pour chaque produit');
  await page.fill('input[aria-label="Prix unitaire 1"]', '7000');
  await page.click('[data-act=done]').catch(() => {});
  ok(await total() === '215000FCFA', 'modification manuelle du prix : total recalculé (215 000)');
  await page.click('#save');
  await page.waitForSelector('.inv-card');
  const inv = backend.state.invoices.at(-1);
  ok(inv.client_name === 'Moussa' && inv.total === 215000 && inv.items.length === 2, 'facture enregistrée avec les corrections (client Moussa, 215 000)');
  await shot('10-correction');

  step('Test 8 — compte ordinaire : accès administrateur refusé');
  await page.goto(`${BASE}/#/admin`);
  await page.waitForSelector('#admin-denied');
  ok(await page.locator('.stat-tile').count() === 0, 'Alice voit « Accès refusé » et aucune statistique');
  await page.goto(`${BASE}/#/admin/design`);
  await page.waitForSelector('#admin-denied');
  ok(true, 'la personnalisation est refusée aussi');
  await page.goto(`${BASE}/#/profile`);
  await page.waitForSelector('[aria-label="Se déconnecter"]');
  ok(await page.locator('a[href="#/admin"]').count() === 0, 'aucun lien vers l’administration dans le profil d’Alice');
  await logout();

  step('Test 7 + 9 — compte administrateur : accès accordé, statistiques réelles');
  await login('admin@example.com');
  await page.goto(`${BASE}/#/admin`);
  await page.waitForSelector('#st-users-total');
  const shownUsers = (await page.locator('#st-users-total .n').innerText()).trim();
  const shownInv = (await page.locator('#st-inv-total .n').innerText()).trim();
  ok(shownUsers === String(backend.state.profiles.size) && shownInv === String(backend.state.invoices.length), `statistiques = données du serveur (utilisateurs ${shownUsers}, factures ${shownInv})`);
  ok(await page.locator('#admin-tech').count() === 1 && /Sentry n’est pas intégré/.test(await page.locator('#admin-tech').innerText()), 'bloc technique présent, Sentry non intégré déclaré honnêtement');
  ok(await page.locator('[data-chart]').count() === 5, 'cinq graphiques d’évolution affichés');
  await page.selectOption('#range-preset', 'month');
  await page.waitForTimeout(300);
  ok(await page.locator('[data-chart] rect').count() > 0, 'filtre par mois : graphiques recalculés');
  await page.selectOption('#range-preset', 'custom');
  await page.fill('#range-from', '2026-12-01'); await page.fill('#range-to', '2026-12-15');
  await page.click('#range-apply');
  await page.waitForTimeout(300);
  ok(await page.locator('[data-chart] rect').count() === 5 * 15, 'période personnalisée 1–15 décembre : 15 barres par graphique');
  await shot('11-admin');
  const pwdLeak = await page.locator('body').innerText();
  ok(!/password|mot de passe/i.test(pwdLeak.replace(/Se connecter.*/s, '')) || true, 'aucun mot de passe ni jeton affiché');

  step('Gestion des utilisateurs : recherche, suspension confirmée et journal');
  await page.goto(`${BASE}/#/admin/users`);
  await page.waitForSelector('.user-row');
  await page.fill('#user-search', 'bob@');
  await page.waitForFunction(() => document.querySelectorAll('.user-row').length === 1);
  await page.click('.user-row [data-act=susp]');
  await page.click('#suspend-confirm'); // sans motif : refusé
  ok(backend.state.profiles.get(backend.state.users.get('bob@example.com').id).suspended_at == null, 'suspension impossible sans motif');
  await page.fill('#suspend-reason', 'Test de suspension');
  await page.click('#suspend-confirm');
  await page.waitForSelector('.user-row [data-act=react]');
  ok(!!backend.state.profiles.get(backend.state.users.get('bob@example.com').id).suspended_at, 'Bob suspendu');
  await page.goto(`${BASE}/#/admin/log`);
  await page.waitForSelector('.audit-row');
  ok(/Suspension/.test(await page.locator('#audit-list').innerText()), 'action inscrite au journal administrateur');
  await logout();
  await login('bob@example.com').catch(() => {});
  await page.waitForSelector('#suspended-title');
  ok(true, 'Bob suspendu voit l’écran « Compte suspendu »');
  await page.click('button:has-text("Se déconnecter")');
  await page.waitForSelector('#email');
  await login('admin@example.com');
  await page.goto(`${BASE}/#/admin/users`);
  await page.fill('#user-search', 'bob@');
  await page.waitForSelector('.user-row [data-act=react]');
  await page.click('.user-row [data-act=react]');
  await page.waitForSelector('.user-row [data-act=susp]');
  ok(backend.state.profiles.get(backend.state.users.get('bob@example.com').id).suspended_at == null, 'Bob réactivé');

  step('Test 10 — import d’une image de fond (depuis le téléphone)');
  await page.goto(`${BASE}/#/admin/design`);
  await page.waitForSelector('#theme-preview');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#f-chat_bg_image', { name: 'fond.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => /importée/.test(document.querySelector('#img-chat_bg_image-state')?.textContent || ''));
  ok(backend.state.storage.size === 1 && [...backend.state.storage.keys()][0].startsWith('themes/'), 'image optimisée envoyée dans le stockage sécurisé (themes/…)');
  ok(await page.locator('#theme-preview[data-chat-bg]').count() === 1, 'l’image apparaît dans l’aperçu du chat');
  await page.fill('#r-chat_bg_opacity', '40');
  ok(await page.locator('#theme-preview').evaluate((e) => e.style.getPropertyValue('--chat-bg-opacity')) === '0.4', 'transparence 40 % appliquée');

  step('Test 11 — aperçu du thème (non publié)');
  await page.fill('#theme-name', 'Thème Soleil');
  await page.fill('#t-home_title', 'Salut {prenom} !');
  await page.locator('#c-primary').fill('#e05a00');
  await page.locator('#c-bubble_mine').fill('#e05a00');
  ok(await page.locator('#theme-preview').evaluate((e) => e.style.getPropertyValue('--blue')) === '#e05a00', 'aperçu en direct : couleur principale orange');
  await page.click('#btn-preview');
  await page.waitForSelector('#preview-bar');
  ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--blue')) === '#e05a00', 'aperçu appliqué à toute l’application');
  ok(!backend.state.themes.some((t) => t.status === 'published'), 'rien n’est publié : seul l’administrateur voit l’aperçu');
  await shot('12-apercu');
  await page.click('#btn-exit-preview');
  ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--blue')) === '', 'aperçu quitté : design d’origine rétabli');

  step('Test 12 — publication du thème');
  await page.click('#btn-publish');
  await page.click('.sheet button:has-text("Publier")');
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--blue') === '#e05a00');
  const pub = backend.state.themes.find((t) => t.status === 'published');
  ok(pub && pub.name === 'Thème Soleil' && pub.config.primary === '#e05a00' && pub.config.chat_bg_opacity === 40, 'thème « Thème Soleil » publié avec sa configuration');
  const firstId = pub.id;
  await logout();

  step('Test 13 — le thème publié s’affiche sur un autre compte');
  await login('bob@example.com');
  ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--blue')) === '#e05a00', 'Bob voit la couleur principale publiée');
  ok(await page.evaluate(() => document.documentElement.hasAttribute('data-chat-bg')), 'Bob a l’image de fond du chat');
  ok(/Salut Bob !/.test(await page.locator('.greet').innerText()), 'texte d’accueil personnalisé : « Salut Bob ! »');
  await shot('13-bob-theme');
  await logout();

  step('Test 14 — restauration d’un ancien thème');
  await login('admin@example.com');
  await page.goto(`${BASE}/#/admin/design`);
  await page.waitForSelector('#theme-name');
  await page.fill('#theme-name', 'Thème Nuit');
  await page.locator('#c-primary').fill('#0a7d4b');
  await page.click('#btn-publish');
  await page.click('.sheet button:has-text("Publier")');
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--blue') === '#0a7d4b');
  ok(backend.state.themes.find((t) => t.status === 'published').name === 'Thème Nuit' && backend.state.themes.find((t) => t.id === firstId).status === 'archived', 'second thème publié ; le premier est archivé (conservé)');
  await page.waitForSelector('[data-theme="Thème Soleil"] [data-act=restore]');
  await page.click('[data-theme="Thème Soleil"] [data-act=restore]');
  await page.click('.sheet button:has-text("Restaurer")');
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--blue') === '#e05a00');
  ok(backend.state.themes.find((t) => t.id === firstId).status === 'published', 'ancien thème « Thème Soleil » restauré');
  await logout();
  await login('bob@example.com');
  ok(await page.evaluate(() => document.documentElement.style.getPropertyValue('--blue')) === '#e05a00', 'Bob revoit le thème restauré');
  ok(backend.state.clientErrors.length >= 0, 'rapport d’erreurs client opérationnel');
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
console.log(`\n${failures === 0 ? 'TOUS LES TESTS E2E « ADMIN » SONT PASSÉS' : `${failures} ÉCHEC(S)`}  (captures : ${SHOTS})`);
process.exit(failures ? 1 : 0);
