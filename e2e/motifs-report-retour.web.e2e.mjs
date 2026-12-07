#!/usr/bin/env node
/**
 * E2E — motifs RUNEX de report et de retour (liste du 08/12), avec la note
 * libre du livreur (build web de l'application contre l'API RUNEX) :
 *   1. « Reporter » : les 7 motifs, « Pas de réponse » + note → l'expéditeur
 *      lit « Pas de réponse — <note> » ;
 *   2. « Retourner » : les 6 motifs, « Contenu du colis non conforme » + note.
 *
 *   APP_URL=http://localhost:8090 API_URL=http://localhost:4000/api/v1 PUPPETEER_CORE=… node e2e/motifs-report-retour.web.e2e.mjs
 */
const APP = (process.env.APP_URL ?? 'http://localhost:8090').replace(/\/+$/, '');
const API = (process.env.API_URL ?? 'http://localhost:4000/api/v1').replace(/\/+$/, '');
const CHROME = process.env.CHROME ?? '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const SHOTS = process.env.SHOTS ?? '';
const puppeteer = (await import(process.env.PUPPETEER_CORE ?? 'puppeteer-core')).default;

const REPORT = ['Pas de réponse', 'Colis daté', 'Confirmation rendez-vous', 'Téléphone fermé', 'Le client refuse l’appel', 'Numéro incorrect', 'Adresse incorrecte'];
const RETOUR = ['Client a annulé le colis', 'Téléphone fermé', 'Client a bloqué le numéro du livreur', 'Montant non conforme', 'Contenu du colis non conforme', '3ème tentative'];

let pass = 0;
const failures = [];
const ok = (c, l, d = '') => {
  if (c) {
    pass++;
    console.log(`  ✔ ${l}`);
  } else {
    failures.push(l);
    console.log(`  ✘ ${l}${d ? ` — ${d}` : ''}`);
  }
};
async function api(token, method, path, body) {
  const h = { Accept: 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(`${API}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null;
  try {
    j = await r.json();
  } catch {
    /* vide */
  }
  return { status: r.status, data: j?.data, message: j?.message };
}
const login = async (e, p) => (await api(null, 'POST', '/auth/login', { identifier: e, password: p })).data.accessToken;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const admin = await login('admin@logixpress.tn', 'Admin123!');
const exp = await login('expediteur@bluestar.tn', 'Exp123!');
const hamza = await login('livreur.hamza@logixpress.tn', 'Liv123!');
const hub = (await api(admin, 'GET', '/inter-depots/form-options')).data.deposits.find((d) => d.isMainHub);
const rs = (await api(hamza, 'GET', '/runsheets/driver/active')).data;
const sfx = Date.now().toString().slice(-4);
const colis = [];
for (const i of [1, 2]) {
  const c = (
    await api(exp, 'POST', '/colis', {
      customerName: `MR ${sfx}-${i}`,
      customerPhone: `9849${sfx}${i}`.slice(0, 8),
      governorate: 'Tunis',
      delegation: 'La Marsa',
      address: `Rue ${i}`,
      goodsPrice: 30 + i,
    })
  ).data;
  await api(admin, 'POST', '/depot/reception', { code: c.barcode, depositId: hub.id });
  await api(admin, 'POST', `/runsheets/${rs.id}/add-package`, { packageIdentifier: c.trackingNumber });
  await api(hamza, 'POST', `/colis/${c.id}/start`, {});
  colis.push(c);
}
const [aReporter, aRetourner] = colis;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const shot = async (name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const waitText = (re, timeout = 10000) =>
  page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), { timeout }, re.source).then(
    () => true,
    () => false
  );
const clic = async (testId) => {
  await page.waitForSelector(`[data-testid="${testId}"]`, { timeout: 8000, visible: true });
  await pause(300);
  await page.$eval(`[data-testid="${testId}"]`, (el) => el.click());
};
const clicTexte = (texte) =>
  page.evaluate((t) => {
    const el = [...document.querySelectorAll('div')].reverse().find((d) => d.innerText?.trim() === t && d.getClientRects().length > 0);
    el?.click();
    return !!el;
  }, texte);
async function typeInto(selector, value) {
  await page.waitForSelector(selector, { timeout: 8000, visible: true });
  await page.$eval(selector, (el) => el.focus());
  await page.keyboard.type(value);
}
const fiche = async (c) => {
  await page.goto(`${APP}/runsheet/${c.id}`, { waitUntil: 'networkidle2' });
  await waitText(new RegExp(c.trackingNumber), 15000);
  await pause(600);
};
const noteExpediteur = async (c) => (await api(exp, 'GET', `/colis/${c.id}`)).data?.driverNote;

console.log('\n0. Connexion');
await page.goto(APP, { waitUntil: 'networkidle2' });
await typeInto('[data-testid="login-identifier"]', 'livreur.hamza@logixpress.tn');
await typeInto('[data-testid="login-password"]', 'Liv123!');
await page.keyboard.press('Enter');
ok(await waitText(/Bonjour|Tournée|Accueil/, 15000), 'connecté');

console.log('\n1. Reporter');
await fiche(aReporter);
ok(await clicTexte('Reporter la livraison'), 'bouton « Reporter la livraison »');
ok(await waitText(/Choisissez le motif du report/), 'fenêtre « Reporter la livraison »');
const vusReport = await page.$$eval('[data-testid^="motif-report-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('motif-report-', '')));
ok(JSON.stringify(vusReport) === JSON.stringify(REPORT), 'les 7 motifs de report RUNEX, dans l’ordre', JSON.stringify(vusReport));
await clic('motif-report-Pas de réponse');
await typeInto('[data-testid="note-report"]', 'Appelé 3 fois, pas de réponse');
await shot('motifs-report');
await clicTexte('Confirmer le report');
await pause(2500);
ok((await noteExpediteur(aReporter)) === 'Pas de réponse — Appelé 3 fois, pas de réponse', 'expéditeur : motif + note du livreur', await noteExpediteur(aReporter));

console.log('\n2. Retourner');
await fiche(aRetourner);
ok(await clicTexte('Retourner le colis'), 'bouton « Retourner le colis »');
ok(await waitText(/Choisissez le motif du retour/), 'fenêtre « Motif de Retour »');
const vusRetour = await page.$$eval('[data-testid^="motif-retour-"]', (els) => els.map((e) => e.getAttribute('data-testid').replace('motif-retour-', '')));
ok(JSON.stringify(vusRetour) === JSON.stringify(RETOUR), 'les 6 motifs de retour RUNEX, dans l’ordre', JSON.stringify(vusRetour));
await clic('motif-retour-Contenu du colis non conforme');
await typeInto('[data-testid="note-retour"]', 'Taille M au lieu de L');
await shot('motifs-retour');
await clicTexte('Confirmer le retour');
await pause(2500);
ok((await noteExpediteur(aRetourner)) === 'Contenu du colis non conforme — Taille M au lieu de L', 'expéditeur : motif + note du livreur', await noteExpediteur(aRetourner));

ok(errors.length === 0, 'aucune erreur JavaScript', errors.join(' | '));
await browser.close();
console.log(`\n${pass} réussis, ${failures.length} échoués`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
