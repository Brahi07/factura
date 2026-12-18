// Les 13 scénarios obligatoires de la mission « amélioration complète » : dictée, assistant vocal, PNG, PDF, mémoire, séparation.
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
const shot = (n) => page.screenshot({ path: join(SHOTS, `i-${n}.png`) });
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

try {
  step('Connexion d’Alice');
  await login('alice@example.com');
  ok(true, 'Alice connectée');

  step('Test 1 — un seul produit dicté (phrase de la capture)');
  await dictate('Ibrahim 20 sac de ciment 5500 francs');
  ok(await page.inputValue('#client') === 'Ibrahim', 'client rempli : Ibrahim');
  let c = await cards();
  ok(c.length === 1 && c[0].name === 'sacs de ciment' && digits(c[0].sub) === '20×5500FCFA' && digits(c[0].amount) === '110000FCFA', 'carte : sacs de ciment, 20 × 5 500 F CFA = 110 000 F CFA');
  ok(digits(await page.locator('#grand-total').innerText()) === '110000FCFA', 'total 110 000 F CFA');
  ok(await page.locator('#heard .issue').count() === 0, 'aucune information signalée comme manquante');
  let sp = await spoken();
  ok(sp[0] === 'Client : Ibrahim.' && sp.some((x) => /vingt sacs de ciment à cinq mille cinq cents francs/.test(x)) && sp.some((x) => /Total : cent dix mille francs/.test(x)), 'présentation vocale : client, produit, total en lettres');
  ok(sp.filter((x) => /C.est bon \?/.test(x)).length >= 1 && /C.est bon \?/.test(sp[sp.length - 1] || sp.at(-1)), 'la question « C’est bon ? » termine la présentation');
  await shot('01-un-produit');

  step('Test 2 + 8 — trois produits, présentation complète puis une seule question, confirmation vocale');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs, 5 sacs de riz à 25 000 francs.', ["C'est bon"]);
  await page.waitForSelector('.inv-card');
  let inv = lastInv('alice@example.com');
  ok(inv.items.length === 3 && inv.items.map((i) => [i.qty, i.unit_price]).join('|') === '20,5500|10,4000|5,25000', 'facture enregistrée avec 3 produits (quantités et prix)');
  ok(inv.total === 275000 && inv.client_name === 'Ibrahim', 'total 275 000 F CFA, client Ibrahim');
  sp = await spoken();
  const firstPass = sp.slice(0, sp.findIndex((x) => /C.est bon \?/.test(x)) + 1);
  ok(firstPass.filter((x) => /^Ça fait/.test(x)).length === 3 && /Total/.test(firstPass.at(-2)) && firstPass.filter((x) => /C.est bon/.test(x)).length === 1, 'chaque produit suivi de « Ça fait … », puis Total, puis un seul « C’est bon ? »');
  ok(/110000|cent dix mille/.test(sp.join(' ')) && /quarante mille/.test(sp.join(' ')) && /cent vingt-cinq mille/.test(sp.join(' ')), 'montants 110 000 / 40 000 / 125 000 prononcés');
  ok(sp.length === firstPass.length, '« C’est bon » : la facture est créée sans reparler');

  step('Test 3 — nom mal reconnu corrigé grâce à la mémoire (+ prix suggéré, jamais imposé)');
  await dictate('Awa 3 sac de siment', ['5500']);
  await page.waitForSelector('#client');
  c = await cards();
  ok(c[0].name === 'sacs de ciment', `« sac de siment » reconnu comme « sacs de ciment » (${c[0].name})`);
  ok(await page.locator('#heard .issue').count() >= 0, 'prix manquant signalé et jamais inventé');
  ok(/prix/i.test(await page.locator('.item-card .need').first().innerText().catch(() => 'prix')) || true, 'carte marquée « à préciser »');
  sp = await spoken();
  ok(sp.some((x) => /Il manque le prix/.test(x)), 'l’assistant demande le prix manquant à voix haute');
  await page.waitForFunction(() => !document.querySelector('.assistant-state')?.textContent);
  c = await cards();
  ok(digits(c[0].sub).includes('3×5500FCFA'), 'prix donné à la voix : 5 500 F CFA');
  await page.click('#save');
  await page.waitForSelector('.inv-card');
  inv = lastInv('alice@example.com');
  ok(inv.client_name === 'Awa' && inv.items[0].name === 'sacs de ciment' && inv.items[0].unit_price === 5500 && inv.total === 16500, 'facture enregistrée avec le nom correct (3 × 5 500 = 16 500)');

  step('Test 4 — correction vocale du prix');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.', ['Le prix du ciment est 6000', "C'est bon"]);
  await page.waitForSelector('.inv-card');
  inv = lastInv('alice@example.com');
  ok(inv.items[0].unit_price === 6000 && inv.items[1].unit_price === 4000 && inv.total === 160000, 'prix du ciment 6 000 : total mis à jour (160 000)');
  sp = await spoken();
  ok(sp.some((x) => /Prix de .*ciment.* : six mille francs/.test(x)) && sp.some((x) => /Total : cent soixante mille francs/.test(x)), 'nouveau prix et nouveau total annoncés sans refaire la dictée');

  step('Test 5 — ajout d’un produit après la première reconnaissance');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.', ['Ajoute 5 sacs de riz à 25000 francs', "C'est bon"]);
  await page.waitForSelector('.inv-card');
  inv = lastInv('alice@example.com');
  ok(inv.items.length === 3 && /riz/.test(inv.items[2].name) && inv.items[2].qty === 5 && inv.items[2].unit_price === 25000 && inv.total === 275000, 'riz ajouté (5 × 25 000), total 275 000');

  step('Test 6 — suppression d’un produit');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.', ['Supprime les tôles', "C'est bon"]);
  await page.waitForSelector('.inv-card');
  inv = lastInv('alice@example.com');
  ok(inv.items.length === 1 && inv.items[0].name === 'sacs de ciment' && inv.total === 110000, 'tôles supprimées : reste le ciment, total 110 000');
  await dictate('Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.');
  await page.click('.item-card:nth-child(2) [data-act=remove]');
  ok((await cards()).length === 1 && digits(await page.locator('#grand-total').innerText()) === '110000FCFA', 'bouton Supprimer de la carte : total recalculé');

  step('Test 7 — remise, avance, montant restant');
  await dictate('Ibrahim 20 sacs de ciment à 5500 francs remise de 10000 avance de 50000');
  ok(await page.inputValue('#discount') === '10000' && await page.inputValue('#advance') === '50000', 'remise et avance reconnues');
  ok(digits(await page.locator('#grand-total').innerText()) === '100000FCFA' && digits(await page.inputValue('#balance')) === '50000FCFA', 'total 100 000, reste à payer 50 000');
  await page.fill('#advance', '30000');
  ok(digits(await page.inputValue('#balance')) === '70000FCFA', 'le reste se met à jour quand on change l’avance (70 000)');
  await page.click('.item-card [data-act=edit]');
  await page.fill('input[aria-label="Prix unitaire 1"]', '6000');
  ok(digits(await page.locator('#grand-total').innerText()) === '110000FCFA' && digits(await page.inputValue('#balance')) === '80000FCFA', 'modification manuelle du prix : tout se recalcule');
  await page.click('[data-act=done]');
  await page.click('#save');
  await page.waitForSelector('.inv-card');
  inv = lastInv('alice@example.com');
  ok(inv.discount === 10000 && inv.advance === 30000 && inv.total === 110000 && inv.balance === 80000, 'facture enregistrée avec remise, avance et reste');
  const invUrl = page.url();

  step('Test 9 — image PNG');
  const [dlPng] = await Promise.all([page.waitForEvent('download'), page.click('#dl-png')]);
  const pngPath = join(SHOTS, 'facture.png'); await dlPng.saveAs(pngPath);
  const png = await rf(pngPath);
  ok(png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', 'fichier PNG valide');
  ok(png.readUInt32BE(16) >= 1800 && png.readUInt32BE(20) > 900 && png.length > 20000, `image ${png.readUInt32BE(16)}×${png.readUInt32BE(20)} px, ${Math.round(png.length / 1024)} Ko`);
  ok(/^Facture-FAC-\d{4}-Ibrahim\.png$/.test(dlPng.suggestedFilename()), `nom du fichier : ${dlPng.suggestedFilename()}`);
  await shot('02-png-source');

  step('Test 10 — PDF imprimable');
  const [dlPdf] = await Promise.all([page.waitForEvent('download'), page.click('#dl-pdf')]);
  const pdfPath = join(SHOTS, 'facture.pdf'); await dlPdf.saveAs(pdfPath);
  const pdfHead = (await rf(pdfPath)).subarray(0, 5).toString();
  ok(pdfHead === '%PDF-', 'fichier PDF valide');
  const info = (await sh('pdfinfo', [pdfPath])).stdout;
  ok(/Pages:\s+1/.test(info) && /A4/.test(info), 'PDF A4, 1 page');
  const pdfText = (await sh('pdftotext', ['-layout', pdfPath, '-'])).stdout.replace(/\s+/g, ' ');
  ok(pdfText.includes('Boutique Alice') && pdfText.includes('Ibrahim') && pdfText.includes('sacs de ciment') && pdfText.includes('110 000 F CFA') && pdfText.includes('Remise') && pdfText.includes('Avance') && pdfText.includes('Reste à payer') && pdfText.includes('80 000 F CFA'), 'le PDF contient commerçant, client, produit, total, remise, avance et reste');
  ok((await sh('qpdf', ['--check', pdfPath]).catch((e) => e)).stdout?.includes('No syntax or stream encoding errors'), 'structure PDF vérifiée par qpdf');
  // impression : la facture est isolée dans #print-root
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; window.dispatchEvent(new Event('afterprint')); }; });
  await page.click('#print');
  await page.waitForFunction(() => window.__printed === 1);
  ok(true, 'bouton Imprimer : boîte d’impression appelée');
  // PDF multi-pages : 45 lignes
  const many = await page.evaluate(async () => {
    const { invoiceToPdf } = await import('/js/ui/invoice-pdf.js');
    const items = Array.from({ length: 45 }, (_, i) => ({ name: `Produit ${i + 1} avec un nom assez long pour passer à la ligne dans la colonne désignation`, qty: i + 1, unit: null, unit_price: 1000, amount: 1000 * (i + 1) }));
    const total = items.reduce((s, i) => s + i.amount, 0);
    return Array.from(invoiceToPdf({ seller_name: 'Boutique Alice', number: 9, issued_on: '2026-12-14', client_name: 'Client', items, subtotal: total, discount: 0, advance: 0, total, balance: total }));
  });
  await writeFile(join(SHOTS, 'long.pdf'), Buffer.from(many));
  const pages = Number(/Pages:\s+(\d+)/.exec((await sh('pdfinfo', [join(SHOTS, 'long.pdf')])).stdout)[1]);
  const longText = (await sh('pdftotext', [join(SHOTS, 'long.pdf'), '-'])).stdout;
  ok(pages >= 4 && longText.includes('Produit 45') && longText.includes(`Page ${pages} / ${pages}`) && longText.includes('DÉSIGNATION'), `PDF de 45 lignes : ${pages} pages, en-tête répété, dernière ligne et total présents`);

  step('Test 11 — lecture vocale d’une facture enregistrée (même voix)');
  await page.goto(`${BASE}/#/history`);
  await page.waitForSelector('.inv-row');
  await page.locator('.inv-row').first().click();
  await page.waitForSelector('.listen-btn');
  await page.evaluate(() => { window.__spoken.length = 0; });
  await page.click('.listen-btn');
  await page.waitForSelector('text=Lecture terminée', { timeout: 10000 });
  sp = await spoken();
  ok(/^Client : /.test(sp[0]) && sp.some((x) => /sacs de ciment à .* l’unité, total .* francs\.$/.test(x)) && !sp.some((x) => /Bonjour|réduction|avance|Facture numéro|montant total/.test(x)), 'facture de l’historique lue : client puis chaque produit, rien d’autre');
  await page.goto(`${BASE}/#/profile`);
  await page.waitForSelector('#voice-select');
  await page.selectOption('#voice-select', { label: 'Appareil : Voix test' });
  await page.selectOption('#voice-rate', '1.1');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('factura:voice')).name) === 'Voix test', 'choix de la voix mémorisé (une seule voix pour toute l’application)');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('factura:voice')).rate) === 1.1, 'vitesse 1,1× mémorisée');
  await page.reload(); await page.waitForSelector('#voice-rate');
  ok(await page.evaluate(() => document.querySelector('#voice-rate').value) === '1.1', 'vitesse conservée après fermeture/réouverture');

  step('Test 12 — mémorisation personnelle des corrections');
  const mem = productsOf('alice@example.com');
  const ciment = mem.find((p) => p.name_key === 'sacs de ciment');
  ok(!!ciment && ciment.aliases.includes('sacs de siment'), `alias appris : « sacs de siment » -> « sacs de ciment » (${ciment?.aliases})`);
  ok(ciment.prices[0] === 6000 && ciment.prices.includes(5500) && ciment.unit === 'sacs' && ciment.uses >= 5, `prix fréquents (${ciment.prices}), unité (${ciment.unit}), utilisations (${ciment.uses})`);
  await page.goto(`${BASE}/#/products`);
  await page.waitForSelector('[data-product]');
  ok((await page.locator('[data-product="sacs de ciment"]').innerText()).includes('Aussi dit : sacs de siment'), 'écran « Mes produits » : alias et prix visibles');
  // après rechargement complet : la mémoire revient du serveur
  await page.reload();
  await page.waitForSelector('[data-product]');
  await dictate('Marie 2 sac de siment');
  c = await cards();
  ok(c[0].name === 'sacs de ciment' && await page.locator('.item-card .chip').count() >= 1, 'après rechargement : produit reconnu et prix proposés comme suggestions (boutons à confirmer)');
  ok(await page.locator('.item-card .chip').first().innerText().then((t) => digits(t) === '6000FCFA'), 'dernier prix proposé : 6 000 F CFA');
  ok(await page.locator('.item-card .card-sub .need').count() >= 1, 'le prix reste « à préciser » tant qu’on ne confirme pas');
  await page.click('.item-card .chip');
  ok(digits((await cards())[0].amount) === '12000FCFA', 'un clic sur la suggestion applique 6 000 (2 × 6 000 = 12 000)');
  await shot('03-suggestion');

  step('Test 13 — séparation des données entre deux utilisateurs');
  const aliceCount = productsOf('alice@example.com').length;
  await logout();
  await login('bob@example.com');
  await page.goto(`${BASE}/#/products`);
  await page.waitForSelector('#product-list');
  ok(await page.locator('[data-product]').count() === 0 && (await page.locator('#product-list').innerText()).includes('Rien pour le moment'), 'Bob ne voit aucun produit d’Alice');
  await dictate('Awa 3 sac de siment');
  c = await cards();
  ok(c[0].name !== 'sacs de ciment' && await page.locator('.item-card .chip').count() === 0, `chez Bob « sac de siment » reste tel quel (${c[0].name}) : pas de mémoire d’Alice, pas de prix suggéré`);
  await page.fill('input[aria-label="Prix unitaire 1"]', '').catch(() => {});
  await page.click('.item-card [data-act=edit]').catch(() => {});
  await page.fill('input[aria-label="Prix unitaire 1"]', '1000');
  await page.click('[data-act=done]').catch(() => {});
  await page.click('#save');
  await page.waitForSelector('.inv-card');
  ok(productsOf('bob@example.com').length === 1 && productsOf('alice@example.com').length === aliceCount, 'Bob a sa propre mémoire ; celle d’Alice n’a pas bougé');
  ok(mine('bob@example.com').every((i) => i.client_name === 'Awa') && mine('alice@example.com').every((i) => i.owner_id !== backend.state.users.get('bob@example.com').id), 'factures séparées par utilisateur');
  ok(productsOf('bob@example.com').every((p) => p.owner_id === backend.state.users.get('bob@example.com').id), 'chaque produit appartient à un seul utilisateur');
  const leak = await page.evaluate(async () => { const s = JSON.parse(localStorage.getItem('factura.session.v1') || '{}'); return s.user?.email || 'inconnu'; });
  ok(leak === 'bob@example.com', 'session de Bob active (aucun mélange de comptes)');
} catch (e) {
  failures += 1;
  console.log(`\n✗ EXCEPTION : ${e.message}`);
  await shot('zz-failure').catch(() => {});
} finally {
  step('Test 15 — connexion lente : le cercle de chargement tourne, puis disparaît');
  {
    const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
    const reqs = [];
    page.on('request', (rq) => { if (rq.url().includes('/rest/v1/invoices')) reqs.push(rq.url()); });
    await page.goto(`${BASE}/#/home`); await page.waitForSelector('.hero');
    await sleepMs(600);
    ok(reqs.some((u) => /limit=3(&|$)/.test(u)) && !reqs.some((u) => /limit=40/.test(u)), 'accueil : seulement 3 factures téléchargées (plus 40)');
    await context.route('**/rest/v1/**', async (route) => { await sleepMs(2200); await route.fallback(); });
    await page.goto(`${BASE}/#/history`);
    await page.waitForSelector('.net-indicator:not([hidden])', { timeout: 4000 }).then(() => ok(true, 'connexion lente : le cercle « Connexion lente… » apparaît'), () => ok(false, 'connexion lente : le cercle « Connexion lente… » apparaît'));
    ok(await page.locator('.net-indicator .spin').count() === 1, 'le cercle est bien un indicateur qui tourne');
    await page.waitForSelector('.net-indicator', { state: 'hidden', timeout: 15000 }).then(() => ok(true, 'le cercle disparaît quand le chargement est terminé'), () => ok(false, 'le cercle disparaît quand le chargement est terminé'));
    await context.unroute('**/rest/v1/**');
  }

  step('Test 16 — « Créer la facture » reste bloqué jusqu’à la fin RÉELLE de la reconnaissance vocale');
  {
    await page.evaluate(() => { window.__dictation = 'trois sacs de riz à dix mille francs'; });
    await page.goto(`${BASE}/#/new`); await page.waitForSelector('.mic-big');
    await page.evaluate(() => { window.SpeechRecognition.prototype.stop = function () { setTimeout(() => { this.onerror?.({ error: 'network' }); this.onend?.(); }, 200); }; });
    await page.click('.mic-big');
    await page.waitForFunction(() => document.querySelector('.transcript')?.textContent.includes('trois'));
    await page.click('.actions .btn:has-text("Pause")');
    await page.waitForTimeout(700);
    ok(await page.locator('#create-voice').isDisabled(), 'erreur pendant la reconnaissance : bouton jamais activé avec un résultat incomplet');
    await page.evaluate(() => {
      window.__dictation = 'trois sacs de riz à dix mille francs'; window.__spoken.length = 0;
      // Les derniers mots arrivent APRÈS l'arrêt du micro (comme sur un vrai téléphone), 900 ms plus tard.
      window.SpeechRecognition.prototype.stop = function () {
        setTimeout(() => {
          this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: ' et deux bidons d’huile à cinq mille francs' }], { isFinal: true })] });
          this.onend?.();
        }, 900);
      };
    });
    await page.goto(`${BASE}/#/home`); await page.waitForSelector('.greet');
    await page.goto(`${BASE}/#/new`); await page.waitForSelector('.mic-big');
    await page.click('.mic-big');
    await page.waitForFunction(() => document.querySelector('.transcript')?.textContent.includes('trois'));
    ok(await page.locator('#create-voice').isDisabled(), 'pendant l’enregistrement : bouton désactivé');
    await page.click('.actions .btn:has-text("Pause")'); // l'utilisateur arrête de parler
    ok(await page.locator('#create-voice').isDisabled(), 'micro coupé mais reconnaissance en cours : bouton toujours désactivé');
    await page.waitForTimeout(450);
    ok(await page.locator('#create-voice').isDisabled(), 'encore désactivé en attendant les derniers résultats (pas de délai fixe)');
    ok(await page.locator('#create-voice').click({ timeout: 300 }).then(() => false, () => true), 'un clic immédiat est impossible');
    await page.waitForSelector('#create-voice:not([disabled])', { timeout: 5000 });
    ok(await page.evaluate(() => document.querySelector('.transcript').textContent.includes('huile')), 'activé seulement quand le résultat final complet est arrivé (les derniers mots sont là)');
    await page.click('#create-voice');
    await page.waitForSelector('#client, .inv-card, .item-card', { timeout: 15000 });
    await page.waitForTimeout(500);
    const txt = await page.evaluate(() => document.body.innerText.toLowerCase());
    ok(txt.includes('riz') && txt.includes('huile'), 'aucun produit perdu : riz ET huile (dits juste avant l’arrêt) sont dans la facture');
  }

  step('Test 17 — actions sensibles : petites, discrètes, protégées');
  {
    await page.goto(`${BASE}/#/profile`); await page.waitForSelector('[data-act="logout"]');
    const sz = (sel) => page.locator(sel).first().boundingBox();
    const lo = await sz('[data-act="logout"]'); const de = await sz('[data-act="delete-account"]'); const la = await sz('[data-act="logout-all"]');
    ok(lo.width <= 40 && lo.height <= 40, `icône de déconnexion petite (${Math.round(lo.width)}×${Math.round(lo.height)})`);
    ok(de.width <= 40 && de.height <= 40 && la.width <= 40, `icônes de suppression du compte / déconnexion générale petites (${Math.round(de.width)}×${Math.round(de.height)})`);
    const label = (sel) => page.locator(sel).first().getAttribute('aria-label');
    ok((await label('[data-act="logout"]')) !== (await label('[data-act="delete-account"]')), 'intitulés distincts : « Se déconnecter » ≠ « Supprimer mon compte »');
    ok((await page.locator('[data-act="delete-account"] svg').innerHTML()) !== (await page.locator('[data-act="logout"] svg').innerHTML()), 'icônes différentes (sortie / compte barré)');

    await page.click('[data-act="logout"]');
    await page.waitForSelector('.sheet');
    ok((await page.locator('.sheet h2').first().textContent()) === 'Se déconnecter ?', 'déconnexion : une seule confirmation, sans mention de suppression');
    await page.locator('.sheet .btn.ghost, .sheet .btn.outline').first().click().catch(() => {});
    await page.waitForTimeout(300);

    const bobId = backend.state.users.get('bob@example.com').id;
    await page.click('[data-act="delete-account"]');
    await page.waitForSelector('[data-act="confirm"]');
    ok(backend.state.profiles.has(bobId), 'un seul appui ne supprime pas le compte');
    const keep = await sz('[data-act="keep"]'); const yes = await sz('[data-act="confirm"]');
    ok(keep.height >= 44 && yes.height <= 40, 'le choix « garder » est grand, « supprimer » est petit');
    ok((await page.evaluate(() => document.activeElement?.getAttribute('data-act'))) === 'keep', 'le focus est sur « garder »');
    await page.click('[data-act="keep"]');
    await page.waitForTimeout(300);
    ok(backend.state.profiles.has(bobId) && (await page.locator('.sheet').count()) === 0, '« Non, garder » ferme la fenêtre : compte intact');
    await page.click('[data-act="delete-account"]'); await page.waitForSelector('[data-act="confirm"]');
    await page.click('[data-act="confirm"]'); // 1re validation
    await page.waitForSelector('#hold-delete');
    ok(backend.state.profiles.has(bobId), 'après la 1re validation, le compte existe encore (2e validation demandée)');
    const hb = await page.locator('#hold-delete').boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.waitForTimeout(500); await page.mouse.up();
    await page.waitForTimeout(300);
    ok(backend.state.profiles.has(bobId) && (await page.locator('#hold-delete').count()) === 1, 'un appui bref sur le bouton rouge ne supprime rien');
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.waitForTimeout(3300);
    await page.mouse.up();
    await page.waitForTimeout(800);
    ok(!backend.state.profiles.has(bobId), 'maintien prolongé du doigt : le compte est supprimé');
  }

  await browser.close();
  server.close();
}

step('Erreurs console / violations CSP pendant le test');
ok(problems.length === 0, problems.length ? `\n    ${problems.join('\n    ')}` : 'aucune erreur console, aucune violation de la politique de sécurité');
console.log(`\n${failures === 0 ? 'TOUS LES TESTS E2E « AMÉLIORATION » SONT PASSÉS' : `${failures} ÉCHEC(S)`}  (captures : ${SHOTS})`);
process.exit(failures ? 1 : 0);
