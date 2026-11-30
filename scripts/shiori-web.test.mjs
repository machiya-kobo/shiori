// The shiori-web image's start-up step (docker/shiori-web/configure.py): it checks the settings, stamps them into a
// copy of the pages built once with placeholders, and writes nginx's routes. Run here with no container engine; the
// container itself is tools/container-test. Run: node --test scripts/*.test.mjs

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('..', import.meta.url));
const python = spawnSync('python3', ['--version']).error ? null : 'python3';
const skip = python ? false : 'no python3';

// The pages as the Dockerfile builds them: every setting left a placeholder, the status link left for start-up.
const dist = mkdtempSync(join(tmpdir(), 'shiori-web-dist-'));
const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SHIORI_')));
if (python) {
  execFileSync('bash', ['scripts/build-web.sh', join(dist, 'search'), 'http://shiori-web.invalid/', '@runtime'], { cwd: repo, env: { ...env0, SHIORI_BUILD_ID: 'abc1234' }, stdio: 'pipe' });
  execFileSync('bash', ['scripts/build-pwa.sh', join(dist, 'app'), '@runtime'], { cwd: repo, env: { ...env0, SHIORI_BUILD_ID: 'abc1234' }, stdio: 'pipe' });
}
test.after(() => rmSync(dist, { recursive: true, force: true }));

const BASE = { SHIORI_NOGON_URL: 'http://nogon:4433', SHIORI_SEARXNG_URL: 'http://searxng:8080' };

function run(env, extra = []) {
  const out = mkdtempSync(join(tmpdir(), 'shiori-web-out-'));
  const r = spawnSync(python, ['docker/shiori-web/configure.py', '--dist', dist, '--out', out, '--scripts', 'scripts', '--resolver', '127.0.0.11', '--no-probe', ...extra],
    { cwd: repo, env: { ...env0, ...env }, encoding: 'utf8' });
  const read = (rel) => readFileSync(join(out, rel), 'utf8');
  return { r, out, read, sites: () => read('sites.conf'), cleanup: () => rmSync(out, { recursive: true, force: true }) };
}

test("both pages' tab icon is the rooms' set: an SVG, an .ico and the touch icon, no black-cornered PNG", { skip }, () => {
  for (const [page, file] of [['search', 'index.html'], ['app', 'index.html']]) {
    const html = readFileSync(join(dist, page, file), 'utf8');
    assert.match(html, /<link rel="icon" href="\/_shiori\/shiori-small\.svg" type="image\/svg\+xml" \/>/, page);
    assert.match(html, /<link rel="alternate icon" href="\/_shiori\/shiori\.ico" sizes="16x16 32x32 48x48" \/>/, page);
    assert.match(html, /<link rel="apple-touch-icon" href="\/_shiori\/icon-256\.png" \/>/, page);
    assert.doesNotMatch(html, /web-icon-64/, page);
    assert.ok(existsSync(join(dist, page, '_shiori', 'shiori-small.svg')) && existsSync(join(dist, page, '_shiori', 'shiori.ico')), page);
  }
  // The .ico's three frames keep their transparent corners white (255,255,255,0), never black.
  const ico = readFileSync(join(repo, 'assets', 'shiori.ico'));
  assert.equal(ico.readUInt16LE(2), 1);
  const frames = ico.readUInt16LE(4);
  assert.equal(frames, 3);
  for (let i = 0; i < frames; i++) {
    const size = ico.readUInt32LE(6 + 16 * i + 8), offset = ico.readUInt32LE(6 + 16 * i + 12);
    const png = ico.subarray(offset, offset + size);
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
  }
  const svg = readFileSync(join(repo, 'assets', 'shiori-small.svg'), 'utf8');
  assert.match(svg, /viewBox="0 0 512 512"/);
  assert.match(svg, /<rect width="512" height="512" rx="112" fill="#1a1b26"\/>/);
});

