// tools/check-services against a fake SearXNG and Nogon. Run: node --test scripts/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../tools/check-services', import.meta.url));

/** A server answering as `reply(url, req)` says ([status, type, body, headers]), with what it was asked. */
async function serve(reply) {
  const asked = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fake.example');
    asked.push({ method: req.method, path: url.pathname, url, token: req.headers['x-access-token'] });
    const [status, type, body, headers = {}] = reply(url, req) || [404, 'text/html', '<h1>Page not found</h1>'];
    res.writeHead(status, { 'content-type': type, ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/`, asked, close: () => new Promise((r) => server.close(r)) };
}

const run = (...args) =>
  new Promise((done) => {
    const child = spawn('python3', [TOOL, ...args]);
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ code, out }));
  });

const JSON_TYPE = 'application/json';

/** SearXNG serving pictures at `serves`, with links naming `links`. */
function searxng({ serves = '/image', links = '/image', json = true, raw = false } = {}) {
  return (url) => {
    if (url.pathname === '/config') return [200, JSON_TYPE, { version: '2026.12.16' }];
    if (url.pathname === '/autocompleter') return [200, JSON_TYPE, ['paper lan', ['paper lanterns']]];
    if (url.pathname === serves) return url.searchParams.get('h') === 'good' ? [200, 'image/webp', 'picture'] : [400, 'text/plain', ''];
    if (url.pathname !== '/search') return null;
    if (!json) return [403, 'text/html', 'Forbidden'];
    // SearXNG writes its links for its own configured address, which can be another.
    const picture = (i) => (raw ? `https://engine.example/${i}.jpg` : `https://searx.example${links}?url=https%3A%2F%2Fi.example%2F${i}.jpg&h=good`);
    const results = [0, 1, 2, 3, 4, 5].map((i) => ({
      url: `https://site${i}.example/`, title: `Secret title ${i}`, score: 1, engines: ['bing'],
      ...(url.searchParams.get('categories') === 'images' ? { thumbnail_src: picture(i) } : {}),
    }));
    return [200, JSON_TYPE, { results, unresponsive_engines: [['duckduckgo', 'CAPTCHA']] }];
  };
}

test('check-services: a SearXNG Shiori can use passes, at either image proxy path', async () => {
  for (const path of ['/image', '/image_proxy']) {
    const fake = await serve(searxng({ serves: path, links: path }));
    const { code, out } = await run('--searxng', fake.base);
    await fake.close();
    assert.equal(code, 0, out);
    assert.match(out, /pictures load \(5 of 5\)/);
    assert.match(out, /no answer from duckduckgo: CAPTCHA/);
    assert.doesNotMatch(out, /Secret title/);
    assert.ok(fake.asked.every((a) => a.method === 'GET'));
    assert.equal(fake.asked.filter((a) => a.path === '/search').length, 2, 'two web searches, no more');
  }
});

test('check-services: links to a path SearXNG no longer serves fail (its 2026-12 upgrade)', async () => {
  const fake = await serve(searxng({ serves: '/image', links: '/image_proxy' }));
  const { code, out } = await run('--searxng', fake.base);
  await fake.close();
  assert.equal(code, 1);
  assert.match(out, /FAIL the pictures load \(0 of 5\) {2}\[status 404, 404, 404, 404, 404\]/);
  assert.match(out, /ok {3}a search answers in JSON/);
});

test("check-services: pictures at the engines' own addresses, and JSON turned off, fail", async () => {
  const raw = await serve(searxng({ raw: true }));
  const a = await run('--searxng', raw.base);
  await raw.close();
  assert.equal(a.code, 1);
  assert.match(a.out, /FAIL with pictures through SearXNG's image proxy {2}\[0 of 6/);
  const off = await serve(searxng({ json: false }));
  const b = await run('--searxng', off.base);
  await off.close();
  assert.equal(b.code, 1);
  assert.match(b.out, /FAIL a search answers in JSON {2}\[status 403\]/);
});

const nogon = (url, req) => {
  if (url.pathname === '/api/config') return [200, JSON_TYPE, {}];
  if (req.headers['x-access-token'] !== 'tok-1') return [403, 'text/plain', 'Forbidden'];
  if (url.pathname === '/search') {
    const documents = [0, 1, 2, 3, 4].map((i) => ({ url: `https://page${i}.example/`, title: `Secret title ${i}` }));
    return [200, JSON_TYPE, { documents, total: 9, page_key: 'k' }];
  }
  if (url.pathname === '/api/preview') return [200, JSON_TYPE, { content: 'text' }];
  if (url.pathname === '/api/rules') return [200, JSON_TYPE, {}];
  return null;
};

test("check-services: Nogon's token goes to Nogon alone and is never printed", async () => {
  const [n, s] = [await serve(nogon), await serve(searxng())];
  const { code, out } = await run('--nogon', n.base, '--searxng', s.base, '--nogon-token-command', 'printf tok-1');
  const without = await run('--nogon', n.base);
  await Promise.all([n.close(), s.close()]);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /tok-1|Secret title|page0/);
  assert.ok(s.asked.length > 0 && s.asked.every((a) => a.token === undefined));
  assert.ok(n.asked.every((a) => a.method === 'GET' && !a.url.href.includes('tok-1')));
  assert.equal(without.code, 1);
  assert.match(without.out, /--nogon-token-command gives it a token/);
});

test('check-services: a redirect is not followed, so the token stays put', async () => {
  const other = await serve(() => [200, JSON_TYPE, {}]);
  const n = await serve(() => [302, 'text/plain', '', { location: other.base }]);
  const { code } = await run('--nogon', n.base, '--nogon-token-command', 'printf tok-1');
  await Promise.all([n.close(), other.close()]);
  assert.equal(code, 1);
  assert.equal(other.asked.length, 0);
});

test('check-services: a mistake in the arguments is exit 2', async () => {
  assert.equal((await run()).code, 2);
  assert.equal((await run('--searxng', 'ftp://searx.example')).code, 2);
  assert.equal((await run('--nogon', 'https://nogon.example', '--nogon-token-command', 'false')).code, 2);
});
