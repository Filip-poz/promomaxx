import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { weeklyFolder } from '../refresh.mjs';

const active = '6b1a69aeb73c484ae8e6f5dc';
const holiday = '6b1818ccb73c484ae8575b8e';
const future = '6b1a6a3cb73c484ae8e7d564';
function folder(id, from, to, name = '') {
  return { id, url: '/fr/folder/view?' + new URLSearchParams({
    folderID: id, folderContentType: from + ' | ' + to, folderName: name,
  }) };
}
const weekly = folder(active, '14122026', '20122026');
const special = folder(holiday, '25112026', '03012027', 'Catalogue Spécial');
const next = folder(future, '21122026', '03012027', 'Market Promotions de la semaine');

test('selects active weekly offer, not seasonal or upcoming', () => {
  assert.equal(weeklyFolder([special, next, weekly], '2026-12-17'), active);
  assert.equal(weeklyFolder([special, next, weekly], '2026-12-24'), future);
});
test('refuses missing, ambiguous or invalid folder dates', () => {
  assert.throws(() => weeklyFolder([special, next], '2026-12-17'));
  assert.throws(() => weeklyFolder([weekly, folder(holiday, '14122026', '20122026')], '2026-12-17'));
  assert.throws(() => weeklyFolder([folder(active, '30112026', '34112026')], '2026-12-01'));
  assert.throws(() => weeklyFolder([weekly], '2027-01-01'));
});
test('browser runner sections parse independently', async () => {
  const script = await readFile(new URL('../scrape-browser.js', import.meta.url), 'utf8');
  const sections = script.split(/^\/\/ ═+ TAB [123]:[^\n]*$/m);
  assert.equal(sections.length, 4);
  for (const section of sections) new Script(section);
});
