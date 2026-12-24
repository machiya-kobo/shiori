// Tests for web/app/api.js, the web app's server calls, against a fake
// server: which vaults are shared comes from Kura, and another vault's note
// reaches Hister only while Kura, asked afresh, still shares it. Also how
// the search page (patches/shiori/search.js) and the web app (web/app/app.js)
// are wired to it: those need a browser, so their source is checked.
// Run: node --test scripts/*.test.mjs

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

// search-core in its own context, as the page has it on globalThis.
const core = { URL, URLSearchParams };
core.globalThis = core;
vm.createContext(core);
vm.runInContext(read('../patches/shiori/search-core.js'), core);
globalThis.ShioriSearch = core.ShioriSearch;
const S = core.ShioriSearch;

// The fake server: `vaults` is Kura's answer (null: Kura is down); every
// request is recorded.
const server = { vaults: null, calls: [], save: { status: 202 } };
globalThis.fetch = async (url, init = {}) => {
  server.calls.push({ url, init });
  // The small-web gateway's save: a status, or `down` (no answer).
  if (url === '/smallweb/api/save') {
    if (server.save.down) throw new TypeError('Load failed');
    const { status } = server.save;
    const body = status === 202 ? { queued: true, url: JSON.parse(init.body).url } : { error: 'nope' };
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }
  if (url === '/kura/api/vaults') {
    if (!server.vaults) throw new TypeError('Load failed');
    return new Response(JSON.stringify({ vaults: server.vaults }));
  }
  if (url === '/api/delete') return new Response(JSON.stringify({ matched: 1 }));
  // Hister's search: `server.searchFor(text)` or `server.search` when set (notes from Hister).
  if (server.searchFor && String(url).startsWith('/search?')) {
    const reply = server.searchFor(JSON.parse(new URL(url, 'https://h.example').searchParams.get('query')).text);
    if (!reply) return new Response('down', { status: 502 });
    return new Response(JSON.stringify(reply));
  }
  if (server.search && String(url).startsWith('/search?')) return new Response(JSON.stringify(server.search));
  return new Response('{}');
};
const api = await import('../web/app/api.js');

const WORK = 'https://kura.example/v/work/n/Plan';
const vaults = (workPrivate) => [
  { name: 'personal', default: true, private: false },
  { name: 'work', default: false, private: workPrivate },
];
const sentToHister = () => server.calls.filter((c) => /^\/api\/(history|label|delete)$/.test(c.url));
function reset(list) {
  server.vaults = list;
  server.calls = [];
}

test("a web result's picture goes through SearXNG's image proxy, under either of its names", () => {
  globalThis.location ??= new URL('https://app.example/');
  assert.equal(api.proxiedImage('/image?url=x&h=y'), '/searx/image?url=x&h=y');
  assert.equal(api.proxiedImage('/image_proxy?url=x&h=y'), '/searx/image_proxy?url=x&h=y');
  for (const no of ['https://pictures.example/a.png', '/search?q=x', '', null]) assert.equal(api.proxiedImage(no), '');
});

test("the web app's vaults come from Kura and say which are shared; a failure shares none", async () => {
  reset(vaults(false));
  assert.equal((await api.kuraVaults()).length, 2);
  assert.equal(S.isPrivateNote(WORK), false);
  reset(null);
  assert.equal((await api.kuraVaults()).length, 0);
  assert.equal(S.isPrivateNote(WORK), true);
});

test('a vault made private after the app read it: nothing about its note reaches Hister', async () => {
  reset(vaults(false));
  await api.kuraVaults();
  assert.equal(S.isPrivateNote(WORK), false, 'shared, as cached');
  reset(vaults(true));
  await api.recordOpened(WORK, 'Plan', 'plan');
  await assert.rejects(api.setLabel(WORK, 'x'));
  await assert.rejects(api.deletePage(WORK));
  await assert.rejects(api.forgetOpened(WORK, 'plan'));
  assert.deepEqual(sentToHister(), []);
  assert.equal(server.calls.filter((c) => c.url === '/kura/api/vaults').length, 4, 'Kura asked before each');
});

test("Kura out of reach: another vault's note is private; while Kura shares it, it goes", async () => {
  reset(vaults(false));
  await api.kuraVaults();
  reset(null);
  await api.recordOpened(WORK, 'Plan', 'plan');
  assert.deepEqual(sentToHister(), []);
  // Shared again: the label asks afresh (and keeps the answer); an open,
  // already refused by the copy, then goes too.
  reset(vaults(false));
  await api.setLabel(WORK, 'x');
  await api.recordOpened(WORK, 'Plan', 'plan');
  assert.deepEqual(sentToHister().map((c) => c.url), ['/api/label', '/api/history']);
});

test("the default vault's notes and pages never wait on Kura", async () => {
  reset(null);
  await api.recordOpened('https://kura.example/n/Plan', 'Plan', 'plan');
  await api.setLabel('https://example.com/', 'x');
  assert.equal(server.calls.some((c) => c.url === '/kura/api/vaults'), false);
  assert.equal(sentToHister().length, 2);
});

test('a file from the folders Hister watches is never recorded, labelled or deleted', async () => {
  reset(vaults(false));
  const FILE = 'file:///home/u/notes/pi.md';
  await api.recordOpened(FILE, 'Pi', 'pi');
  await assert.rejects(api.setLabel(FILE, 'x'));
  await assert.rejects(api.deletePage(FILE));
  assert.deepEqual(sentToHister(), []);
  // The search page's own open: refused by address too.
  assert.match(read('../patches/shiori/search.js'), /S\.isPrivateNote\(url\) \|\| S\.isLocalFile\(url\)\) return;/);
});

