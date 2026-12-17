import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const brusselsDate = () => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

export function weeklyFolder(cards, today) {
  function iso(s) {
    const ymd = s.slice(4) + '-' + s.slice(2, 4) + '-' + s.slice(0, 2);
    const date = new Date(ymd + 'T00:00:00Z');
    if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== ymd) return null;
    return ymd;
  }
  const eligible = cards.flatMap(({ id, url }) => {
    if (!/^[\da-f]{24}$/i.test(id || '') || !url) return [];
    const params = new URL(url, 'https://www.carrefour.be').searchParams;
    if (params.get('folderID') !== id) return [];
    const dates = params.get('folderContentType')?.match(/^(\d{8})\s*\|\s*(\d{8})$/);
    if (!dates) return [];
    const start = iso(dates[1]), end = iso(dates[2]);
    if (!start || !end || start > today || end < today) return [];
    const length = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    const namedWeekly = /promotions\s+de\s+la\s+semaine/i.test(params.get('folderName') || '');
    if (length < 1 || length > (namedWeekly ? 16 : 9)) return [];
    return [{ id, start }];
  }).sort((a, b) => b.start.localeCompare(a.start));
  if (!eligible.length || (eligible[1]?.start === eligible[0].start && eligible[1].id !== eligible[0].id))
    throw new Error('No unambiguous active weekly Carrefour Market folder');
  return eligible[0].id;
}

async function main(out) {
  if (!out) throw new Error('Usage: node refresh.mjs <empty staging directory>');
  const { chromium } = await import('playwright');
  const source = await readFile(new URL('./scrape-browser.js', import.meta.url), 'utf8');
  const [shared, delhaize, carrefour, cdn] = source.split(/^\/\/ ═+ TAB [123]:[^\n]*$/m);
  if (!cdn) throw new Error('Cannot locate store collectors in scrape-browser.js');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ timezoneId: 'Europe/Brussels' });
    async function open(url) {
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      if (!response?.ok()) throw new Error(new URL(url).hostname + ' HTTP ' + (response?.status() ?? 'no response'));
      if (new URL(page.url()).origin !== new URL(url).origin) throw new Error('Unexpected redirect: ' + new URL(url).hostname);
      await page.evaluate(shared + '\nwindow._link = () => {};\n');
      return page;
    }
    const today = brusselsDate();
    // Verify the live Carrefour folder before starting the longer Delhaize image collection.
    const c = await open('https://www.carrefour.be/fr/folders');
    const cards = await c.locator('[data-folder-id][data-folder-type="market"]').evaluateAll(
      nodes => nodes.map(e => ({ id: e.dataset.folderId, url: e.dataset.folderUrl })),
    );
    const folder = weeklyFolder(cards, today);
    await c.evaluate(carrefour + "\nvoid 0;");
    const cf = await c.evaluate(async id => {
      await window._carrefour(id);
      return { data: { promos: window._CFR, house: window._CHB }, keys: window._KEYS };
    }, folder);
    if (!cf.data.house.length || !cf.keys.length) throw new Error('Carrefour returned no reference products or photos');
    const i = await open('https://cdn.carrefour.eu/robots.txt');
    await i.evaluate(cdn + "\nvoid 0;");
    const photos = await i.evaluate(async keys => { await window._cdnThumbs(keys); return window._CT; }, cf.keys);
    console.log('Carrefour:', cf.data.promos.length, 'products;', Object.keys(photos).length, 'photos');

    const d = await open('https://www.delhaize.be/fr');
    await d.evaluate(delhaize + "\nvoid 0;");
    const dh = await d.evaluate(async () => {
      await window._delhaizeRun;
      if (!window._prog.done || window._prog.err) throw new Error(window._prog.err || 'Delhaize did not finish');
      return { data: { promos: window._DFR, house: window._DHB, thumbs: window._DT }, scores: window._NS };
    });
    if (!dh.data.house.length) throw new Error('Delhaize returned no reference products');
    if (brusselsDate() !== today) throw new Error('Collection crossed midnight in Brussels; run again');
    console.log('Delhaize:', dh.data.promos.length, 'products;', Object.keys(dh.data.thumbs).length, 'photos');

    // Nothing goes into the real checkout or published site at collection time.
    await mkdir(out, { recursive: true });
    const files = {
      'delhaize-fr.json': { pulled: today, ...dh.data },
      'delhaize-nutriscore.json': dh.scores,
      'carrefour-fr.json': { pulled: today, folder, ...cf.data },
      'carrefour-photos.json': photos,
    };
    for (const [name, data] of Object.entries(files))
      await writeFile(join(out, name), JSON.stringify(data), { flag: 'wx' });
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