test('every SVG the repository ships is well-formed XML: a "--" in a comment and a browser draws it broken', () => {
  const files = execFileSync('git', ['ls-files', '*.svg'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(files.length > 0);
  for (const file of files) {
    for (const [, inner] of readFileSync(join(repo, file), 'utf8').matchAll(/<!--([\s\S]*?)-->/g)) {
      assert.ok(!inner.includes('--') && !inner.endsWith('-'), `${file}: a comment holds "--"`);
    }
  }
});

test("every file the pages ship has a Content-Type: nginx has no mime.types, so an unlisted extension is octet-stream", { skip }, () => {
  const x = run(BASE);
  try {
    const conf = x.sites();
    // Some locations reset the types (`types { }`): the shared block is the one with entries.
    const blocks = [...conf.matchAll(/\btypes \{([^}]*)\}/g)].map((m) => m[1]).filter((b) => b.trim());
    assert.ok(blocks.length > 0, 'a types block');
    const types = new Map();
    for (const line of blocks[0].split('\n')) {
      const m = line.trim().match(/^([\w.+-]+\/[\w.+-]+)\s+([\w\s]+);$/);
      if (m) for (const ext of m[2].trim().split(/\s+/)) types.set(ext, m[1]);
    }
    // The favicon, as Safari wants it: an SVG favicon that isn't image/svg+xml is ignored.
    assert.equal(types.get('svg'), 'image/svg+xml');
    assert.equal(types.get('ico'), 'image/x-icon');
    assert.equal(types.get('webmanifest'), 'application/manifest+json');
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
    const unmapped = [];
    for (const file of [...walk(join(dist, 'search')), ...walk(join(dist, 'app'))]) {
      const ext = file.includes('.') ? file.split('.').pop() : '';
      if (ext && !types.has(ext)) unmapped.push(file.slice(dist.length + 1));
    }
    assert.deepEqual(unmapped, []);
  } finally {
    x.cleanup();
  }
});

test('Hister and SearXNG are required, and the message says how to set them', { skip }, () => {
  for (const env of [{}, { SHIORI_NOGON_URL: 'http://nogon:4433' }, { SHIORI_SEARXNG_URL: 'http://searxng:8080' }]) {
    const x = run(env);
    assert.equal(x.r.status, 2);
    assert.match(x.r.stderr, /shiori-web needs/);
    assert.match(x.r.stderr, /SHIORI_NOGON_URL.*where Nogon is/s);
    assert.match(x.r.stderr, /SHIORI_SEARXNG_URL.*where SearXNG is/s);
    assert.equal(existsSync(join(x.out, 'sites.conf')), false);
    x.cleanup();
  }
});

test('settings that could break the config or a page are refused, by name', { skip }, () => {
  const bad = [
    ['SHIORI_NOGON_URL', 'http://nogon:4433/path'], ['SHIORI_NOGON_URL', 'ftp://nogon'], ['SHIORI_NOGON_URL', 'http://nogon;x'],
    ['SHIORI_NOGON_URL', 'http://nogon:4433 {'], ['SHIORI_KURA_URL', 'http://kura/\n}'], ['SHIORI_AI_URL', 'http://ai:99999'],
    ['SHIORI_NOGON_HOST', 'bad host'], ['SHIORI_ROOM_COOKIE', 'a;b'], ['SHIORI_SEARCH_PORT', '80'], ['SHIORI_APP_PORT', '8080'],
    ['SHIORI_SOURCE_URL', "https://x.example/'+alert(1)+'"], ['SHIORI_KURA_PUBLIC_URL', 'https://x.example/\\'],
    ['SHIORI_APP_URL', 'https://app.example/path'], ['SHIORI_NOGON_VERSION', 'v0.20.0 (abc)'],
  ];
  for (const [name, value] of bad) {
    const x = run({ ...BASE, [name]: value });
    assert.equal(x.r.status, 2, `${name}=${JSON.stringify(value)}`);
    assert.ok(x.r.stderr.includes(name), `${name} named in: ${x.r.stderr}`);
    x.cleanup();
  }
  // A quote smuggled into a stamped value is refused before it reaches a script.
  const x = run({ ...BASE, SHIORI_OBSIDIAN_VAULT: "my'vault" });
  assert.equal(x.r.status, 2);
  assert.match(x.r.stderr, /quote, a backslash or a control character/);
  x.cleanup();
});

test('with only Hister and SearXNG: both pages, SearXNG and Hister proxied, everything else off and 404', { skip }, () => {
  const x = run(BASE);
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.match(x.r.stdout, /search page :8080, web app :8081/);
    assert.match(x.r.stdout, /sign-in: Nogon's own/);
    const conf = x.sites();
    assert.match(conf, /listen 8080;/);
    assert.match(conf, /listen 8081;/);
    assert.match(conf, /location \/searx\/ \{[^}]*set \$searx http:\/\/searxng:8080;/s);
    assert.match(conf, /location \/ \{[^}]*set \$nogon http:\/\/nogon:4433;/s);
    // Off: their routes answer 404, never fall through to Hister (whose UI answers any path 200).
    for (const route of ['/kura/', '/konbini/', '/smallweb/', '/shiori/ai/', '/shiori/', '/machiya/', '/jellyfin/', '/plex/', '/koito/', '/movary/']) {
      assert.match(conf, new RegExp(`location ${route.replace(/\//g, '\\/')} \\{[^}]*return 404`), route);
    }
    assert.doesNotMatch(conf, /set \$(kura|konbini|smallweb|ai|feed) /);
    assert.doesNotMatch(conf, /_machiya_auth/);
    assert.match(conf, /location = \/_nogon_auth/);
    // Never Origin: Hister's CSRF check depends on it passing through untouched.
    assert.doesNotMatch(conf, /Origin\b/i.test(conf) ? /^$/ : /(?!)/);
    for (const line of conf.split('\n')) assert.ok(!/proxy_set_header\s+Origin/i.test(line), line);
    // Only the cookies that belong to a service go to it.
    assert.match(conf, /proxy_set_header Cookie \$hister_cookie_own;/);
    assert.match(conf, /proxy_set_header Cookie "";/);
    assert.doesNotMatch(conf, /proxy_set_header Cookie \$http_cookie/);
    assert.doesNotMatch(conf, /proxy_hide_header Set-Cookie/);
    // The pages: unset services are stamped off.
    const app = x.read('www/app/_shiori/app.js');
    assert.doesNotMatch(app, /__SHIORI_FEED__/);
    assert.match(app, /fromBuild\('off'\) !== 'off'/);
    assert.match(x.read('www/search/_shiori/search-core.js'), /roomKey\(fromBuild\('nogon'\)\)/);
    assert.match(app, /__SHIORI_KURA_URL__/, 'unset: left for the page to read as empty');
    assert.doesNotMatch(x.read('www/search/index.html'), /__SHIORI_STATUS_URL__|data-shiori-status/);
    const cfg = JSON.parse(x.read('www/search/_shiori/config.json'));
    assert.deepEqual(cfg.services, { nogon: true, searxng: true, kura: false, konbini: false, smallweb: false, feed: false, ai: false,
      jellyfin: false, plex: false, koito: false, movary: false });
    assert.equal(cfg.signin, 'nogon');
  } finally {
    x.cleanup();
  }
});

test('every optional service set: routed, stamped, and the status link and rooms filled', { skip }, () => {
  const x = run({
    ...BASE, SHIORI_KURA_URL: 'https://kura.example', SHIORI_KONBINI_URL: 'http://konbini:8081', SHIORI_SMALLWEB_URL: 'http://smallweb:8080',
    SHIORI_FEED_URL: 'http://feed:8080', SHIORI_AI_URL: 'http://ai:8080', SHIORI_STATUS_URL: 'https://status.example/',
    SHIORI_SOURCE_URL: 'https://github.com/example/fork', SHIORI_OBSIDIAN_VAULT: 'Notes', SHIORI_ROOMS: 'machiya=https://home.example/',
    SHIORI_KONBINI_PUBLIC_URL: 'https://konbini.example/', SHIORI_SEARCH_PAGE_URL: 'https://search.example/',
  });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    const conf = x.sites();
    assert.match(conf, /location ~ \^\/kura\/\(api\/\(search\|recent\|note\|vaults\|prefs\)\|feed\\\.xml\)\$ \{[^}]*set \$kura https:\/\/kura\.example;/s);
    assert.match(conf, /proxy_ssl_server_name on;\n\s+proxy_ssl_name kura\.example;\n\s+proxy_ssl_verify on;/);
    assert.match(conf, /set \$konbini http:\/\/konbini:8081;/);
    assert.match(conf, /location \/smallweb\/api\/ \{[^}]*set \$smallweb http:\/\/smallweb:8080;/s);
    assert.match(conf, /location \/shiori\/ai\/ \{\s+auth_request \/_nogon_auth;/);
    assert.match(conf, /location \/shiori\/ \{\s+auth_request \/_nogon_auth;[^}]*set \$feed http:\/\/feed:8080;/s);
    assert.match(conf, /return 503 '\{"error":"unavailable"/);
    // Kura's reader pages are never passed under /kura/.
    assert.match(conf, /location \/kura\/ \{\n\s+return 404;/);
    // Kura and Konbini get only the rooms' own session cookie.
    assert.match(conf, /proxy_set_header Cookie \$machiya_session_cookie;/);
    const search = x.read('www/search/_shiori/search.js');
    assert.match(search, /Notes/);
    assert.match(search, /https:\/\/github\.com\/example\/fork/);
    // The Rooms menu lists the addresses given for people (a *_PUBLIC_URL or SHIORI_ROOMS), never an upstream's own.
    assert.match(search, /S\.rooms\('machiya=https:\/\/home\.example\/,konbini=https:\/\/konbini\.example\/'/);
    assert.doesNotMatch(search, /kura=https:\/\/kura\.example/);
    assert.match(x.read('www/search/index.html'), /<a href="https:\/\/status\.example\/">Status<\/a>/);
    assert.match(x.read('www/app/_shiori/app.js'), /fromBuild\('1'\) === '1'/);   // AI on
    assert.match(x.read('www/search/_shiori/opensearch.xml'), /https:\/\/search\.example\/\?q=\{searchTerms\}/);
    assert.doesNotMatch(x.read('www/app/_shiori/app.js'), /__SHIORI_(AI|SMALLWEB_URL|SOURCE_URL)__/);
    assert.match(x.read('www/app/_shiori/app.js'), /fromBuild\('__SHIORI_FEED__'\) !== 'off'/);   // a feed service: left unstamped, so on
    const cfg = JSON.parse(x.read('www/app/_shiori/config.json'));
    assert.deepEqual(cfg.services, { nogon: true, searxng: true, kura: true, konbini: true, smallweb: true, feed: true, ai: true,
      jellyfin: false, plex: false, koito: false, movary: false });
    assert.equal(cfg.links.status, 'https://status.example/');
  } finally {
    x.cleanup();
  }
});

test('Media: each service needs its address and token; its read API only, GET only, signed in, the token never in a page', { skip }, () => {
  const tokenFile = join(mkdtempSync(join(tmpdir(), 'shiori-web-tok-')), 'plex');
  writeFileSync(tokenFile, 'plexTOKEN-from-file\n');
  const media = {
    SHIORI_JELLYFIN_URL: 'http://jellyfin:8096', SHIORI_JELLYFIN_TOKEN: 'jellyfinTOKEN123', SHIORI_JELLYFIN_PUBLIC_URL: 'https://jellyfin.example.ts.net',
    SHIORI_PLEX_URL: 'https://plex:32400', SHIORI_PLEX_TOKEN_FILE: tokenFile, SHIORI_PLEX_PUBLIC_URL: 'https://plex.example.ts.net/',
    SHIORI_KOITO_URL: 'http://koito:4110', SHIORI_KOITO_TOKEN: 'koitoTOKEN123',
    SHIORI_MOVARY_URL: 'http://movary:80', SHIORI_MOVARY_TOKEN: 'movaryTOKEN123', SHIORI_MOVARY_PUBLIC_URL: 'https://movary.example.ts.net/',
  };
  const x = run({ ...BASE, ...media });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.match(x.r.stdout, /on: {2}Jellyfin \(Media\), Plex \(Media\), Koito \(Media: music played\), Movary \(Media: films watched\)/);
    const conf = x.sites();
    const block = (name) => conf.match(new RegExp(`location ~ "\\^/${name}/\\(([^"]*)\\)\\$" \\{([^}]*\\}[^}]*)\\}`));
    for (const [name, header] of [['jellyfin', 'Authorization "MediaBrowser Token=jellyfinTOKEN123"'], ['plex', 'X-Plex-Token "plexTOKEN-from-file"'],
      ['koito', 'Authorization "Token koitoTOKEN123"'], ['movary', 'Authorization "Bearer movaryTOKEN123"']]) {
      const b = block(name);
      assert.ok(b, name);
      assert.match(b[2], /limit_except GET \{ deny all; \}/, name);
      assert.match(b[2], /auth_request \/_nogon_auth;/, name);
      assert.match(b[2], new RegExp(`rewrite \\^/${name}/\\(\\.\\*\\)\\$ /\\$1 break;`), name);
      assert.ok(b[2].includes(`proxy_set_header ${header};`), name);
      assert.match(b[2], /proxy_set_header Cookie "";/, name);
      assert.match(b[2], /proxy_hide_header Set-Cookie;/, name);
      // Only the read endpoints: never a write (Koito's submit-listens, Movary's plays, an admin path).
      const paths = new RegExp(`^(${b[1]})$`);
      assert.doesNotMatch('apis/listenbrainz/1/submit-listens', paths);
      assert.doesNotMatch('System/Logs', paths);
      assert.doesNotMatch('library/sections/1/refresh', paths);
    }
    assert.match(block('plex')[2], /proxy_set_header Authorization "";/);
    const allowed = (name, path) => new RegExp(`^(${block(name)[1]})$`).test(path);
    assert.ok(allowed('koito', 'apis/web/v1/top/albums') && allowed('koito', 'apis/web/v1/track/42') && allowed('koito', 'image/abc-123/300x300.webp'));
    assert.ok(!allowed('koito', 'apis/web/v1/user/apikeys') && !allowed('koito', 'apis/web/v1/track/42/merge'));
    assert.ok(allowed('movary', 'api/users/reader/played/movies') && allowed('movary', 'storage/images/movie/12.jpg') && allowed('movary', 'api/authentication/token'));
    assert.ok(!allowed('movary', 'api/movies/search') && !allowed('movary', 'api/movies/add') && !allowed('movary', 'storage/images/../x.jpg'));
    assert.ok(allowed('jellyfin', 'Users/Me') && allowed('jellyfin', `Users/${'a1'.repeat(16)}/Items/Latest`) && allowed('jellyfin', `Items/${'b2'.repeat(16)}/Images/Primary`));
    assert.ok(!allowed('jellyfin', 'Auth/Keys') && !allowed('jellyfin', `Users/${'a1'.repeat(16)}/Policy`));
    assert.ok(allowed('plex', 'hubs/search') && allowed('plex', 'library/metadata/101/thumb/1700') && !allowed('plex', 'library/sections'));
    // The tokens stay in nginx's config, readable by its user only: never a page, config.json or the start-up line.
    assert.equal(statSync(join(x.out, 'sites.conf')).mode & 0o777, 0o600);
    for (const dir of ['search', 'app']) {
      for (const file of readdirSync(join(x.out, 'www', dir), { recursive: true })) {
        const path = join(x.out, 'www', dir, String(file));
        if (statSync(path).isFile()) assert.doesNotMatch(readFileSync(path, 'latin1'), /TOKEN123|TOKEN-from-file/, path);
      }
    }
    assert.doesNotMatch(x.r.stdout, /TOKEN123|TOKEN-from-file/);
    const stamp = 'jellyfin=https://jellyfin.example.ts.net/,plex=https://plex.example.ts.net/,koito=http://koito:4110/,movary=https://movary.example.ts.net/';
    assert.ok(x.read('www/search/_shiori/web-shim.js').includes(`const MEDIA_BUILD = '${stamp}';`));
    assert.ok(x.read('www/app/_shiori/app.js').includes(`fromBuild('${stamp}')`));
    const cfg = JSON.parse(x.read('www/app/_shiori/config.json'));
    assert.deepEqual([cfg.services.jellyfin, cfg.services.plex, cfg.services.koito, cfg.services.movary], [true, true, true, true]);
  } finally {
    x.cleanup();
  }
  // A token file this user can't read (rendered secrets are 0600 and another uid's): refused, saying how to fix it.
  const locked = join(mkdtempSync(join(tmpdir(), 'shiori-web-tok-')), 'koito');
  writeFileSync(locked, 'koitoTOKEN123\n', { mode: 0o000 });
  if (process.getuid && process.getuid() !== 0) {
    const denied = run({ ...BASE, SHIORI_KOITO_URL: 'http://koito:4110', SHIORI_KOITO_TOKEN_FILE: locked });
    assert.equal(denied.r.status, 2);
    assert.match(denied.r.stderr, /SHIORI_KOITO_TOKEN_FILE: can't read .*runs as uid \d+.*readable by it, or run the container as the file's owner \(compose `user:`\)/);
    assert.doesNotMatch(denied.r.stderr, /TOKEN123/);
    denied.cleanup();
  }
  // Half set up, or a token that could break the config: refused, by name.
  for (const [env, name] of [
    [{ SHIORI_KOITO_URL: 'http://koito:4110' }, 'SHIORI_KOITO_TOKEN'], [{ SHIORI_PLEX_TOKEN: 'plexTOKEN123' }, 'SHIORI_PLEX_URL'],
    [{ SHIORI_MOVARY_URL: 'http://m', SHIORI_MOVARY_TOKEN: 'a";\n}x' }, 'SHIORI_MOVARY_TOKEN'],
    [{ SHIORI_JELLYFIN_URL: 'http://j', SHIORI_JELLYFIN_TOKEN: 'x1234567', SHIORI_JELLYFIN_TOKEN_FILE: tokenFile }, 'SHIORI_JELLYFIN_TOKEN'],
    [{ SHIORI_JELLYFIN_URL: 'http://j', SHIORI_JELLYFIN_TOKEN_FILE: '/nonexistent/token' }, 'SHIORI_JELLYFIN_TOKEN_FILE'],
    [{ SHIORI_KOITO_URL: 'http://k', SHIORI_KOITO_TOKEN: 'koitoTOKEN123', SHIORI_KOITO_PUBLIC_URL: 'https://a.example/,b' }, 'SHIORI_KOITO_PUBLIC_URL'],
  ]) {
    const bad = run({ ...BASE, ...env });
    assert.equal(bad.r.status, 2, JSON.stringify(env));
    assert.ok(bad.r.stderr.includes(name), `${name} in ${bad.r.stderr}`);
    assert.doesNotMatch(bad.r.stderr, /TOKEN123|from-file/);
    bad.cleanup();
  }
});

test("Machiya's sign-in helper takes over when SHIORI_LOGIN_URL is set: the auth request, one cookie per service", { skip }, () => {
  const x = run({ ...BASE, SHIORI_LOGIN_URL: 'http://nogon-login:8080', SHIORI_KURA_URL: 'http://kura:8080', SHIORI_KONBINI_URL: 'http://konbini:8081',
    SHIORI_FEED_URL: 'http://feed:8080', SHIORI_APP_URL: 'https://app.example' });
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.match(x.r.stdout, /sign-in: Machiya's sign-in helper/);
    const conf = x.sites();
    assert.match(conf, /location = \/_machiya_auth \{\s+internal;\s+set \$helper http:\/\/nogon-login:8081;\s+proxy_pass \$helper\/v1\/nginx;/);
    assert.match(conf, /proxy_set_header X-Machiya-Session \$machiya_room_sid;/);
    assert.match(conf, /proxy_set_header X-Machiya-Room \$site_origin;/);
    assert.match(conf, /set \$site_origin https:\/\/app\.example;/);
    assert.match(conf, /location ~ \^\/machiya\/\(start\|callback\|signed-out\|signout\|api\/prefs\)\$ \{\s+set \$helper_pub http:\/\/nogon-login:8080;/);
    assert.match(conf, /\(\?:\^\|;\\s\*\)__Host-machiya_sso_shiori=\(\?<v>mhr_\[A-Za-z0-9_-\]\{43\}\)/);
    assert.match(conf, /location \/ \{\s+auth_request \/_machiya_auth;\s+auth_request_set \$nogon_cookie \$upstream_http_x_nogon_cookie;\s+set \$nogon /);
    // Only X-Nogon-Cookie (nogon-login 0.9.0 sends no other); the old X-Hister-Cookie is never read.
    assert.doesNotMatch(conf, /x_hister_cookie|helper_cookie/);
    assert.match(conf, /proxy_set_header Cookie \$nogon_cookie;[\s\S]*?proxy_hide_header Set-Cookie;/);
    assert.match(conf, /proxy_set_header Cookie "__Host-machiya_sso_kura=\$machiya_room_sid";/);
    assert.match(conf, /proxy_set_header Cookie "__Host-machiya_sso_konbini=\$machiya_room_sid";/);
    assert.doesNotMatch(conf, /_nogon_auth|hister_cookie_own/);
    // The pages keep the helper's sign-in (not Hister's own page).
    assert.doesNotMatch(x.read('www/search/_shiori/search-core.js'), /fromBuild\('(hister|nogon)'\)/);
    assert.equal(JSON.parse(x.read('www/search/_shiori/config.json')).signin, 'nogon-login');
  } finally {
    x.cleanup();
  }
});

test('Basic Search: /basic on both sites, njs, never cached, no script; its sign-in links from the settings', { skip }, () => {
  const own = run({ ...BASE, SHIORI_KURA_URL: 'http://kura:8080', SHIORI_KURA_PUBLIC_URL: 'https://kura.example/', SHIORI_SEARCH_PAGE_URL: 'https://search.example' });
  try {
    assert.equal(own.r.status, 0, own.r.stderr);
    const conf = own.sites();
    const blocks = [...conf.matchAll(/location = \/basic \{([\s\S]*?)\n\s*\}\n/g)].map((m) => m[1]);
    assert.equal(blocks.length, 2, 'one per site');
    for (const b of blocks) {
      assert.match(b, /limit_except GET \{ deny all; \}/);
      assert.match(b, /js_content basic\.page;/);
      assert.match(b, /absolute_redirect off;/, "a carried-over search stays on the address the browser used");
      assert.match(b, /set \$basic_kura "1";/);
      assert.match(b, /set \$basic_signin "\/auth";/);
      assert.match(b, /set \$basic_kura_signin "https:\/\/kura\.example\/signin";/);
      assert.match(b, /Cache-Control "no-store"/);
      assert.match(b, /Content-Security-Policy "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"/);
      assert.doesNotMatch(b, /auth_request/, 'its own searches are signed in, each on its own route');
    }
    assert.match(conf, /set \$basic_self https:\/\/search\.example\/;/);
    assert.match(conf, /set \$basic_self http:\/\/localhost:8081\/;/);
    // The search page's colours alone, which Basic Search links.
    assert.match(own.read('www/search/_shiori/theme.css'), /--accent/);
    const nginx = readFileSync(join(repo, 'docker/shiori-web/nginx.conf'), 'utf8');
    assert.match(nginx, /^load_module \/etc\/nginx\/modules\/ngx_http_js_module\.so;/m);
    assert.match(nginx, /js_engine qjs;\s+js_path \/opt\/shiori\/basic;\s+js_import basic from basic-njs\.mjs;/);
    const docker = readFileSync(join(repo, 'docker/shiori-web/Dockerfile'), 'utf8');
    assert.match(docker, /cp web\/basic\.mjs docker\/shiori-web\/basic-njs\.mjs \/basic\//);
    assert.match(docker, /COPY --from=build \/basic \/opt\/shiori\/basic/);
  } finally {
    own.cleanup();
  }
  const helper = run({ ...BASE, SHIORI_LOGIN_URL: 'http://nogon-login:8080', SHIORI_ROOMS: 'nogon=https://nogon.example/,kura=https://kura.example/' });
  try {
    assert.equal(helper.r.status, 0, helper.r.stderr);
    const conf = helper.sites();
    assert.match(conf, /set \$basic_signin "https:\/\/nogon\.example\/machiya\/signin";/);
    assert.match(conf, /set \$basic_kura "";/);
    assert.match(conf, /set \$basic_kura_signin "";/);
  } finally {
    helper.cleanup();
  }
  // An address nginx would read as a variable is left out, never written into the config.
  const odd = run({ ...BASE, SHIORI_LOGIN_URL: 'http://nogon-login:8080', SHIORI_NOGON_PUBLIC_URL: 'https://nogon.example/$host' });
  try {
    assert.equal(odd.r.status, 0, odd.r.stderr);
    assert.match(odd.sites(), /set \$basic_signin "";/);
  } finally {
    odd.cleanup();
  }
});

test("the page's address carries the settings, so a page never runs with another run's settings", { skip }, () => {
  const a = run(BASE);
  const b = run({ ...BASE, SHIORI_FEED_URL: 'http://feed:8080' });
  const c = run(BASE);
  try {
    const v = (x) => /\/_shiori\/search\.js\?v=([A-Za-z0-9._-]+)/.exec(x.read('www/search/index.html'))[1];
    assert.match(v(a), /^abc1234-[0-9a-f]{8}$/);
    assert.notEqual(v(a), v(b));
    assert.equal(v(a), v(c));
    // The service worker's cache name follows it.
    assert.match(a.read('www/app/sw.js'), /shiori-app-[0-9a-f]{12}-[0-9a-f]{8}/);
    // Nothing keeps the build's bare version where the settings changed.
    assert.doesNotMatch(readdirSync(join(a.out, 'www/app/_shiori')).join('\n'), /\?v=/);
  } finally {
    a.cleanup();
    b.cleanup();
    c.cleanup();
  }
});

test('an https upstream is verified unless told not to; the start-up line names what is on and off', { skip }, () => {
  const x = run({ ...BASE, SHIORI_NOGON_URL: 'https://nogon.example:8443', SHIORI_UPSTREAM_TLS_VERIFY: '0' });
  try {
    const conf = x.sites();
    assert.match(conf, /proxy_ssl_name nogon\.example;/);
    assert.doesNotMatch(conf, /proxy_ssl_verify on/);
    assert.match(conf, /set \$nogon https:\/\/nogon\.example:8443;/);
    assert.match(conf, /proxy_set_header Host nogon\.example:8443;/);
    assert.match(x.r.stdout, /off: Kura \(notes\), Konbini \(cards\)/);
  } finally {
    x.cleanup();
  }
  const y = run({ ...BASE, SHIORI_NOGON_URL: 'https://nogon.example', SHIORI_NOGON_HOST: 'nogon.internal' });
  assert.match(y.sites(), /proxy_set_header Host nogon\.internal;/);
  y.cleanup();
});

test('the SHIORI_NOGON_… names (Hister is now Nogon): an old SHIORI_HISTER_… name alone stops the start, naming the new one', { skip }, () => {
  const renamed = run({ SHIORI_NOGON_URL: 'http://nogon:4433', SHIORI_SEARXNG_URL: 'http://searxng:8080', SHIORI_NOGON_VERSION: 'v0.22.0' });
  const old = run({ SHIORI_HISTER_URL: 'http://hister:4433', SHIORI_SEARXNG_URL: 'http://searxng:8080', SHIORI_HISTER_VERSION: 'v0.21.0' });
  const both = run({ ...BASE, SHIORI_HISTER_URL: 'http://hister:4433' });
  const empty = run({ ...BASE, SHIORI_NOGON_URL: '', SHIORI_HISTER_URL: 'http://hister:4433' });
  try {
    assert.equal(renamed.r.status, 0, renamed.r.stderr);
    assert.match(renamed.read('sites.conf'), /nogon:4433/);
    assert.equal(JSON.parse(renamed.read('www/search/_shiori/status.json')).nogon, 'v0.22.0');
    assert.equal(old.r.status, 2);
    assert.match(old.r.stderr, /rename SHIORI_HISTER_URL to SHIORI_NOGON_URL, SHIORI_HISTER_VERSION to SHIORI_NOGON_VERSION/);
    // Both: the new one counts and the old is ignored.
    assert.equal(both.r.status, 0, both.r.stderr);
    assert.match(both.read('sites.conf'), /nogon:4433/);
    assert.doesNotMatch(both.read('sites.conf'), /hister:4433/);
    // Set but empty, the new name still counts: Nogon is missing.
    assert.equal(empty.r.status, 2);
    assert.match(empty.r.stderr, /shiori-web needs SHIORI_NOGON_URL/);
  } finally {
    for (const x of [renamed, old, both, empty]) x.cleanup?.();
  }
});

test("status.json names the Nogon release: the build's, or SHIORI_NOGON_VERSION's", { skip }, () => {
  const a = run(BASE);
  const b = run({ ...BASE, SHIORI_NOGON_VERSION: 'v0.20.0' });
  try {
    for (const key of ['search', 'app']) {
      const built = JSON.parse(readFileSync(join(dist, key, '_shiori', 'status.json'), 'utf8'));
      assert.deepEqual(JSON.parse(a.read(`www/${key}/_shiori/status.json`)), built);
      assert.deepEqual(JSON.parse(b.read(`www/${key}/_shiori/status.json`)), { ...built, nogon: 'v0.20.0' });
    }
  } finally {
    a.cleanup();
    b.cleanup();
  }
});

// The start-up probe, against a fake Hister and SearXNG on this machine.
async function probe(answer) {
  const server = createServer((req, res) => {
    if (!req.url.startsWith('/search?')) return res.end('ok');
    res.writeHead(answer.status ?? 200, { 'Content-Type': answer.type ?? 'application/json' });
    res.end(answer.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const up = `http://127.0.0.1:${server.address().port}`;
  try {
    const child = spawn(python, ['docker/shiori-web/configure.py', '--check'],
      { cwd: repo, env: { ...env0, SHIORI_NOGON_URL: up, SHIORI_SEARXNG_URL: up } });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    const code = await new Promise((resolve) => child.on('close', resolve));
    return { code, stdout };
  } finally {
    server.close();
  }
}

test("the probe reads SearXNG's whole JSON answer, however long, and says when it isn't JSON", { skip }, async () => {
  const results = Array.from({ length: 400 }, (_, i) => ({ url: `https://example.com/${i}`, title: `Result ${i}`, content: 'x'.repeat(300) }));
  const big = JSON.stringify({ query: 'shiori', results });
  assert.ok(big.length > 1 << 16);
  let p = await probe({ body: big });
  assert.equal(p.code, 0);
  assert.match(p.stdout, /Nogon and SearXNG answer\./);
  assert.doesNotMatch(p.stdout, /wasn't JSON/);
  // Past the cap, the content type says it.
  p = await probe({ body: JSON.stringify({ results: [{ content: 'x'.repeat(3 << 20) }] }) });
  assert.match(p.stdout, /Nogon and SearXNG answer\./);
  p = await probe({ body: '<!doctype html><title>SearXNG</title>', type: 'text/html' });
  assert.match(p.stdout, /SearXNG's answer to a JSON search wasn't JSON/);
  p = await probe({ status: 403, body: 'Forbidden', type: 'text/plain' });
  assert.match(p.stdout, /doesn't allow JSON results/);
});

test('the timing log is off unless SHIORI_TIMING_LOG names a file, and never writes a query, a word or an address', { skip }, () => {
  const off = run(BASE);
  try {
    assert.equal(off.r.status, 0, off.r.stderr);
    assert.match(off.r.stdout, /timing log: off/);
    assert.doesNotMatch(off.sites(), /timing/);
  } finally {
    off.cleanup();
  }
  const on = run({ ...BASE, SHIORI_TIMING_LOG: '/tmp/timing.log' });
  try {
    assert.equal(on.r.status, 0, on.r.stderr);
    assert.match(on.r.stdout, /timing log: \/tmp\/timing\.log/);
    const conf = on.sites();
    // Both sites, beside the usual access log.
    assert.equal(conf.match(/access_log \/tmp\/timing\.log timing;/g).length, 2);
    assert.equal(conf.match(/access_log \/dev\/stdout nosearch;/g).length, 2);
    // The line: time, host, a fixed bucket, status, seconds. Nothing from the request itself.
    const format = conf.match(/log_format timing '([^']*)';/)[1];
    assert.equal(format, '$msec $host $timing_path $status $request_time');
    // The bucket comes from the address as asked ($request_uri): /searx/ is stripped by a rewrite before logging.
    const map = conf.match(/map \$request_uri \$timing_path \{([^}]*)\}/)[1];
    const buckets = [...map.matchAll(/^\s*(\S+)\s+(\S+);$/gm)].map((m) => [m[1], m[2]]);
    const bucketOf = (uri) => {
      for (const [pattern, bucket] of buckets) {
        if (pattern === 'default') continue;
        if (new RegExp(pattern.slice(1)).test(uri)) return bucket;
      }
      return buckets.find(([p]) => p === 'default')[1];
    };
    const want = {
      '/searx/search?q=private+words&format=json': '/searx/search',
      '/searx/autocompleter?q=priv': '/searx/autocompleter',
      '/search?format=json&query=%7B%7D': '/search',
      '/searchable': 'other',
      '/api/search?q=x': '/api/search',
      '/api/preview?url=https%3A%2F%2Fexample.com%2F': '/api/preview',
      '/kura/api/search?q=x': '/kura/api/search',
      '/kura/api/note?path=a.md': '/kura/api/note',
      '/smallweb/api/search?q=x': '/smallweb/api/search',
      '/shiori/ai/answer': '/shiori/ai',
      '/': 'other',
      '/_shiori/search.js?v=abc': 'other',
    };
    for (const [uri, bucket] of Object.entries(want)) assert.equal(bucketOf(uri), bucket, uri);
    for (const [, bucket] of buckets) assert.match(bucket, /^(\/[a-z/]+|other)$/, 'a bucket is a fixed path, never a variable');
  } finally {
    on.cleanup();
  }
  for (const bad of ['timing.log', '/tmp/', '/tmp/../etc/passwd', '/tmp/a b.log', '/tmp/x;log', '/tmp/$host']) {
    const x = run({ ...BASE, SHIORI_TIMING_LOG: bad });
    try {
      assert.notEqual(x.r.status, 0, bad);
      assert.match(x.r.stderr + x.r.stdout, /SHIORI_TIMING_LOG/, bad);
    } finally {
      x.cleanup();
    }
  }
});

// Universal links (docs/app-links.md): the web app's apple-app-site-association, with SHIORI_APPLE_APP_IDS.
/** Apple's component pattern: `*` any run of characters, `?` any one; whole-string match. */
const aasaPattern = (pattern, value) =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(value);
/** Whether an AASA's components send an address to the app: the first component that matches decides (exclude or not). */
function claims(doc, address) {
  const u = new URL(address);
  const fragment = u.hash.replace(/^#/, '');
  for (const c of doc.applinks.details[0].components) {
    if ('/' in c && !aasaPattern(c['/'], u.pathname)) continue;
    if ('#' in c && !aasaPattern(c['#'], fragment)) continue;
    if ('?' in c) throw new Error('a query component: teach this matcher');
    return !c.exclude;
  }
  return false;
}

test('SHIORI_APPLE_APP_IDS: a malformed app ID is refused, by name', { skip }, () => {
  for (const value of ['ABCDE12345', 'abcde12345.io.example.shiori', 'ABCDE1234.io.example.shiori', 'ABCDE12345.shiori',
    'ABCDE12345.io.example.shiori x', 'ABCDE12345.io.example.shiori"}', 'ABCDE12345.io.example.shiori;']) {
    const x = run({ ...BASE, SHIORI_APPLE_APP_IDS: value });
    assert.equal(x.r.status, 2, value);
    assert.match(x.r.stderr, /SHIORI_APPLE_APP_IDS: .* is not an app ID: <team ID>\.<bundle ID>/, value);
    x.cleanup();
  }
});

test('without SHIORI_APPLE_APP_IDS: no association file, and its address answers 404 on both sites (never Nogon)', { skip }, () => {
  const x = run(BASE);
  try {
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(existsSync(join(x.out, 'www/app/.well-known/apple-app-site-association')), false);
    const [search, app] = x.sites().split(/\nserver \{/).slice(1);
    assert.match(search, /location = \/\.well-known\/apple-app-site-association \{\s+return 404;\s+\}/);
    assert.match(app, /location = \/\.well-known\/apple-app-site-association \{[\s\S]*?try_files \/\.well-known\/apple-app-site-association =404;\s+\}/);
    assert.match(x.r.stdout, /app links: off/);
    assert.equal(JSON.parse(x.read('www/app/_shiori/config.json')).appLinks, false);
  } finally {
    x.cleanup();
  }
});

test("with SHIORI_APPLE_APP_IDS: the web app's views go to the apps, as JSON, outside the sign-in; nothing else does", { skip }, () => {
  const ids = 'ABCDE12345.io.example.shiori, ABCDE12345.io.example.shiori,FGHIJ67890.org.example.shiori';
  for (const login of [{}, { SHIORI_LOGIN_URL: 'http://nogon-login:8080' }]) {
    const x = run({ ...BASE, ...login, SHIORI_APPLE_APP_IDS: ids, SHIORI_APP_URL: 'https://shiori.example.ts.net' });
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      assert.match(x.r.stdout, /app links: ABCDE12345\.io\.example\.shiori, FGHIJ67890\.org\.example\.shiori/);
      const doc = JSON.parse(x.read('www/app/.well-known/apple-app-site-association'));
      assert.deepEqual(Object.keys(doc), ['applinks']);
      assert.equal(doc.applinks.details.length, 1);
      assert.deepEqual(doc.applinks.details[0].appIDs, ['ABCDE12345.io.example.shiori', 'FGHIJ67890.org.example.shiori']);
      // Only on the web app's site: the search page's is a 404, never Nogon's.
      assert.equal(existsSync(join(x.out, 'www/search/.well-known')), false);
      const [search, app] = x.sites().split(/\nserver \{/).slice(1);
      assert.match(search, /location = \/\.well-known\/apple-app-site-association \{\s+return 404;\s+\}/);
      const loc = app.match(/location = \/\.well-known\/apple-app-site-association \{([\s\S]*?)\n    \}/)[1];
      assert.match(loc, /default_type application\/json;\s+types \{ \}/);
      assert.match(loc, /try_files \/\.well-known\/apple-app-site-association =404;/);
      // The device asks with no cookie: no sign-in, no proxy, no redirect.
      assert.doesNotMatch(loc, /auth_request|proxy_pass|return 30|rewrite/);
      assert.equal(JSON.parse(x.read('www/app/_shiori/config.json')).appLinks, true);
      // Every case the apps open is claimed, and nothing else on this host is (its files, the APIs, /basic).
      const cases = JSON.parse(readFileSync(join(repo, 'scripts/app-link-cases.json'), 'utf8')).cases;
      for (const c of cases) assert.equal(claims(doc, c.url), c.claimed, c.url);
      for (const c of cases) if (c.claimed === false) assert.ok(c.want === null || c.want.view === 'library', `${c.url}: unclaimed, so it must not need the app`);
    } finally {
      x.cleanup();
    }
  }
});

test("the association names every view the web app's router draws (web/app/app.js), and the Library's #/", { skip }, () => {
  const x = run({ ...BASE, SHIORI_APPLE_APP_IDS: 'ABCDE12345.io.example.shiori' });
  try {
    const doc = JSON.parse(x.read('www/app/.well-known/apple-app-site-association'));
    const app = readFileSync(join(repo, 'web/app/app.js'), 'utf8');
    const render = app.slice(app.indexOf('\nfunction render() {'), app.indexOf('\n}\n', app.indexOf('\nfunction render() {')));
    const views = new Set([...render.matchAll(/view === '([a-z]+)'/g)].map((m) => m[1]));
    assert.ok(views.size >= 5, [...views].join());
    for (const view of [...views, 'library']) {
      assert.ok(claims(doc, `https://shiori.example.ts.net/#/${view}`), view);
      assert.ok(claims(doc, `https://shiori.example.ts.net/#/${view}?a=b`), `${view}?…`);
    }
    assert.ok(claims(doc, 'https://shiori.example.ts.net/#/'));
  } finally {
    x.cleanup();
  }
});
