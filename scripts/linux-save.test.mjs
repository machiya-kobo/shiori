// `shiori save`, `shiori send` and Save This Note's Links as they run on Linux (linux/gjs), with GNOME's
// libraries stubbed: what they send to Nogon, and that another vault's note never goes. Run: node --test scripts/*.test.mjs
import './gjs-stub.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.STUB_DATA = mkdtempSync(join(tmpdir(), 'shiori-linux-'));
await import('../patches/shiori/search-core.js');
const { save, sendWaiting } = await import('../linux/gjs/save.js');
const { saveLink } = await import('../linux/gjs/savelinks.js');

const config = { server: 'https://nogon.example/', kura: 'https://kura.example/' };
const NOTE = 'https://kura.example/v/work/n/Secret%20plan';
const OUTBOX = join(process.env.STUB_DATA, 'shiori', 'outbox');
const waiting = () => readdirSync(OUTBOX);
let asked;
/** Nogon answering api/add with `add` (null: out of reach); `pages`: url → where it leads. */
function world({ add = 201, pages = {} } = {}) {
  asked = [];
  globalThis.net = (method, url, body) => {
    asked.push({ method, url, body });
    if (url.startsWith('https://nogon.example/api/add')) return add && { status: add };
    if (url.startsWith('https://nogon.example/api/document')) return { status: 404 };
    return { status: 200, type: 'text/html', url: pages[url] || url, body: '<title>A page</title><p>secret text</p>' };
  };
}
const toNogon = () => asked.filter((a) => a.url.startsWith('https://nogon.example/'));

beforeEach(() => world());

test('linux: an ordinary page is fetched and saved', async () => {
  const r = await save(config, { url: 'https://a.example/post', label: 'books' });
  assert.equal(r.code, 0, r.message);
  const sent = JSON.parse(toNogon()[0].body);
  assert.equal(sent.url, 'https://a.example/post');
  assert.equal(sent.title, 'A page');
});

test("linux: shiori save refuses another vault's note, in any spelling, before fetching it", async () => {
  for (const url of [NOTE, 'https://kura.example//v/work/n/x', 'https://kura.example/%76/work/n/x', 'https://kura.example/a/..//v/work/n/x',
    'https://kura.example\\v\\work\\n\\x', 'https://other.example/v/work/tags/plan']) {
    world();
    const r = await save(config, { url });
    assert.equal(r.code, 1, url);
    assert.match(r.message, /stays in Kura/);
    assert.deepEqual(asked, [], url);
  }
});

test("linux: nor one a link leads to, sent or queued", async () => {
  for (const add of [201, null]) {
    world({ add, pages: { 'https://short.example/x': NOTE } });
    const r = await save(config, { url: 'https://short.example/x' });
    assert.match(r.message, /stays in Kura/);
    assert.deepEqual(toNogon(), []);
    assert.deepEqual(waiting(), []);
  }
});

test("linux: Save This Note's Links refuses one too, without looking it up", async () => {
  world({ pages: { 'https://short.example/x': NOTE } });
  for (const url of ['https://short.example/x', NOTE]) {
    const r = await saveLink(config, { url, text: 'x', notePath: 'A.md' });
    assert.deepEqual([r.outcome, r.reason], ['failed', 'A note from another vault stays in Kura.']);
  }
  assert.ok(toNogon().every((a) => !a.url.includes('work') && a.method === 'HEAD'), JSON.stringify(toNogon()));
  assert.equal((await saveLink(config, { url: 'https://a.example/', text: 'A', notePath: 'A.md' })).outcome, 'saved');
});

test('linux: one queued by an earlier version is dropped, the rest sent', async () => {
  mkdirSync(OUTBOX, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  [NOTE, 'https://a.example/later'].forEach((url, i) =>
    writeFileSync(join(OUTBOX, `00000000000${i}-x.json`), JSON.stringify({ page: { url, title: 't', html: '<p>x</p>', added: now }, attempts: 0 })));
  const r = await sendWaiting(config);
  assert.match(r.message, /Sent 1, dropped 1; 0 waiting/);
  assert.deepEqual(toNogon().map((a) => JSON.parse(a.body).url), ['https://a.example/later']);
});