test('the search page and the web app read the vaults through S.loadVaults, and ask afresh before Hister', () => {
  const page = read('../patches/shiori/search.js');
  assert.match(page, /const vaultsReady = \(\) => S\.loadVaults\(readVaultsNow\)/);
  assert.match(page, /S\.isPrivateNoteNow\(url, readVaultsNow\)\.then/);
  assert.doesNotMatch(page, /S\.useVaults\(/, 'only through S.loadVaults');
  const app = read('../web/app/app.js');
  assert.match(app, /const loadVaults = \(\) => \{[\s\S]*?api\.kuraVaults\(\)/);
  assert.match(app, /Promise\.all\(\[[^\]]*loadVaults\(\)/, 'read at start');
  assert.doesNotMatch(app, /S\.useVaults\(/, 'only through api.kuraVaults');
});

test("the web app's look sets the theme-color metas from S.themeColorMetas", () => {
  const app = read('../web/app/app.js');
  const look = app.slice(app.indexOf('function applyLook()'), app.indexOf('function recordSearch('));
  assert.match(look, /S\.themeColorMetas\(theme, palette\)/);
  assert.match(look, /meta\[name="theme-color"\]/);
});

test("the web app's type is rem-sized, so Text Size scales it in Safari too", () => {
  const css = read('../web/app/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /font:\s*-apple-system-/, 'a system font keyword sets an absolute size in WebKit');
  const app = read('../web/app/app.js');
  // This device's own size (Use This Device's Size) over the shared one.
  assert.match(app, /const size = deviceTextSize\(\) \|\| settings\.textSize;/);
  assert.match(app, /style\.fontSize = `\$\{Math\.round\(100 \* \(TEXT_SCALE\[size\] \|\| systemTextScale\(\)\)\)\}%`/);
});

test("Kura's own sign-in: read with where you stand, never throwing (the Machiya row)", async () => {
  const real = globalThis.fetch;
  let answer = () => new Response(JSON.stringify({ prefs: { theme: 'day' } }));
  globalThis.fetch = async () => answer();
  try {
    assert.equal((await api.kuraPrefs()).status, 200);
    answer = () => new Response('{"error":"sign in first"}', { status: 401 });
    assert.equal((await api.kuraPrefs()).status, 401);
    answer = () => { throw new TypeError('Load failed'); };
    assert.equal((await api.kuraPrefs()).status, 0);
  } finally {
    globalThis.fetch = real;
  }
});

test("the account's preferences: /machiya/api/prefs on this host, its revision as the ETag, never throwing", async () => {
  const real = globalThis.fetch;
  const sent = [];
  let answer = () => new Response(JSON.stringify({ v: 1, rev: 7, prefs: { theme: 'day' }, updated: { theme: 100 } }));
  globalThis.fetch = async (url, init = {}) => {
    sent.push({ url, init });
    return answer();
  };
  try {
    assert.deepEqual(JSON.parse(JSON.stringify(await api.accountPrefs())), { status: 200, snapshot: { rev: 7, prefs: { theme: 'day' }, updated: { theme: 100 } } });
    assert.equal(sent[0].url, '/machiya/api/prefs');
    assert.equal(sent[0].init.credentials, 'same-origin');
    assert.equal(sent[0].init.headers['If-None-Match'], undefined);
    sent.length = 0;
    answer = () => new Response(null, { status: 304 });
    assert.equal((await api.accountPrefs(7)).status, 304);
    assert.equal(sent[0].init.headers['If-None-Match'], '"7"');
    answer = () => new Response('{"error":"sign in"}', { status: 401 });
    assert.equal((await api.accountPrefs()).status, 401);
    answer = () => { throw new TypeError('Load failed'); };
    assert.equal((await api.accountPrefs()).status, 0);
    sent.length = 0;
    answer = () => new Response(JSON.stringify({ v: 1, rev: 8, prefs: { theme: 'night' }, updated: { theme: 200 } }));
    assert.equal((await api.putAccountPrefs({ theme: 'night', palette: null })).status, 200);
    assert.equal(sent[0].init.method, 'PUT');
    assert.deepEqual(JSON.parse(sent[0].init.body), { prefs: { theme: 'night', palette: null } });
  } finally {
    globalThis.fetch = real;
  }
});

test('the web app follows the account: one contact on load, on return and after a change here', () => {
  const app = read('../web/app/app.js');
  assert.match(app, /void contactAccount\(\);/, 'on load, after the first draw');
  assert.match(app, /Date\.now\(\) - prefsAt >= 30_000\) void contactAccount\(\)/, 'on return after 30 s');
  assert.match(app, /if \(!fromAccount && \(\['theme', 'palette', 'textSize', 'pills'\]\.includes\(key\) \|\| Object\.hasOwn\(S\.prefsShioriKeys\(\), key\)\)\) soonContact\(\);/);
  assert.match(app, /S\.prefsSync\(\{ mine: now, seen, answer \}\)/);
  assert.doesNotMatch(app, /putKuraPrefs|kura\/api\/prefs'.*PUT/, 'Kura is no longer written');
});

test("the web app's Settings say whether Kura knows you, and All says when it asks", () => {
  const app = read('../web/app/app.js');
  const row = app.slice(app.indexOf('function machiyaRow()'), app.indexOf('/**\n * Settings → Feeds & Export'));
  assert.match(row, /\? \['Signed in'/);
  assert.match(row, /: \['Not signed in', link\(S\.roomSignInURL\(false, settings\.niwaURL, ROOMS_STAMP, location\.origin, location\.href\), 'Sign In'\)\]/);
  // Only on the identity file: never when Kura names Hister's sign-in, asks nothing or didn't answer.
  assert.match(row, /if \(!settings\.niwaURL \|\| !\(status === 200 \|\| \(status === 401 && !helperSignIn\)\)\) return null;/);
  // In Account, asked afresh, and left out beside Hister's rows: one sign-in.
  const account = app.slice(app.indexOf('function accountGroup('), app.indexOf('function prefsStateLine('));
  assert.match(account, /void loadKuraStatus\(\)\.then\(\(\) => \{\s*machiya = machiyaRow\(\);/, 'asked afresh');
  assert.match(account, /const rows = \[\.\.\.histerRows, histerRows\.length \? null : machiya\]\.filter\(Boolean\);/);
  // All: a 401 from Kura is the Notes pill's notice, not silence.
  assert.match(app, /error\.status === 401 \? \{ signIn: error/);
  assert.match(app, /if \(notes && notes\.signIn\) container\.append\(h\('section', \{ class: 'list-section' \}, signInStatus\(/);
  assert.match(app, /if \(error\.status === 401\) notesWantSignIn = error;/);
  // On Hister's sign-in, Kura's Sign In renews this host's sign-in (S.roomSignInURL), not Kura's own host.
  assert.match(app, /S\.roomSignInURL\(!!\(error && error\.helperSignIn\), settings\.niwaURL, ROOMS_STAMP/);
});

test("the search page's Sign In for Kura is a link Safari follows", () => {
  const page = read('../patches/shiori/search.js');
  const css = read('../patches/shiori/search.css');
  // Never inside the heading's <button> (Safari doesn't follow a link there):
  // the heading becomes a plain row, the link clickable and not faded.
  assert.match(page, /const row = el\('div', \{ class: 'fold-head' \}, \.\.\.head\.childNodes\);\s*head\.replaceWith\(row\);/);
  assert.match(page, /\$\('vault'\)\.classList\.add\('signin'\);/);
  assert.match(css, /\.fold\.empty\.signin \{ opacity: 1; \}/);
  assert.match(css, /\.fold\.signin \.fold-head a \{ pointer-events: auto;/);
  // Hister's sign-in: this host's sign-in, from Kura's 401 (S.roomSignInURL).
  assert.match(page, /S\.roomSignInURL\(!!\(error && error\.helperSignIn\), niwaBase, '__SHIORI_ROOMS__', location\.origin, location\.href\)/);
});

test("the extension's page tries a room once more when its sign-in came late, and points at the app's Account", () => {
  const page = read('../patches/shiori/search.js');
  // The Mac's keychain can hold the sign-in past the page's 500 ms wait.
  assert.match(page, /if \(room && r\.status === 401 && !sameOrigin\(url\) && !\(await machiyaTokenReady\) && \(await machiyaTokenLate\)\) \{/);
  assert.match(page, /r = await fetch\(url, await roomInit\(url, \{ \.\.\.init, signal: AbortSignal\.timeout\(timeout\) \}, true\)\);/);
  // One sign-in, the app's: never "Sign in to Machiya" by name.
  assert.match(page, /asks you to sign in: Settings → Account in the Shiori app\./);
  assert.match(page, /didn’t accept your sign-in: sign in again in the Shiori app \(Settings → Account\)\./);
  assert.doesNotMatch(page, /Sign in to Machiya/);
});

test('a slow web sends the search page to DuckDuckGo only when nothing answered', () => {
  const page = read('../patches/shiori/search.js');
  // Hister or Kura answering (nothing found, a sign-in asked) keeps the page.
  assert.match(page, /if \(!histerDocs\.length && !vaultDocs\.length && !answered\) \{\s*location\.replace\(S\.fallbackURL\(q\)\);/);
  // Hister (twice), Kura (twice), and Your Media finding something.
  assert.equal((page.match(/answered = true;/g) || []).length, 5);
});

test("leaving the search page never turns into a jump to DuckDuckGo", () => {
  const page = read('../patches/shiori/search.js');
  // Declared before anything can fetch, set on every way out, the sign-in's included.
  assert.ok(page.indexOf('let pageLeft = false;') < page.indexOf('async function fetchJSON('));
  // beforeunload alone (a link that never leaves) counts for 3 s; pagehide holds.
  assert.match(page, /const leaving = \(\) => pageLeft \|\| Date\.now\(\) - unloadingAt < 3000;/);
  assert.match(page, /addEventListener\('beforeunload', \(\) => \(unloadingAt = Date\.now\(\)\)\)/);
  assert.match(page, /addEventListener\('pagehide', \(\) => \(pageLeft = true\)\)/);
  assert.match(page, /pageLeft = true;\s*location\.assign\(where\);/);
  // Only the page's own wait counts as the web not answering; a cancel is ignored.
  assert.match(page, /setTimeout\(\(\) => \(\(timedOut = true\), controller\.abort\(\)\), timeout\)/);
  assert.match(page, /if \(leaving\(\) \|\| \(err && err\.name === 'AbortError' && !err\.timedOut\)\) return;/);
  // Nor does a tab left behind for another one switched in place.
  assert.match(page, /if \(leaving\(\) \|\| !live\(\)\) return;\s*if \(!histerDocs\.length && !vaultDocs\.length && !answered\)/);
});

test("the web app marks web results you already have, with the search page's lookup", () => {
  const app = read('../web/app/app.js');
  assert.match(app, /markSaved\(list, shown\.map\(\(r\) => r\.url\)\);/);
  const fn = app.slice(app.indexOf('async function markSaved('), app.indexOf('// --- Preview -----'));
  // In batches short enough to send (a single lookup got 414 from nginx).
  assert.match(fn, /S\.urlLookupQueries\(urls\)/);
  assert.match(fn, /S\.savedLabels\(replies\.flatMap/);
  assert.match(read('../patches/shiori/search.js'), /const lookups = S\.urlLookupQueries\(cards\.map/);
});

test("the web app's Settings are the house's sheet: a tab on a phone, Cancel and Save, the pages inside", () => {
  const app = read('../web/app/app.js');
  const css = read('../web/app/app.css');
  assert.doesNotMatch(read('../web/app/index.html'), /settings-button/);
  assert.match(read('../web/app/index.html'), /<dialog id="settings-sheet" class="msheet"/);
  // The Settings tab opens the sheet, lit while it's open.
  const tabs = app.slice(app.indexOf('function tabs('), app.indexOf('// --- Render'));
  assert.match(tabs, /class: 'settings-tab', 'aria-expanded'/);
  assert.match(tabs, /onclick: \(\) => openSettings\(\)/);
  // ✕ Cancel, the title (focused on opening), ✓ Save; a page has Back to the index.
  const sheet = app.slice(app.indexOf('function openSettings('), app.indexOf('function settingsPage('));
  assert.match(sheet, /round\('cancel', 'Cancel', 'close'/);
  assert.match(sheet, /round\('save', 'Save', 'check'/);
  assert.match(sheet, /sheet\.querySelector\('\.shead h2'\)\.focus\(\)/);
  assert.match(sheet, /class: 'settings-back'/);
  // Changes preview; only Save keeps them, and closing any other way puts them back.
  assert.match(app.slice(app.indexOf('function changeSetting('), app.indexOf('function changeSetting(') + 600), /if \(settingsDraft && !fromAccount\) \{/);
  assert.match(sheet, /if \(draft && !draft\.saved\) revertSettings\(draft\);/);
  // Hidden at every width, not only beside the sidebar.
  const rule = '#list-column > .bar:has(#title.sidebar-says):has(#back[hidden]) { display: none; }';
  assert.ok(css.includes(rule));
  assert.ok(css.lastIndexOf('@media', css.indexOf(rule)) < css.lastIndexOf('}', css.indexOf(rule)), 'not inside a media query');
  // One column that can't widen the sheet; the page holds still under it.
  assert.match(css, /\.msheet \.sbody \{\n  display: grid; grid-template-columns: minmax\(0, 1fr\); grid-auto-rows: max-content;/);
  assert.match(css, /html\.dialog-open, html\.dialog-open body \{ overflow: hidden; \}/);
});

test("the web app's sidebar has no empty heading", () => {
  const app = read('../web/app/app.js');
  assert.doesNotMatch(app, /h\('h2', \{\}, ''\)/);
  assert.match(app, /statusURL \? h\('div', \{ class: 'sidebar-rule', role: 'separator' \}\) : null/);
});

test("the web app's Obsidian Vault field takes a name, not an address", () => {
  const app = read('../web/app/app.js');
  assert.match(app, /text\('obsidianVault', 'Obsidian Vault', 'Your vault’s name', 'text'\)/);
  assert.match(app, /const text = \(key, title, placeholder, type = 'url'\) => \{\s*const input = h\('input', \{ type,/);
});

test("the web app's preview empties when the list beside it no longer has its page", () => {
  const app = read('../web/app/app.js');
  const fn = app.slice(app.indexOf('function dropStaleSelection('), app.indexOf('function status('));
  assert.match(fn, /if \(!wide\(\) \|\| !selected \|\| !container\.isConnected\) return;/);
  assert.match(fn, /r\._doc && r\._doc\.url === selected\.url/);
  assert.match(fn, /selected = null;/);
  // Every list calls it once it's drawn: Hister's and Kura's, All, Opened, the web, the small web.
  assert.equal((app.match(/dropStaleSelection\(container\);/g) || []).length, 5);
});

test("a note's address never goes to Hister's extractors (the ⋯ menu's Show As)", async () => {
  for (const url of [WORK, 'https://kura.example//v/work/n/Plan', 'https://kura.example/%76/work/n/Plan', 'not a url']) {
    reset(vaults(false));
    assert.deepEqual(await api.extractors(url), [], url);
    assert.deepEqual(server.calls, [], `nothing sent for ${url}`);
  }
  reset(null);
  await api.extractors('https://example.com/page');
  assert.deepEqual(server.calls.map((c) => c.url), ['/api/extractors?url=https%3A%2F%2Fexample.com%2Fpage'], 'a web page still asks');
});

test("the web app's ⋯ menu asks for Show As only for a web page, and places it without Delete", () => {
  const app = read('../web/app/app.js');
  const menu = app.slice(app.indexOf('function pageMenu('), app.indexOf('// --- Dialogs'));
  assert.ok(menu.length > 100);
  assert.match(menu, /if \(isNoteDoc\(doc, n\)\) return;\s*try \{\s*const names = await api\.extractors\(doc\.url\)/, 'notes return before asking');
  assert.doesNotMatch(menu, /querySelector\('\.danger'\)/, 'Show As has its own place, Delete or not');
  assert.match(app, /function isNoteDoc\(doc, n = note\(doc\)\) \{\s*return !!n \|\| doc\.label === 'vault' \|\| S\.noteVault\(doc\.url\) !== null \|\| S\.isNoteURL\(/);
});

test("Hister's preview is never asked for another vault's note, shared or not", async () => {
  for (const url of [WORK, 'https://kura.example//v/team/n/Plan', 'not a url']) {
    reset(vaults(false));
    await assert.rejects(api.preview(url), url);
    assert.deepEqual(server.calls, [], `nothing sent for ${url}`);
  }
  reset(null);
  await api.preview('https://example.com/page');
  await api.preview('https://kura.example/n/Plan');
  assert.equal(server.calls.length, 2, "a page and the default vault's note still ask");
});

test("the web app's page view, given only a note's address, previews it as a note", () => {
  const app = read('../web/app/app.js');
  assert.match(app, /\{ url, title: '', domain: hostOf\(url\), \.\.\.\(isNoteDoc\(\{ url \}\) \? \{ label: 'vault' \} : \{\}\) \}/);
});

// --- Add Page and the share target (the small-web gateway's POST /api/save) ---

const KURA = 'https://kura.example/';
const KONBINI = 'https://konbini.example/';
// As the app's isNoteDoc reads a bare address.
const isNote = (url) => S.noteVault(url) !== null || S.isNoteURL(url, KURA, KONBINI);
const check = (text) => api.checkPageURL(text, { isNote });

test('Add Page takes http, https, gemini and gopher addresses, and adds https:// to a bare one', () => {
  for (const [text, url] of [
    ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['  http://example.com/  ', 'http://example.com/'],
    ['gemini://geminiprotocol.net/docs/', 'gemini://geminiprotocol.net/docs/'],
    ['gopher://gopher.example/1/phlog', 'gopher://gopher.example/1/phlog'],
    ['example.com/article', 'https://example.com/article'],
  ]) assert.deepEqual(check(text), { url }, text);
  for (const text of ['', '   ', 'ftp://example.com/f', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@example.com', 'two words', 'gemini:nohost', 'https://']) {
    assert.ok(check(text).error, `refused: ${JSON.stringify(text)}`);
  }
});

test('Add Page refuses a user name or password in the address', () => {
  for (const text of ['https://user@example.com/', 'https://user:pw@example.com/', 'gemini://me@example.org/', 'https://:pw@example.com/']) {
    assert.match(check(text).error, /user name and password/, text);
  }
});

test("Add Page never takes a note: a private vault's /v/ path in any form, on any host, or any Kura note", () => {
  for (const text of [
    'https://kura.example/v/work/n/Plan',
    'https://anywhere.example/v/work/n/Plan',
    'https://anywhere.example/v/work/',
    'https://anywhere.example/v/work',
    'https://anywhere.example//v/work/n/Plan',
    'https://anywhere.example///v/work/x',
    'https://anywhere.example/%76/work/n/Plan',
    'https://anywhere.example/%2fv/work/n/Plan',
    'https://anywhere.example/a/../v/work/n/Plan',
    'https://anywhere.example/a/%2e%2e/v/work/n/Plan',
    'https://anywhere.example/v/%2577ork/n/Plan',
    'gemini://capsule.example/v/work/n/Plan',
    'gopher://hole.example//v/work/0/Plan',
    'kura.example/v/work/n/Plan',
    // The default vault's notes and Konbini's cards, by their homes or hosts.
    'https://kura.example/n/Plan',
    'https://konbini.example/p/plan',
    'https://niwa.other.example/n/Plan',
    'https://kura.other.example/n/Plan',
  ]) assert.match(check(text).error || '', /note/, text);
  // A /v/ that doesn't start the path is just a page.
  assert.deepEqual(check('https://example.com/docs/v/work/'), { url: 'https://example.com/docs/v/work/' });
  assert.deepEqual(check('https://example.com/vv/work/'), { url: 'https://example.com/vv/work/' });
});

test("the share target's url, title and text: the url, else the first http(s) link in the text", () => {
  const shared = (qs) => api.sharedPage(new URLSearchParams(qs));
  assert.equal(shared(''), null, 'not a share');
  assert.equal(shared('q=lantern'), null, 'not a share');
  assert.deepEqual(shared('url=https%3A%2F%2Fexample.com%2Fa&title=A%20page&text=ignored'), { url: 'https://example.com/a', title: 'A page' });
  assert.deepEqual(shared('title=Lanterns&text=Read%20this%3A%20https%3A%2F%2Fexample.com%2Flantern%3Fx%3D1.%20So%20good'), { url: 'https://example.com/lantern?x=1', title: 'Lanterns' });
  assert.deepEqual(shared('url=&text=(see%20https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FLantern_(disambiguation))'), { url: 'https://en.wikipedia.org/wiki/Lantern_(disambiguation)', title: '' });
  assert.deepEqual(shared('text=%22http%3A%2F%2Fexample.com%2Fq%22!'), { url: 'http://example.com/q', title: '' });
  assert.deepEqual(shared('text=gemini%3A%2F%2Fcapsule.example%2F%20only'), { url: '', title: '' }, 'only http(s) is looked for in text');
  assert.deepEqual(shared('text=nothing%20here&title=%20T%20'), { url: '', title: 'T' });
  assert.equal(shared(`title=${'x'.repeat(400)}`).title.length, 300);
});

test("Add Page's save: the body, and what each answer says", async () => {
  reset(null);
  server.save = { status: 202 };
  const ok = await api.savePage('gemini://capsule.example/', 'A capsule');
  assert.deepEqual(ok, { ok: true, message: 'Saving… it’ll be in your pages shortly.' });
  assert.doesNotMatch(ok.message, /^Saved/);
  const [call] = server.calls;
  assert.equal(call.url, '/smallweb/api/save');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.credentials, 'same-origin');
  assert.equal(call.init.headers['Content-Type'], 'application/json');
  assert.equal('Origin' in call.init.headers, false, 'same-origin: no Origin of its own');
  assert.deepEqual(JSON.parse(call.init.body), { url: 'gemini://capsule.example/', title: 'A capsule' });
  reset(null);
  await api.savePage('https://example.com/');
  assert.deepEqual(JSON.parse(server.calls[0].init.body), { url: 'https://example.com/' }, 'no title, none sent');
  const said = async (save) => {
    server.save = save;
    const reply = await api.savePage('https://example.com/');
    assert.equal(reply.ok, false);
    return reply.message;
  };
  assert.match(await said({ status: 400 }), /can’t save that address/);
  assert.match(await said({ status: 403 }), /doesn’t take saves from here/);
  assert.match(await said({ status: 429 }), /20 pages waiting/);
  assert.match(await said({ status: 500 }), /answered 500/);
  assert.match(await said({ down: true }), /didn’t answer/);
  server.save = { status: 202 };
});

test("the web app's tab bar is the rooms' shared one: edge to edge, its tabs sharing the width", () => {
  const css = read('../web/app/app.css');
  // A rule of its own at the top level (the wide layout's `#tabs { display: none }` is indented).
  const block = (sel) => { const at = css.indexOf(`\n${sel} {`); return css.slice(at, css.indexOf('}', at)); };
  const bar = block('#tabs');
  // Centred and sized to its content, five tabs ran off a phone.
  assert.doesNotMatch(bar, /translateX/);
  assert.match(bar, /left: calc\(8px \+ env\(safe-area-inset-left\)\); right: calc\(8px \+ env\(safe-area-inset-right\)\)/);
  assert.match(block('#tabs button'), /flex: 1 1 0; min-width: 0;/);
  // The rooms' see-through glass: the card colour at 70%, blurred and saturated.
  assert.match(bar, /background: color-mix\(in srgb, var\(--card\) 70%, transparent\)/);
  assert.match(bar, /-webkit-backdrop-filter: blur\(20px\) saturate\(180%\); backdrop-filter: blur\(20px\) saturate\(180%\)/);
  assert.match(css, /#tabs button > span \{[^}]*text-overflow: ellipsis/);
});

test("every search field has the rooms' X and a submit magnifier, at every width", () => {
  const app = read('../web/app/app.js');
  const appCSS = read('../web/app/app.css');
  const html = read('../patches/shiori/search.html');
  const pageCSS = read('../patches/shiori/search.css');
  // The web app's main field and a list's "Search in" field.
  assert.match(app, /h\('div', \{ class: 'searchfield' \}, searchInput, ghost, \.\.\.searchButtons\)/);
  assert.match(app, /h\('div', \{ class: 'searchfield' \}, field, \.\.\.fieldButtons\)/);
  assert.match(appCSS, /input:placeholder-shown ~ \.field-clear \{ display: none; \}/);
  assert.doesNotMatch(appCSS, /\.field-go \{ display: none; \}/);
  assert.match(appCSS, /\.field-clear \{ right: 44px; \}\n\.searchfield input\[type="search"\] \{ padding-right: 84px; \}/);
  // The search page: its X (line glyph) and a submit magnifier, beside it.
  assert.match(html, /<button id="go" class="field-button" type="submit"/);
  assert.doesNotMatch(html, /title="Clear search">×</);
  assert.doesNotMatch(pageCSS, /#go \{ display: none; \}/);
  assert.match(pageCSS, /\n#clear \{ right: 44px; \}/);
  assert.match(pageCSS, /body:not\(\.home\) #clear \{ right: calc\(44 \* var\(--u\)\); \}/);
});

test('installed on an iPhone, the web app starts 12px under the status bar, as the rooms do', () => {
  const appCSS = read('../web/app/app.css');
  // Installed on an iPhone only: safe area + 12px.
  assert.match(appCSS, /@supports \(-webkit-touch-callout: none\) \{\n  @media \(display-mode: standalone\) and \(max-width: 759px\) \{[^}]*padding-top: calc\(12px \+ env\(safe-area-inset-top\)\);/);
});

test("the web app's modules parse (the other tests read them as text)", () => {
  const dir = mkdtempSync(join(tmpdir(), 'shiori-parse-'));
  try {
    for (const name of ['app.js', 'api.js', 'sw.js']) {
      const copy = join(dir, name.replace(/\.js$/, '.mjs'));
      writeFileSync(copy, read(`../web/app/${name}`));
      const r = spawnSync(process.execPath, ['--check', copy], { encoding: 'utf8' });
      assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the web is searched only on purpose: Return, a recent search, Did you mean, the Web pill (each web search counts)', () => {
  const app = read('../web/app/app.js');
  // Typing searches with no w; Return (record) adds w=1.
  assert.match(app, /go\('search', \{ q, s, \.\.\.\(record \? \{ w: '1' \} : \{\}\) \}, \{ replace: view === 'search' \}\);/);
  assert.match(app, /item\(text, 'search', \{ q: text, s: params\.get\('s'\) \|\| 'all', w: '1' \}/);
  assert.match(app, /go\('search', \{ q: fix, s: scope, w: '1' \}\)/);
  // The Web pill, and the web's own tabs (Images, Videos, News), are searches on purpose too.
  assert.match(app, /keep\(\{ s, \.\.\.\(s === 'web' \|\| WEB_TABS\.includes\(s\) \? \{ w: '1' \} : \{\}\) \}\)/);
  // All, Web and the web's tabs ask the web only with it.
  assert.match(app, /if \(!settings\.webResults \|\| !web\) \{/);
  assert.match(app, /if \(web\) webList\(list, q\);/);
  assert.match(app, /if \(web\) webTabList\(list, q, scope\);/);
  // Their choices narrow what came back: they never search again.
  const tabs = app.slice(app.indexOf('function webChoiceMenus('), app.indexOf('/** An image result:'));
  assert.doesNotMatch(tabs, /api\.web\(/);
  // Respellings come from the autocompleter, never a web search.
  assert.doesNotMatch(app, /api\.web\([^)]*\)\.then\(\(d\) => d\.suggestions/);
});

test("Settings opens on Appearance and ends on Account and About; who's signed in is read without a trip to the sign-in", () => {
  const app = read('../web/app/app.js');
  const api = read('../web/app/api.js');
  // The apps' pages, in their order: Appearance first, Account (with About) last.
  const pages = [...app.slice(app.indexOf('const SETTINGS_PAGES = ['), app.indexOf('];', app.indexOf('const SETTINGS_PAGES = ['))).matchAll(/\['(\w+)', '/g)].map((m) => m[1]);
  assert.deepEqual(pages, ['appearance', 'search', 'results', 'media', 'ai', 'feeds', 'account']);
  assert.match(app, /case 'appearance':\n\s+return group\('Appearance', \[/);
  assert.match(app, /case 'account':\n\s+return \[\n\s+accountGroup\(group\),\n\s+\.\.\.group\('About'/);
  assert.match(app, /const account = S\.histerAccount\(status, json\);/);
  const start = api.indexOf('export async function profile(');
  const fn = api.slice(start, api.indexOf('\n}\n', start));
  assert.doesNotMatch(fn, /request\(/);
  assert.match(fn, /credentials: 'same-origin'/);
  assert.match(read('../patches/shiori/search.js'), /body\.push\(\.\.\.accountGroup\(\)\);\n(\s+\/\/[^\n]*\n)*\s+const source = /);
});

test("the hosted pages' Sign Out posts to the helper on their own origin", () => {
  for (const file of ['../web/app/app.js', '../patches/shiori/search.js']) {
    const src = read(file);
    assert.match(src, /\{ method: 'post', action: '\/machiya\/signout', class: 'sign-out' \}/, file);
    assert.match(src, /'Sessions…'/, file);
  }
});

test("notes from Hister: its label:vault search, the default vault's notes alone, in Kura's shape", async () => {
  reset(null);
  server.search = {
    total: 3,
    page_key: 'next-key',
    documents: [
      { url: 'https://kura.example/n/Projects/Lantern%20festival%20kit', title: 'Lantern festival kit', label: 'vault', metadata: { vault_path: 'Projects/Lantern festival kit.md' } },
      { url: WORK, title: 'Plan', label: 'vault' },
      { url: 'https://kura.example/n/Workshop/Log', title: 'Log', label: 'vault' },
    ],
  };
  try {
    const page = await api.histerNotes('lantern', { limit: 3 });
    const sent = server.calls.find((c) => String(c.url).startsWith('/search?'));
    const query = JSON.parse(new URLSearchParams(String(sent.url).split('?')[1]).get('query'));
    assert.equal(query.text, '(lantern|lantern*) label:vault');
    assert.equal(query.sort, undefined);
    assert.deepEqual(page.documents.map((d) => d.url), ['https://kura.example/n/Projects/Lantern%20festival%20kit', 'https://kura.example/n/Workshop/Log']);
    assert.equal(page.documents[0].path, 'Projects/Lantern festival kit.md');
    assert.equal(page.total, 2);
    // a full page from Hister: its key goes on
    assert.equal(page.next, 'next-key');
    // no Kura was asked
    assert.ok(!server.calls.some((c) => String(c.url).startsWith('/kura/')));
    // the newest first with no words
    server.calls = [];
    await api.histerNotes('', { limit: 3 });
    const newest = server.calls.find((c) => String(c.url).startsWith('/search?'));
    assert.equal(JSON.parse(new URLSearchParams(String(newest.url).split('?')[1]).get('query')).sort, 'date');
  } finally {
    server.search = null;
  }
});

test('the search page and the web app read notes from the source Notes From picks', () => {
  const page = read('../patches/shiori/search.js');
  assert.match(page, /S\.notesSource\(settings\.notesSource \|\| '', kuraSetUp\)/);
  assert.match(page, /S\.histerNotesText\(text\)/);
  assert.match(page, /S\.histerNoteDocuments\(reply\)/);
  // a note previews from Kura only when notes come from Kura
  assert.match(page, /note && kuraBase && path && !notesFromHister/);
  assert.match(page, /key: 'notesSource', label: 'Notes From'/);
  const app = read('../web/app/app.js');
  assert.match(app, /S\.notesSource\(settings\.notesSource \|\| '', !!settings\.niwaURL\)/);
  // every notes list goes through notesList (api.kura only inside it)
  assert.equal((app.match(/api\.kura\(/g) || []).length, 1);
  assert.match(app, /n && n\.path && !notesFromHister\(\)/);
  // Notes From is this device's own: never the account's
  assert.ok(!read('./prefs.schema.json').includes('notes_source'));
  // the extension's background knows the key, '' until chosen
  assert.match(read('../patches/ext/core.js'), /notesSource: '',/);
  // the hosted page says whether Kura is set up (/kura/ is always routed)
  assert.match(read('../web/shim.js'), /kuraConfigured: !!merged\.niwaURL/);
});

test('identical reads in flight are sent once, each caller gets its own copy; only the web\'s replies are kept', async () => {
  reset(vaults(false));
  const webCalls = () => server.calls.filter((c) => String(c.url).startsWith('/searx/search?')).length;
  // The web search: two draws asking at once (each search counts).
  const [a, b] = await Promise.all([api.web('lantern'), api.web('lantern')]);
  assert.equal(webCalls(), 1);
  a.mutated = true;
  assert.equal(b.mutated, undefined, 'each caller has its own copy');
  // Once answered it's kept a while (each web search counts): a redraw or a move between All and Web asks nothing.
  const c = await api.web('lantern');
  assert.equal(webCalls(), 1);
  assert.equal(c.mutated, undefined, 'a kept reply is a copy too');
  // Another search, or another time range, is its own request.
  await Promise.all([api.web('lantern'), api.web('washi'), api.web('lantern', 1, 'week')]);
  assert.equal(webCalls(), 3);
  assert.ok(server.calls.some((call) => String(call.url).includes('time_range=week')));
  // Hister's searches are shared in flight, never kept after.
  server.calls = [];
  await Promise.all([api.search('lantern'), api.search('lantern')]);
  assert.equal(server.calls.filter((c) => String(c.url).startsWith('/search?')).length, 1);
  await api.search('lantern');
  assert.equal(server.calls.filter((c) => String(c.url).startsWith('/search?')).length, 2);
  // A write is never shared.
  server.calls = [];
  await Promise.all([api.recordOpened('https://a.example/', 'A', 'a'), api.recordOpened('https://a.example/', 'A', 'a')]);
  assert.equal(server.calls.filter((c) => c.url === '/api/history').length, 2);
});

test('each draw of the list gets a box of its own, so a late reply from another pill never shows under this one', () => {
  const app = read('../web/app/app.js');
  assert.match(app, /function freshList\(\) \{[\s\S]*?\$\('list'\)\.replaceChildren\(host\);/);
  const search = app.slice(app.indexOf('function viewSearch('), app.indexOf('"Did you mean'));
  assert.match(search, /const list = freshList\(\);/);
  // Only the no-pull attribute still goes to #list itself.
  assert.equal((search.match(/\$\('list'\)/g) || []).length, 1);
});

test('a note preview\'s table cells break at word edges, not anywhere (columns never shrink to a letter)', () => {
  for (const file of ['../web/app/app.js', '../patches/shiori/search.js', '../Shiori/PreviewWebView.swift']) {
    const src = read(file);
    assert.match(src, /td,\s*th\s*\{[^\n]*overflow-wrap:\s*break-word/, file);
  }
});

test('the web app\'s search field is a pill, as the rooms\' (vaultkit form.search.searchbar)', () => {
  const css = read('../web/app/app.css');
  assert.match(css, /\.searchfield input \{[^}]*border-radius:\s*999px/);
});

test('the search field has one focus ring, drawn inside it, at every width (search page and web app)', () => {
  const css = read('../patches/shiori/search.css');
  assert.match(css, /#q:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: -2px; \}/);
  assert.doesNotMatch(css, /#q:focus-visible \{ outline: 2px solid var\(--accent\); outline-offset: 2px/);
  const app = read('../web/app/app.css');
  assert.match(app, /\.searchfield input:focus-visible \{ outline-offset: -2px; border-color: var\(--accent\); \}/);
});

test('the field is a set 38px tall, its text 15px from 1100px and 16px or more below it (search page and web app)', () => {
  const css = read('../patches/shiori/search.css');
  assert.match(css, /body:not\(\.home\) #q \{\s*height: calc\(38 \* var\(--u\)\); padding: 0 calc\(84 \* var\(--u\)\) 0 calc\(16 \* var\(--u\)\); line-height: normal;/);
  assert.match(css, /body:not\(\.home\) #q \{ font-size: calc\(16 \* var\(--u\)\); \}/);
  const wide = css.slice(css.indexOf('@media (min-width: 1100px) {'));
  assert.match(wide, /body:not\(\.home\) #q \{ font-size: calc\(15 \* var\(--u\)\); \}/);
  const app = read('../web/app/app.css');
  assert.match(app, /\.searchfield input \{[^}]*font-size: max\(16px, 1rem\);[^}]*height: 38px; padding: 0 14px 0 16px; line-height: normal;/);
  assert.match(app, /@media \(min-width: 1100px\) \{\s*\.searchfield input \{ font-size: 15px; \}/);
});

test('the web app\'s search field is centered on the sidebar\'s Library row (one shared --top-row sum)', () => {
  const css = read('../web/app/app.css');
  assert.match(css, /--top-row: max\(34px, calc\(14px \+ max\(18px, 1\.4875rem\)\)\);/);
  assert.match(css, /\+ #search-top \.searchfield \{\s*margin-top: calc\(var\(--top-row\) \/ 2 - 7px\); margin-bottom: 2px;/);
  // The pills follow 10px under the field at every width from 760px.
  assert.match(css, /@media \(min-width: 760px\) \{[\s\S]*?#search-top:not\(\[hidden\]\) \+ #list-top \{ padding-top: 8px; \}/);
});

test('the web app\'s Standard text size is 1.2 times the system\'s on a Mac (13pt body), as the Mac app and the search page', () => {
  const app = read('../web/app/app.js');
  const fn = app.slice(app.indexOf('function systemTextScale('), app.indexOf('function applyLook('));
  assert.match(app, /const MAC_BASE = 1\.2;/);
  assert.match(app, /const IS_MAC = \/Mac\/\.test\(navigator\.platform\) && navigator\.maxTouchPoints < 2;/);
  assert.match(fn, /return \(px \/ 17\) \* \(IS_MAC \? MAC_BASE : 1\);/);
  assert.match(app, /classList\.toggle\('mac', IS_MAC\)/);
});

test('on a Mac the web app\'s text styles are the Mac app\'s sizes (TextStyleFont.macSize x 1.2), not the iPhone\'s', () => {
  const css = read('../web/app/app.css');
  const mac = css.slice(css.indexOf('html.mac {'));
  // Standard's root is 92% of 16 = 14.72px; each value is the Mac app's size over it.
  const root = 14.72;
  const want = { '--fs-title': 22, '--fs-title3': 15, '--fs-body': 13, '--fs-callout': 12, '--fs-sub': 11, '--fs-foot': 10, '--fs-caption': 10, '--fs-caption2': 10 };
  for (const [name, pt] of Object.entries(want)) {
    const m = mac.match(new RegExp(name + ': ([0-9.]+)rem'));
    assert.ok(m, name);
    assert.ok(Math.abs(parseFloat(m[1]) * root - pt * 1.2) < 0.1, `${name}: ${parseFloat(m[1]) * root} vs ${pt * 1.2}`);
  }
  // Every text style is a variable, so none can stay at the iPhone's size on a Mac.
  assert.doesNotMatch(css, /font-size: (0\.6875|0\.75|0\.8125|0\.9375|1\.0625|1\.25|1\.75)rem/);
});

test('the sidebar\'s first search starts level with the pills (the same --top-row sum)', () => {
  const css = read('../web/app/app.css');
  assert.match(css, /#sidebar > \.sidebar-top \+ button \{ margin-top: max\(0px, calc\(29px - var\(--top-row\) \/ 2\)\); \}/);
});

test('the footer sits at the window\'s bottom on a short page and right after the content on a long one', () => {
  const css = read('../patches/shiori/search.css');
  assert.match(css, /body:not\(\.home\):not\(\.with-preview\) \{ display: flex; flex-direction: column; min-height: var\(--vh\); \}/);
  assert.match(css, /body:not\(\.home\):not\(\.with-preview\) > main \{ flex: 1 0 auto; align-content: start; \}/);
  assert.match(css, /body\.with-preview \{ min-height: var\(--vh\); grid-template-rows: auto 1fr auto; \}/);
});

test('the search page sizes its field to the results\' column as drawn (alignField), from 1100px up', () => {
  const src = read('../patches/shiori/search.js');
  const body = src.slice(src.indexOf('function alignField('), src.indexOf('function alignInfo('));
  assert.match(body, /min-width: 1100px/);
  assert.match(body, /gridTemplateColumns/);
  assert.match(body, /setProperty\('width'/);
  assert.match(body, /setProperty\('margin-left'/);
  // Re-measured when the layout classes, the zoom or the size change.
  assert.match(src, /new MutationObserver\([\s\S]*?alignField\(\)[\s\S]*?attributeFilter: \['class', 'style'\]/);
  assert.match(src.slice(src.indexOf('function fitUnits(')), /alignField\(\)/);
});

test('a refresh applies a waiting service worker without the toast (the toast stays for a page left open)', () => {
  const app = read('../web/app/app.js');
  const watch = app.slice(app.indexOf('function watchForUpdates('));
  assert.match(watch, /getEntriesByType\('navigation'\)\[0\][^;]*\.type === 'reload'/);
  assert.match(watch, /if \(reg\.waiting && refreshed\) \{[\s\S]*?postMessage\(\{ type: 'SKIP_WAITING' \}\)/);
  assert.match(watch, /else if \(reg\.waiting && navigator\.serviceWorker\.controller\) toast\(reg\.waiting\)/);
});

test("All's pages come in Hister's own order: the plain words beside the filtered search", async () => {
  const doc = (url, extra = {}) => ({ url, title: url, label: '', ...extra });
  const filtered = { total: 3, page_key: 'k2', documents: [doc('https://org.example/'), doc('https://forum.example/'), doc('https://wiki.example/')] };
  const plain = { total: 5, documents: [doc('https://wiki.example/'), doc('https://kura.example/n/x', { label: 'vault' }), doc('https://org.example/')] };
  const sent = [];
  server.searchFor = (text) => (sent.push(text), text === 'raspberry pi' ? plain : filtered);
  try {
    reset(null);
    const page = await api.rankedSearch('raspberry pi', { limit: 3 });
    assert.deepEqual(sent.sort(), ['raspberry pi', S.histerText('raspberry pi')].sort());
    assert.deepEqual([...page.documents.map((d) => d.url)], ['https://wiki.example/', 'https://org.example/', 'https://forum.example/']);
    assert.equal(page.total, 3);
    assert.equal(page.next, 'k2');
    // Hister syntax turns the bonuses off anyway: the filtered search alone.
    sent.length = 0;
    await api.rankedSearch('label:retro pi', { limit: 3 });
    assert.deepEqual(sent, [S.histerText('label:retro pi')]);
    // The plain search failing leaves the filtered page.
    server.searchFor = (text) => (text === 'raspberry pi' ? null : filtered);
    const fallback = await api.rankedSearch('raspberry pi', { limit: 3 });
    assert.deepEqual([...fallback.documents.map((d) => d.url)], filtered.documents.map((d) => d.url));
  } finally {
    server.searchFor = null;
  }
});

test("All asks for Hister's own order on the search page and in the web app; the Pages pill keeps its paging", () => {
  const page = read('../patches/shiori/search.js');
  const app = read('../web/app/app.js');
  assert.match(page, /histerOrClose\(q, ALL_COUNT, \{ highlight: 'HTML' \}, undefined, respellFrom, \{ ranked: true \}\)/);
  assert.match(page, /S\.rankedPages\(filtered, plain\)/);
  assert.match(app, /api\.rankedSearch\(text, \{ limit: ALL_COUNT \}\)/);
  assert.doesNotMatch(page, /histerOrClose\(q, PAGE_SIZE[^\n]*ranked/);
});
