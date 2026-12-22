// Related by Meaning: the cases NogonKit's MeaningMatches is tested on too, and that each page asks for it apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const ctx = { URL, URLSearchParams };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(read('patches/shiori/search-core.js'), ctx);
const S = ctx.ShioriSearch;
// The core's arrays and objects are its own realm's.
const plain = (v) => JSON.parse(JSON.stringify(v));
const cases = JSON.parse(read('scripts/meaning-cases.json'));

test('meaning: only pages of yours, best first, their text never markup', () => {
  for (const c of cases.pages) {
    const found = plain(S.meaningPages(c.reply));
    assert.deepEqual(found.map((d) => d.url), c.urls, c.name);
    assert.deepEqual(found.map((d) => d.text), c.texts, c.name);
  }
  assert.equal(S.meaningPages(null).length, 0);
});

test('meaning: each once, never one already shown, ten at most', () => {
  for (const c of cases.shown) assert.deepEqual(plain(S.meaningShown(c.found.map((url) => ({ url })), c.besides)).map((d) => d.url), c.shown, c.name);
});

test('meaning: asked with the plain words alone, and not at all for syntax', () => {
  assert.deepEqual(plain(S.meaningQuery('old macs')), { text: 'old macs', limit: 1, semantic_enabled: true });
  for (const syntax of ['label:retro macs', '@retro macs', '*', 'macs -apple', '']) assert.equal(S.meaningQuery(syntax), null, syntax);
});

test('meaning: every surface has the setting, on by default, and it stays this device’s own', () => {
  assert.match(read('patches/ext/core.js'), /relatedByMeaning: true/);
  assert.match(read('patches/shiori/search.js'), /relatedByMeaning: true/);
  assert.match(read('patches/shiori/search.js'), /key: 'relatedByMeaning', label: 'Related by Meaning'/);
  assert.match(read('web/app/app.js'), /relatedByMeaning: true/);
  assert.match(read('web/app/app.js'), /toggle\('relatedByMeaning', 'Related by Meaning'\)/);
  assert.match(read('web/shim.js'), /'relatedByMeaning'/);
  assert.match(read('Shiori/AppState.swift'), /var relatedByMeaning = true/);
  assert.match(read('Shiori/SettingsView.swift'), /Toggle\("Related by Meaning", isOn: \$app\.searchPage\.relatedByMeaning\)/);
  assert.ok(!('shiori.relatedByMeaning' in S.accountValues({ relatedByMeaning: false })));
});
