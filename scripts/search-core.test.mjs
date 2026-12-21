// Tests for patches/shiori/search-core.js. Run: node --test scripts/

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(fileURLToPath(new URL('../patches/shiori/search-core.js', import.meta.url)), 'utf8');
const ctx = { URL, URLSearchParams };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(source, ctx);
const S = ctx.ShioriSearch;

test('bangs are left to DuckDuckGo', () => {
  assert.equal(S.hasBang('!w tokyo'), true);
  assert.equal(S.hasBang('tokyo !w'), true);
  assert.equal(S.hasBang('hello!'), false);
  assert.equal(S.hasBang('wow ! really'), false);
});

test('the web query drops Hister-only syntax', () => {
  assert.equal(S.webQuery('rust label:programming async'), 'rust async');
  assert.equal(S.webQuery('label:(alpha|mac) added:>2026-01-01'), '');
  assert.equal(S.webQuery('-domain:www.example.com go'), 'go');
  assert.equal(S.webQuery('site:example.com go'), 'site:example.com go');
});

test('URLs normalise for comparison', () => {
  assert.equal(S.normalizeURL('https://www.Example.com/a/?utm_source=x&b=2&a=1#top'), 'example.com/a?a=1&b=2');
  assert.equal(S.normalizeURL('http://example.com/'), 'example.com');
  assert.equal(S.normalizeURL('not a url'), 'not a url');
});

test('one lookup query covers many URLs, both slash forms, and skips unsafe ones', () => {
  const q = S.urlLookupQuery(['https://a.example/x', 'https://b.example/', 'https://w.example/wiki/A_(b)']);
  assert.equal(q, 'url:(https://a.example/x|https://a.example/x/|https://b.example/|https://b.example)');
  assert.equal(S.urlLookupQuery(['https://w.example/(x)']), '');
});

test('the fallback is plain DuckDuckGo, marked so it is not taken over again', () => {
  const url = S.fallbackURL('a & b');
  assert.equal(url, 'https://duckduckgo.com/?q=a%20%26%20b&shiori=off');
  assert.equal(S.shouldRedirect(url, 'navigate'), false);
});

test('only fresh DuckDuckGo web searches are taken over', () => {
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=go+concurrency&t=iphone', 'navigate'), true);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=go&ia=web', 'navigate'), true);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=go&iax=images&ia=images', 'navigate'), false);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=!w+go', 'navigate'), false);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=go', 'back_forward'), false);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/?q=go', 'reload'), false);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/settings', 'navigate'), false);
  assert.equal(S.shouldRedirect('https://duckduckgo.com/', 'navigate'), false);
  assert.equal(S.shouldRedirect('https://evil.example/?q=go', 'navigate'), false);
});

test('web results drop what Hister already showed and carry what it knows', () => {
  const web = [
    { url: 'https://docs.example/tour/' },
    { url: 'https://www.docs.example/tour' },
    { url: 'https://blog.example/post/' },
    { url: 'https://kept.example/page' },
    { url: 'https://new.example/' },
  ];
  const hister = [{ url: 'https://blog.example/post/' }];
  const lookup = [{ url: 'https://docs.example/tour', label: '' }, { url: 'https://kept.example/page/', label: 'programming' }];
  const out = S.annotateWeb(web, hister, lookup);
  assert.deepEqual(
    JSON.parse(JSON.stringify(out.map((r) => [r.url, r.saved, r.label]))),
    [
      ['https://docs.example/tour/', true, ''],
      ['https://kept.example/page', true, 'programming'],
      ['https://new.example/', false, ''],
    ],
  );
});

test('the URL line is the origin then path crumbs', () => {
  const b = S.breadcrumb('https://www.boards.example/products/raspberry-pi-5/?x=1');
  assert.equal(b.origin, 'https://www.boards.example');
  assert.deepEqual([...b.crumbs], ['products', 'raspberry-pi-5']);
  assert.deepEqual([...S.breadcrumb('https://en.wikipedia.org/wiki/Caf%C3%A9').crumbs], ['wiki', 'Café']);
});

test('query words to bold skip operators, bangs and one-letter bits', () => {
  assert.deepEqual([...S.highlightTerms('Raspberry pi label:alpha -zero a "cases"')], ['raspberry', 'pi', 'cases']);
});

test('snippets split into runs around the query words, case-insensitively', () => {
  const runs = S.splitHighlights('Raspberry Pi is a Pi.', ['pi', 'raspberry']);
  assert.deepEqual(
    JSON.parse(JSON.stringify(runs)),
    [
      { text: 'Raspberry', hit: true },
      { text: ' ', hit: false },
      { text: 'Pi', hit: true },
      { text: ' is a ', hit: false },
      { text: 'Pi', hit: true },
      { text: '.', hit: false },
    ],
  );
  assert.equal(S.splitHighlights('a.b', ['.'])[0].text, 'a');
  // A word matches at a word's start only: never inside one ("American" for "can").
  const can = S.splitHighlights('You Can See is a 2026 American film; cans too.', ['can']);
  assert.deepEqual([...can.filter((r) => r.hit).map((r) => r.text)], ['Can', 'can']);
  assert.ok(can.some((r) => !r.hit && r.text.includes('American')));
});

test('dates and durations read like SearXNG', () => {
  assert.equal(S.shortDate('None'), '');
  assert.equal(S.shortDate('2026-06-25T03:32:37', 'en-US'), 'Jun 25, 2026');
  assert.equal(S.duration('17:00'), '17:00');
  assert.equal(S.duration('206.0'), '3:26');
  assert.equal(S.duration(3725), '1:02:05');
  assert.equal(S.duration('None'), '');
  assert.equal(S.cachedURL('https://a.example/x'), 'https://web.archive.org/web/https://a.example/x');
  assert.equal(S.archiveURL('https://a.example/x?y=1'), 'https://archive.is/newest/https://a.example/x?y=1');
});

const cards = [
  { slug: 'example', path: 'Projects/Example.md' },
  { slug: 'garden-plan', path: 'Projects/Garden Plan.md' },
];

test('vault notes map from Niwa and Konbini URLs to their vault paths', () => {
  assert.equal(S.notePath('https://niwa.example/n/Topics/Sample%20Note', cards), 'Topics/Sample Note.md');
  assert.equal(S.notePath('https://konbini.example/p/garden-plan', cards), 'Projects/Garden Plan.md');
  assert.equal(S.notePath('https://konbini.example/p/unknown', cards), null);
  assert.equal(S.notePath('https://example.com/other', cards), null);
});

test('a vault path links to Obsidian, Niwa, and its Konbini card', () => {
  assert.equal(S.obsidianURL('personal', 'Projects/Garden Plan.md'), 'obsidian://open?vault=personal&file=Projects%2FGarden%20Plan');
  assert.equal(S.niwaURL('https://niwa.example', 'Projects/Garden Plan.md'), 'https://niwa.example/n/Projects/Garden%20Plan');
  assert.equal(S.konbiniURL('https://konbini.example/', 'Projects/Example.md', cards), 'https://konbini.example/p/example');
  assert.equal(S.konbiniURL('https://konbini.example/', 'Tools/Tools.md', cards), null);
  assert.equal(S.vaultQuery('garden'), 'garden label:vault');
});

test('a label keeps its colour everywhere: the app\'s djb2 over its scalars', () => {
  // The same sums as Palette.chipHex(for:) (UInt32 wrapping), one of eight.
  const swift = (label) => {
    let h = 5381n;
    for (const ch of label) h = (h * 33n + BigInt(ch.codePointAt(0))) & 0xffffffffn;
    return Number(h % 8n);
  };
  for (const label of ['books', 'mac', 'blog', 'vault', 'konbini', 'a much longer label to wrap the hash', '栞', 'café']) {
    assert.equal(S.labelChipIndex(label), swift(label), label);
  }
});

test('suggestions as you type: the words so far, the last one a title prefix', () => {
  assert.deepEqual([...S.suggestionQueries('raspberry ze')], ['raspberry title:ze*', 'raspberry ze']);
  assert.deepEqual([...S.suggestionQueries(' RaspberryPi ')], ['title:raspberrypi*', 'raspberrypi']);
  assert.deepEqual([...S.suggestionQueries('jellyf')], ['title:jellyf*', 'jellyf']);
  assert.deepEqual([...S.suggestionQueries('r')], []);
  assert.deepEqual([...S.suggestionQueries('')], []);
  assert.deepEqual([...S.suggestionQueries('label:books')], []);
  assert.deepEqual([...S.suggestionQueries('rust -crate')], []);
  assert.deepEqual([...S.suggestionQueries('"exact')], []);
  assert.deepEqual([...S.suggestionQueries('jelly*')], []);
});

test('a title fits when every typed word is in it, spaces aside', () => {
  assert.equal(S.titleMatches('Raspberry Pi', 'raspberrypi'), true);
  assert.equal(S.titleMatches('Raspberry Pi Zero V1.3', 'raspberry ze'), true);
  assert.equal(S.titleMatches('Learn Python 3', 'pytho'), true);
  assert.equal(S.titleMatches('Enhancing my Macintosh 512Ke', 'raspberrypi'), false);
  assert.equal(S.titleMatches('', 'x'), false);
  assert.equal(S.titleMatches('Anything', ''), false);
});

test("SearXNG's autocompleter reply: up to five, without what's typed", () => {
  const reply = ['raspberrypi', ['raspberry pi', 'RaspberryPi', 'raspberry pi 5', 'raspberry pi imager', 'raspberry pi os', 'raspberry pi connect', 'raspberry pi zero'], [], []];
  assert.deepEqual([...S.parseAutocomplete(reply, 'raspberrypi')], ['raspberry pi', 'raspberry pi 5', 'raspberry pi imager', 'raspberry pi os', 'raspberry pi connect']);
  assert.deepEqual([...S.parseAutocomplete(['x', ['a', 'A', ' ', 7, 'b']], 'x')], ['a', 'b']);
  assert.deepEqual([...S.parseAutocomplete({ results: [] }, 'x')], []);
  assert.deepEqual([...S.parseAutocomplete(null, 'x')], []);
  assert.deepEqual([...S.parseAutocomplete(['x', 'not a list'], 'x')], []);
});

test('a section count is always there: some of all, or all', () => {
  assert.equal(S.countText(3, 8), '8 results'); // the full count, not "3 of 8"
  assert.equal(S.countText(6, 5), '6 results'); // more on screen than the total says
  assert.equal(S.countText(6, 6), '6 results');
  assert.equal(S.countText(1, 1), '1 result');
  assert.equal(S.countText(0, 0), '');
});

test('a collection gets an icon from a word in its name', () => {
  assert.equal(S.collectionIcon('drawings'), 'palette');
  assert.equal(S.collectionIcon('boardgames'), 'controller');
  assert.equal(S.collectionIcon('clusters'), 'helm');
  assert.equal(S.collectionIcon('saved'), 'bookmark');
  assert.equal(S.collectionIcon('garden'), 'leaf');
  assert.equal(S.collectionIcon('software'), 'cpu');
  assert.equal(S.collectionIcon('misc'), 'stack');
  assert.equal(S.collectionIcon('@vintage'), 'clock');
  assert.equal(S.collectionIcon('@shell'), 'terminal');
  assert.equal(S.collectionIcon('@indieweb'), 'globe');
  assert.equal(S.collectionIcon('@tools'), 'wrench');
  assert.equal(S.collectionIcon('@kyoto-culture'), 'masks');
  assert.equal(S.collectionIcon('@selfhost'), 'server');
  assert.equal(S.collectionTitle('@workshop'), 'workshop');
  assert.equal(S.collectionTitle('saved'), 'saved');
});

test('labels and collections for the word being typed', () => {
  const aliases = {
    '@vintage': 'label:(vintage-tech|vintage-games|mac)',
    '@systems': 'label:(linux|solaris)',
    everything: 'label:(vintage-tech|vintage-games|mac|linux|solaris|books)',
  };
  const { labels } = S.labelsFromAliases(aliases);
  assert.deepEqual(JSON.parse(JSON.stringify(labels)), ['solaris', 'books', 'linux', 'mac', 'vintage-games', 'vintage-tech'].sort());
  assert.deepEqual(JSON.parse(JSON.stringify(S.labelSuggestions('so', labels, aliases).map((i) => i.name))), ['solaris']);
  assert.deepEqual(JSON.parse(JSON.stringify(S.labelSuggestions('some vintage', labels, aliases).map((i) => [i.kind, i.name, i.query]))), [
    ['collection', 'vintage', '@vintage'],
    ['label', 'vintage-games', 'label:vintage-games'],
    ['label', 'vintage-tech', 'label:vintage-tech'],
  ]);
  // Starts-with before contains.
  assert.deepEqual(JSON.parse(JSON.stringify(S.labelSuggestions('ix', ['unix', 'ixl', 'mix'], {}).map((i) => i.name))), ['ixl', 'mix', 'unix']);
  assert.deepEqual(JSON.parse(JSON.stringify(S.labelSuggestions('b', labels, aliases))), []);
  assert.deepEqual(JSON.parse(JSON.stringify(S.labelSuggestions('label:x', labels, aliases))), []);
  // An alias naming every label never shows; the cap holds.
  assert.equal(S.labelSuggestions('e', labels, aliases).length, 0);
  assert.ok(!S.labelSuggestions('ev', labels, aliases).some((i) => i.query === 'everything'));
  // Only "@" aliases are collections: a plain one is the user's own query.
  assert.ok(!S.labelSuggestions('mi', ['mine'], { mine: 'label:mine' }).some((i) => i.kind === 'collection'));
  assert.equal(S.isCollectionKeyword('@vintage'), true);
  assert.equal(S.isCollectionKeyword('everything'), false);
  assert.equal(S.isCollectionKeyword('@'), false);
  assert.equal(S.labelSuggestions('re', ['rea', 'reb', 'rec', 'red', 'ree', 'ref', 'reg'], {}).length, 6);
});

test('a note reads on its own reader page, else one built on the reader address', () => {
  assert.equal(S.readerURL('https://kura.example/n/Guides/Example', 'https://kura.example/', 'Guides/Example.md'), 'https://kura.example/n/Guides/Example');
  assert.equal(S.readerURL('https://konbini.example/p/example', 'https://kura.example/', 'Projects/Example.md'), 'https://kura.example/n/Projects/Example');
  assert.equal(S.readerURL('https://konbini.example/p/example', '', 'Projects/Example.md'), null);
  assert.equal(S.isNoteURL('https://kura.example/n/Topics/Sample'), true);
});

test('the web search leaves out Hister syntax and @collections', () => {
  assert.equal(S.webQuery('label:alpha'), '');
  assert.equal(S.webQuery('@vintage amiga'), 'amiga');
  assert.equal(S.webQuery('rust -domain:reddit.com'), 'rust');
});

test('a vault tag links to its Kura page', () => {
  assert.equal(S.kuraTagURL('https://kura.example', 'topic/docker'), 'https://kura.example/t/topic/docker');
  assert.equal(S.kuraTagURL('https://kura.example/', '#area/home lab'), 'https://kura.example/t/area/home%20lab');
  assert.equal(S.kuraTagURL('', 'x'), null);
});

test('edit distance counts a swapped pair as one edit', () => {
  assert.equal(S.editDistance('rasbperry', 'raspberry'), 1);
  assert.equal(S.editDistance('javscript', 'javascript'), 1);
  assert.equal(S.editDistance('pi', 'pi'), 0);
  assert.equal(S.editDistance('', 'abc'), 3);
});

test('a respelling from the web\'s related searches, for a search that found nothing', () => {
  assert.equal(S.correctedQuery('rasbperry pi', ['raspberry pi 5', 'raspberry pi price']), 'raspberry pi');
  assert.equal(S.correctedQuery('Javscript', ['javascript 2026 guide']), 'javascript');
  // The first suggestion that fits every word wins.
  assert.equal(S.correctedQuery('javscript docker', ['javascript 2026 guide', 'update javascript docker']), 'javascript docker');
  // Too far, or too short to guess at.
  assert.equal(S.correctedQuery('rust', ['python tutorial']), null);
  assert.equal(S.correctedQuery('go pi', ['go pie']), null);
  // Nothing to change, no suggestions, operators.
  assert.equal(S.correctedQuery('raspberry pi', ['raspberry pi 5']), null);
  assert.equal(S.correctedQuery('rasbperry', []), null);
  assert.equal(S.correctedQuery('rasbperry', undefined), null);
  assert.equal(S.correctedQuery('label:books rasbperry', ['raspberry']), null);
  assert.equal(S.correctedQuery('"rasbperry pi"', ['raspberry pi']), null);
  assert.equal(S.correctedQuery('', ['x']), null);
});

test('site runs: three or more from one site in a row show the first, then the rest folded', () => {
  const page = (url, extra = {}) => ({ url, domain: new URL(url).host, ...extra });
  const shape = (items) => Array.from(items, (i) => (i.page ? i.page.url : `${i.folded} +${i.pages.length}`));
  const pages = [
    page('https://a.example/accounts/login/'),
    page('https://a.example/'),
    page('https://www.a.example/projects/'),
    page('https://b.example/search?q=x'),
    page('https://a.example/docs/'),
  ];
  assert.deepEqual(shape(S.siteRuns(pages)), [
    'https://a.example/accounts/login/', 'a.example +2', 'https://b.example/search?q=x', 'https://a.example/docs/',
  ]);
  // Two in a row stay as they are.
  const two = [page('https://a.example/1'), page('https://a.example/2'), page('https://b.example/')];
  assert.deepEqual(shape(S.siteRuns(two)), two.map((p) => p.url));
  // Notes never fold, though they share a host.
  const notes = [1, 2, 3, 4].map((n) => page(`https://konbini.example/p/${n}`, { label: 'vault' }));
  assert.deepEqual(shape(S.siteRuns(notes)), notes.map((p) => p.url));
  // No site, no fold.
  const files = [1, 2, 3].map((n) => ({ url: `file:///doc${n}.pdf`, domain: '' }));
  assert.deepEqual(shape(S.siteRuns(files)), files.map((p) => p.url));
  // Files never fold, though Hister gives them all the domain `local`.
  const local = [1, 2, 3, 4].map((n) => ({ url: `file:///home/u/doc${n}.md`, domain: 'local' }));
  assert.deepEqual(shape(S.siteRuns(local)), local.map((p) => p.url));
});

test('a note by its URL: Niwa pages and Konbini cards, for lists without labels', () => {
  assert.equal(S.isNoteURL('https://niwa.example.ts.net/n/Projects/Example'), true);
  assert.equal(S.isNoteURL('https://konbini.example.ts.net/p/garden-plan'), true);
  assert.equal(S.isNoteURL('https://notes.example/n/x', 'https://notes.example/'), true);
  assert.equal(S.isNoteURL('https://niwa.example.ts.net/about'), false);
  assert.equal(S.isNoteURL('https://www.boards.example/'), false);
  assert.equal(S.isNoteURL('not a url'), false);
});

test('relative dates as the apps say them', () => {
  const now = Date.UTC(2026, 8, 28, 12) ;
  const s = now / 1000;
  assert.equal(S.relativeTime(s - 20, now), 'just now');
  assert.equal(S.relativeTime(s - 300, now), '5 minutes ago');
  assert.equal(S.relativeTime(s - 86400, now), 'yesterday');
  assert.equal(S.relativeTime(s - 3 * 86400, now), '3 days ago');
  assert.equal(S.relativeTime(0, now), '');
});

test('export in the app\'s formats: JSON for hister import, CSV, RSS', () => {
  const pages = [{ url: 'https://a.example/x', title: '=SUM(1)', domain: 'a.example', label: 'books', added: 1790380800, updated: 1790600000, text: 'Some <text> & more' }];
  const json = JSON.parse(S.exportData(pages, 'json', 'Books'));
  assert.deepEqual(Object.keys(json[0]), ['added', 'domain', 'label', 'title', 'updated', 'url']);
  assert.equal(json[0].updated, 1790600000);
  const csv = S.exportData(pages, 'csv', 'Books');
  assert.equal(csv.split('\r\n')[0], 'url,title,domain,label,added,updated');
  assert.match(csv, /,'=SUM\(1\),/);
  assert.match(csv, /2026-09-26T00:00:00Z/);
  const rss = S.exportData(pages, 'rss', 'Books', 'https://feed.example/');
  assert.match(rss, /<title>Shiori – Books<\/title>/);
  assert.match(rss, /<category>books<\/category>/);
  assert.match(rss, /Some &lt;text&gt; &amp; more/);
  assert.match(rss, /<pubDate>Sat, 26 Sep 2026 00:00:00 \+0000<\/pubDate>/);
  assert.equal(S.csvField('a,b'), '"a,b"');
  assert.equal(S.csvField('say "hi"'), '"say ""hi"""');
  assert.equal(S.exportFileName('Library · Pages!', 'csv'), 'shiori-library-pages.csv');
  assert.equal(S.exportFileName('', 'json'), 'shiori-results.json');
});

test('a list\'s feed, as the app builds it', () => {
  const base = 'https://shiori.example/';
  // Every feed but a notes list's leaves the notes out; those are Kura's.
  assert.equal(S.feedURL(base, { query: '*', source: 'all' }), 'https://shiori.example/api/history?format=rss');
  assert.equal(S.feedURL(base, { query: '*', title: 'Pages' }), 'https://shiori.example/shiori/feed?q=*&exclude_label=vault&title=Pages');
  assert.equal(S.feedURL(base, { query: 'label:books', title: 'books' }), 'https://shiori.example/shiori/feed?q=label%3Abooks&exclude_label=vault&title=books');
  assert.equal(S.feedURL(base, { query: 'rust', title: 'rust' }), 'https://shiori.example/shiori/feed?q=rust&exclude_label=vault');
  assert.equal(S.feedURL(base, { query: 'rust', source: 'notes', kuraBase: 'https://shiori.example/kura/' }), 'https://shiori.example/kura/feed.xml?q=rust');
  assert.equal(S.feedURL(base, { query: '*', source: 'notes', kuraBase: 'https://shiori.example/kura' }), 'https://shiori.example/kura/feed.xml');
  assert.equal(S.feedURL(base, { opened: true }), 'https://shiori.example/api/history?opened=true&format=rss');
  assert.equal(S.readerSubscribeURL('https://newsblur.example', 'https://f/x?a=1'), 'https://newsblur.example/?url=https%3A%2F%2Ff%2Fx%3Fa%3D1');
  assert.equal(S.readerSubscribeURL('', 'https://f/'), null);
  // %s marks where the feed goes (the Swift twin's test).
  assert.equal(S.readerSubscribeURL('https://reader.example/i/?c=feed&a=add&url_rss=%s', 'https://h.example/shiori/feed?q=tech'),
    'https://reader.example/i/?c=feed&a=add&url_rss=https%3A%2F%2Fh.example%2Fshiori%2Ffeed%3Fq%3Dtech');
  assert.equal(S.readerSubscribeURL('javascript:%s', 'https://f/'), null);
});

test('a host with no feed service offers no feed for what only that service makes; Hister\'s and Kura\'s stay', () => {
  const base = 'https://shiori.example/';
  assert.equal(S.feedURL(base, { query: 'rust', title: 'rust', feedService: false }), '');
  assert.equal(S.feedURL(base, { query: '*', title: 'Pages', feedService: false }), '');
  assert.equal(S.feedURL(base, { query: '*', source: 'all', feedService: false }), 'https://shiori.example/api/history?format=rss');
  assert.equal(S.feedURL(base, { opened: true, feedService: false }), 'https://shiori.example/api/history?opened=true&format=rss');
  assert.equal(S.feedURL(base, { query: 'rust', source: 'notes', kuraBase: 'https://shiori.example/kura/', feedService: false }), 'https://shiori.example/kura/feed.xml?q=rust');
  assert.equal(S.feedURL(base, { query: 'rust', title: 'rust', feedService: true }), 'https://shiori.example/shiori/feed?q=rust&exclude_label=vault');
});

test('the Notes tab needs Kura or a chosen Hister source; account sync is off with Hister\'s own sign-in', () => {
  assert.equal(S.notesTabShown(false, ''), false);
  assert.equal(S.notesTabShown(true, ''), true);
  assert.equal(S.notesTabShown(false, 'hister'), true);
  assert.equal(S.accountSync(), true);
  const ctx = {};
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(source.replace(/__SHIORI_SIGNIN__/g, 'hister'), ctx);
  assert.equal(ctx.ShioriSearch.accountSync(), false);
});

test("Hister's own sign-in (the shiori-web image without the helper): its /auth and /profile on this origin", () => {
  // Unstamped, or stamped for the helper: the helper's pages, from the rooms' Hister address.
  const rooms = 'hister=https://hister.example/';
  assert.equal(S.histerSignInURL(rooms, 'https://shiori.example/', 'https://shiori.example/?q=x'), 'https://hister.example/machiya/signin?return=https%3A%2F%2Fshiori.example%2F%3Fq%3Dx');
  const own = {};
  own.globalThis = own;
  vm.createContext(own);
  vm.runInContext(source.replace(/__SHIORI_SIGNIN__/g, 'hister'), own);
  const O = own.ShioriSearch;
  assert.equal(O.histerSignInURL(rooms, 'https://shiori.example/', 'https://shiori.example/?q=x'), '/auth');
  assert.equal(O.histerSignInURL('', 'https://shiori.example/', ''), '/auth');
  assert.equal(O.histerSessionsURL(rooms, 'https://shiori.example/'), '/profile');
  // SHIORI_SIGNIN=nogon is the same (Hister is now Nogon, stage 1).
  const renamed = {};
  renamed.globalThis = renamed;
  vm.createContext(renamed);
  vm.runInContext(source.replace(/__SHIORI_SIGNIN__/g, 'nogon'), renamed);
  assert.equal(renamed.ShioriSearch.histerSignInURL(rooms, 'https://shiori.example/', ''), '/auth');
  assert.equal(renamed.ShioriSearch.signinMode(), 'hister');
  assert.equal(renamed.ShioriSearch.accountSync(), false);
});

test('vi keys: j/k, h/l, open, preview, copy, help, search, label', () => {
  const k = (key, extra = {}) => S.vimKey({}, { key, now: 1000, ...extra }).action;
  assert.equal(k('j'), 'next');
  assert.equal(k('k'), 'prev');
  assert.equal(k('h'), 'tabPrev');
  assert.equal(k('l'), 'tabNext');
  assert.equal(k('o'), 'open');
  assert.equal(k('Enter'), 'open');
  assert.equal(k('p'), 'preview');
  assert.equal(k('y'), 'copy');
  assert.equal(k('e'), 'label');
  assert.equal(k('?', { shiftKey: true }), 'help');
  assert.equal(k('/'), 'focusSearch');
  assert.equal(k('Escape'), 'escape');
  assert.equal(k('G', { shiftKey: true }), 'bottom');
  assert.equal(k('x'), null);
});

test('⌘K (Ctrl+K) goes to the search field from anywhere, a field included; other chords stay the browser\'s', () => {
  const k = (key, extra = {}) => S.vimKey({}, { key, now: 1000, ...extra }).action;
  assert.equal(k('k', { metaKey: true }), 'focusSearch');
  assert.equal(k('k', { ctrlKey: true }), 'focusSearch');
  assert.equal(k('K', { metaKey: true }), 'focusSearch');
  assert.equal(k('k', { metaKey: true, inField: true }), 'focusSearch');
  assert.equal(k('k', { metaKey: true, shiftKey: true }), null);
  assert.equal(k('k', { metaKey: true, altKey: true }), null);
  assert.equal(k('f', { metaKey: true }), null);
  assert.equal(k('j', { ctrlKey: true }), null);
});

test('vi keys: gg and dd within 600 ms; slower, or another key between, is not', () => {
  for (const [key, action] of [['g', 'top'], ['d', 'delete']]) {
    let r = S.vimKey({}, { key, now: 1000 });
    assert.equal(r.action, null);
    assert.equal(r.state.pendingKey, key);
    assert.equal(r.state.at, 1000);
    assert.equal(S.vimKey(r.state, { key, now: 1500 }).action, action);
    r = S.vimKey({}, { key, now: 1000 });
    const late = S.vimKey(r.state, { key, now: 1700 });
    assert.equal(late.action, null);
    assert.equal(late.state.at, 1700); // a fresh first press
    r = S.vimKey({}, { key, now: 1000 });
    r = S.vimKey(r.state, { key: 'j', now: 1100 });
    assert.equal(S.vimKey(r.state, { key, now: 1200 }).action, null);
  }
  // g then d is neither.
  const r = S.vimKey({}, { key: 'g', now: 1000 });
  assert.equal(S.vimKey(r.state, { key: 'd', now: 1100 }).action, null);
});

test('vi keys: modifiers belong to the browser; in a field only Escape counts', () => {
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) assert.equal(S.vimKey({}, { key: 'j', [mod]: true }).action, null);
  assert.equal(S.vimKey({}, { key: 'j', inField: true }).action, null);
  assert.equal(S.vimKey({}, { key: '/', inField: true }).action, null);
  assert.equal(S.vimKey({}, { key: 'Escape', inField: true }).action, 'escape');
});

test('summaries: web pages only, never notes', () => {
  assert.equal(S.summarizable('https://example.com/a', ''), true);
  assert.equal(S.summarizable('https://example.com/a', 'vault'), false);
  assert.equal(S.summarizable('https://notes.example/v/work/n/x', ''), false, "another vault's note, whatever its label");
  assert.equal(S.summarizable('https://kura.example.ts.net/n/x', ''), false);
  assert.equal(S.summarizable('https://konbini.example.ts.net/p/x', 'alpha'), false);
  assert.equal(S.summarizable('https://niwa.example.ts.net/n/x', ''), false);
  assert.equal(S.summarizable('https://notes.example/n/x', ''), false, 'Kura on a host of any name');
  assert.equal(S.summarizable('file:///etc/passwd', ''), false);
  assert.equal(S.summarizable('not a url', ''), false);
});

test('summaries: byline, parts and errors', () => {
  assert.equal(S.summaryByline({ engine: 'anthropic' }), 'By Anthropic');
  assert.equal(S.summaryByline({ engine: 'anthropic', partial: true }), 'By Anthropic · from the first part of a long page');
  assert.deepEqual(
    JSON.parse(JSON.stringify(S.summaryParts('A page about C64s.\n• One\n- Two\n\n* Three'))),
    { opening: 'A page about C64s.', points: ['One', 'Two', 'Three'] },
  );
  assert.match(S.summaryError(429, 'cap', ''), /used up/);
  assert.match(S.summaryError(403, 'note', ''), /Notes/);
  assert.match(S.summaryError(0, '', ''), /network or VPN/);
  assert.equal(S.summaryError(500, 'weird', 'Something odd'), 'Something odd');
});

test('AI answers: citations become runs, cited sources in order', () => {
  const runs = JSON.parse(JSON.stringify(S.answerRuns('Bristol band [1][3]. Formed 1988 [2].')));
  assert.deepEqual(runs, [{ text: 'Bristol band ' }, { cite: 1 }, { cite: 3 }, { text: '. Formed 1988 ' }, { cite: 2 }, { text: '.' }]);
  const sources = [
    { n: 3, title: 'c', url: 'https://c.example/' },
    { n: 1, title: 'a', url: 'https://a.example/' },
    { n: 2, title: 'b', url: 'javascript:alert(1)' },
    { n: 4, title: 'd', url: 'https://d.example/' },
  ];
  assert.deepEqual(S.citedSources('x [1] y [2] z [3]', sources).map((s) => s.n), [1, 3]);
  assert.equal(S.answerRuns('').length, 0);
});

test('entities left in web snippets are decoded', () => {
  assert.equal(S.decodeEntities('&#34;First&#34; &amp; &quot;Second&quot;'), '"First" & "Second"');
  assert.equal(S.decodeEntities('caf&#xe9; &nbsp;x'), 'café  x');
  assert.equal(S.decodeEntities('AT&T &bogus; &#0;'), 'AT&T &bogus; &#0;');
  assert.equal(S.decodeEntities('<b>not markup</b>'), '<b>not markup</b>');
  assert.equal(S.decodeEntities(undefined), '');
  assert.match(S.summaryError(422, 'no_results', ''), /nothing to answer/);
});

test('did you mean: respellings from the web, even when something was found', () => {
  const orwell = ['george orwell', 'george orwell 1984', 'george orwell books', 'george orwell quotes'];
  assert.equal(S.didYouMean('george orewell', orwell), 'george orwell');
  assert.equal(S.didYouMean('George  Orewell', orwell), 'george orwell');
  // Run together, letters swapped: the spaced form most suggestions start with.
  const pi = ['raspberry pi imager', 'raspberry pi 5', 'raspberry pi connect', 'raspberry pi 4', 'raspberry pie', 'raspberrypi', 'raspberry pi pico'];
  assert.equal(S.didYouMean('rapsberrypi', pi), 'raspberry pi');
  assert.equal(S.didYouMean('raspbery pi pico', ['raspberry pi pico', 'raspberry pi pico pinout', 'raspberry pi pico 2']), 'raspberry pi pico');
  // Only the spacing: when the web agrees.
  assert.equal(S.didYouMean('raspberrypi', pi), 'raspberry pi');
  // Already right, too far, too short, or Hister syntax: nothing.
  assert.equal(S.didYouMean('george orwell', orwell), null);
  assert.equal(S.didYouMean('orwell essays', orwell), null);
  assert.equal(S.didYouMean('rust', ['rest', 'rust lang']), null);
  assert.equal(S.didYouMean('label:alpha orewell', orwell), null);
  assert.equal(S.didYouMean('george orewell', []), null);
  // Each changed word within its own room, not the whole query's.
  assert.equal(S.didYouMean('github machiya', ['github machine', 'github machine learning']), null);
  assert.equal(S.didYouMean('github machne', ['github machine', 'github machine learning']), 'github machine');
  // Right already, with completions around it: nothing ("raspberry pi 5" is one edit away).
  assert.equal(S.didYouMean('raspberry pi', ['raspberry pi 5', 'raspberry pi 4', 'raspberry pi pico', 'raspberrypi']), null);
});

test('type-ahead: the rest of the first candidate that starts with what is typed', () => {
  const candidates = ['raspberry pi', 'raspberry pi 5', 'Rust lang'];
  assert.equal(S.typeAhead('raspb', candidates), 'erry pi');
  assert.equal(S.typeAhead('RASPB', candidates), 'erry pi');
  assert.equal(S.typeAhead('raspberry ', candidates), 'pi');
  assert.equal(S.typeAhead('rus', candidates), 't lang');
  assert.equal(S.typeAhead('raspberry pi', candidates), ' 5');
  assert.equal(S.typeAhead('r', candidates), '');
  assert.equal(S.typeAhead('zebra', candidates), '');
  assert.equal(S.typeAhead('raspberry pi 5', candidates), '');
});

test('Kura: queries, URLs and replies as Hister documents', () => {
  assert.equal(S.kuraQuery('shiori label:vault'), 'shiori*');
  assert.equal(S.kuraQuery('title:shio* tag:area/projects'), 'title:shio* tag:area/projects');
  assert.equal(S.kuraQuery('* label:vault'), '');
  assert.equal(S.kuraQuery('@vintage'), '');
  const base = 'https://kura.example/';
  assert.equal(S.kuraURL(base, 'hister label:vault', { limit: 5 }), 'https://kura.example/api/search?limit=5&offset=0&q=hister*&sort=relevance');
  assert.equal(S.kuraURL(base, 'hister', { sort: 'date', offset: 20 }), 'https://kura.example/api/search?limit=20&offset=20&q=hister*&sort=changed');
  assert.equal(S.kuraURL(base, '* label:vault', { limit: 30 }), 'https://kura.example/api/recent?limit=30&offset=0');
  const reply = {
    total: 25,
    results: [
      { path: 'Projects/Garden Plan.md', title: 'Garden Plan', url: 'https://kura.example/n/Projects/Garden%20Plan', snippet: '<mark>Garden</mark> Plan', tags: ['type/idea'], created: 1790380800, changed: 1790553600, vault: 'personal', card_url: 'https://konbini.example/p/garden-plan' },
      { path: 'x.md', title: 'bad', url: 'javascript:alert(1)' },
    ],
  };
  const r = JSON.parse(JSON.stringify(S.kuraDocuments(reply)));
  assert.equal(r.total, 25);
  assert.equal(r.documents.length, 1);
  assert.deepEqual(r.documents[0], {
    url: 'https://kura.example/n/Projects/Garden%20Plan', title: 'Garden Plan', text: '<mark>Garden</mark> Plan', label: 'vault',
    added: 1790380800, updated: 1790553600, metadata: { tags: ['type/idea'] }, path: 'Projects/Garden Plan.md', vault: 'personal', card_url: 'https://konbini.example/p/garden-plan',
  });
  assert.equal(S.kuraDocuments(null).documents.length, 0);
});

// NogonKit's SearchTextAndMergeTests, case for case.
test('the last plain word is a prefix', () => {
  const cases = [
    ['hist', 'hist*'], ['raspberry pi', 'raspberry pi*'], ['raspberry pi ', 'raspberry pi '], ['pi 5', 'pi 5'],
    ['a', 'a'], ['hist*', 'hist*'], ['label:alpha', 'label:alpha'], ['c++', 'c++'], ['"exact phrase', '"exact phrase'],
    ['"exact" phrase', '"exact" phrase*'], ['@vintage', '@vintage'], ['*', '*'], ['', ''], ['町家', '町家*'],
  ];
  for (const [typed, sent] of cases) assert.equal(S.prefixLastWord(typed), sent, typed);
});

test('Hister never gets the notes or the files', () => {
  assert.equal(S.histerText('hist'), '(hist|hist*) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  assert.equal(S.histerText('raspberry pi'), 'raspberry (pi|pi*) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  // Kura keeps the plain prefix (it has no (a|b)).
  assert.equal(S.prefixLastWord('raspberry pi'), 'raspberry pi*');
  assert.equal(S.prefixLastWord('raspberry pi', { union: true }), 'raspberry (pi|pi*)');
  assert.equal(S.prefixLastWord('町家', { union: true }), '(町家|町家*)');
  assert.equal(S.histerText('*'), '* -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  assert.equal(S.histerText(''), '-label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  // Once, however often it's applied.
  assert.equal(S.histerText('x -label:vault -metadata.source:vault'), 'x -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  assert.equal(S.histerText(S.histerText('x')), S.histerText('x'));
  assert.equal(S.typedQuery('rust* -label:vault -metadata.source:vault -type:local'), 'rust');
  assert.equal(S.typedQuery('(rust|rust*) -label:vault -metadata.source:vault -type:local'), 'rust');
  assert.equal(S.typedQuery(S.histerText('raspberry pi')), 'raspberry pi');
});

// NogonKit's OperatorTests, and the Haiku and classic cores through gen-vectors.
test("Nogon's AND, OR and NOT: stray ones quoted, an OR grouped (scripts/operator-cases.json)", () => {
  const { cases } = JSON.parse(readFileSync(new URL('./operator-cases.json', import.meta.url), 'utf8'));
  assert.ok(cases.length > 20);
  for (const c of cases) {
    assert.equal(S.quoteStrayOperators(c.typed), c.stray, c.typed);
    assert.equal(S.groupWords(c.typed), c.grouped, c.typed);
    assert.equal(S.histerText(c.typed), c.sent, c.typed);
    assert.equal(S.histerNotesText(c.typed), c.notes, c.typed);
    assert.equal(S.typedQuery(S.histerText(c.typed)), c.shown, c.typed);
  }
  // "a OR b -label:vault" would be "a OR (b -label:vault)": a's notes in.
  assert.equal(S.histerText('a OR b'), '(a OR b) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  assert.equal(S.filesQuery('a OR b'), '(type:local OR type:remote) (a OR b)');
  assert.equal(S.codeQuery('bug OR crash'), 'metadata.source:code (bug OR crash)');
  assert.equal(S.histerText(S.histerText('a OR b')), S.histerText('a OR b'));
  assert.equal(S.rankedText('rock AND'), 'rock "AND"');
});

// NogonKit's RankedPagesTests, case for case.
test("All asks for the plain words too, in Hister's own order", () => {
  const cases = [
    ['raspberry pi', 'raspberry pi'], ['  hister  ', 'hister'], ['"exact phrase', '"exact phrase"'], ['c++ guide', 'c++ guide'],
    ['町家 京都', '町家 京都'], ['label:alpha pi', ''], ['pi -zero', ''], ['raspberry (pi|zero)', ''], ['hist*', ''],
    ['@retro games', ''], ['*', ''], ['', ''],
  ];
  for (const [typed, ranked] of cases) assert.equal(S.rankedText(typed), ranked, typed);
});

test('a page of yours is not a note, a file or code', () => {
  assert.ok(S.isOwnPage({ url: 'https://a.example/', label: '' }));
  assert.ok(S.isOwnPage({ url: 'https://a.example/', label: 'retro', metadata: { source: 'shiori' } }));
  assert.ok(!S.isOwnPage({ url: 'https://kura.example.com/n/x', label: 'vault' }));
  assert.ok(!S.isOwnPage({ url: 'https://kura.example.com/n/x', label: '', metadata: { source: 'vault' } }));
  assert.ok(!S.isOwnPage({ url: 'https://forge.example/o/r', label: '', metadata: { source: 'code' } }));
  assert.ok(!S.isOwnPage({ url: 'file:///home/u/notes.txt', label: '' }));
  assert.ok(!S.isOwnPage(null));
});

test("the plain words' pages lead, the filtered page fills in, opened ones from both", () => {
  const doc = (url, extra = {}) => ({ url, label: '', ...extra });
  const filtered = {
    total: 4, page_key: 'k2',
    documents: [doc('https://org.example/'), doc('https://forum.example/1'), doc('https://wiki.example/'), doc('https://pine.example/')],
    history: [{ url: 'https://com.example/' }],
  };
  const plain = {
    total: 9,
    documents: [doc('https://wiki.example/'), doc('https://kura.example.com/n/x', { label: 'vault' }), doc('https://com.example/'),
      doc('https://forge.example/o/r', { metadata: { source: 'code' } }), doc('https://org.example/'), doc('https://forum.example/1')],
    history: [{ url: 'https://locator.example/' }, { url: 'https://com.example/' }, { url: 'file:///x.txt' }],
  };
  const merged = S.rankedPages(filtered, plain);
  assert.deepEqual([...merged.documents.map((d) => d.url)],
    ['https://wiki.example/', 'https://org.example/', 'https://forum.example/1', 'https://pine.example/']);
  assert.deepEqual([...merged.history.map((h) => h.url)], ['https://com.example/', 'https://locator.example/']);
  assert.equal(merged.total, 4);
  assert.equal(merged.page_key, 'k2');
  // A plain reply that failed (or wasn't asked) leaves the filtered one as it was.
  assert.equal(S.rankedPages(filtered, null), filtered);
  assert.equal(S.rankedPages(null, plain), null);
});

test('the Files tab asks for the files and only them (LocalFiles twins)', () => {
  assert.equal(S.filesQuery('pi setup'), '(type:local OR type:remote) pi setup');
  assert.equal(S.filesQuery(''), '(type:local OR type:remote) *');
  assert.equal(S.histerText(S.filesQuery('pi set')), '(type:local OR type:remote) pi (set|set*) -label:vault -metadata.source:vault -metadata.source:code');
  assert.equal(S.histerText(S.filesQuery('')), '(type:local OR type:remote) * -label:vault -metadata.source:vault -metadata.source:code');
  assert.ok(S.asksForFiles('a type:local b'));
  assert.ok(!S.asksForFiles('a -type:local'));
  assert.ok(!S.asksForFiles('type:locally'));
  // Files another computer sent (type remote) are files too: asked for here, left out elsewhere.
  assert.ok(S.asksForFiles('a type:remote'));
  assert.ok(S.asksForFiles('(type:local OR type:remote) pi'));
  assert.ok(!S.asksForFiles('a -type:remote'));
  assert.equal(S.histerText('x -type:local'), 'x -type:local -label:vault -metadata.source:vault -type:remote -metadata.source:code');
  assert.equal(S.typedQuery('(rust|rust*) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code'), 'rust');
});

test('a file is known by its address and opens from Hister (LocalFiles twins)', () => {
  assert.ok(S.isLocalFile('file:///home/u/notes/pi.md'));
  assert.ok(S.isLocalFile('FILE:///x'));
  assert.ok(!S.isLocalFile('https://example.org/file:///x'));
  assert.equal(S.localFileURL('https://hister.example/', 'file:///home/u/a b+c.md'), 'https://hister.example/api/file?id=file%3A%2F%2F%2Fhome%2Fu%2Fa%20b%2Bc.md');
  assert.equal(S.localFileURL('https://hister.example', 'https://example.org/'), '');
  assert.equal(S.localFilePath('file:///home/u/a%20b.md'), '/home/u/a b.md');
});

test('a file another computer sent is a file and opens in Hister\'s preview (LocalFiles twins)', () => {
  // `nogon import file`: type remote, remote-file://<source>/<path>.
  assert.ok(S.isLocalFile('remote-file://example-mac/Users/u/pi.md'));
  assert.ok(S.isRemoteFile('REMOTE-FILE://example-mac/x'));
  assert.ok(!S.isRemoteFile('file:///x'));
  assert.ok(!S.isLocalFile('https://example.org/remote-file://x'));
  assert.equal(S.localFileURL('https://hister.example/', 'remote-file://example-mac/Users/u/a b.md'), 'https://hister.example/preview?id=remote-file%3A%2F%2Fexample-mac%2FUsers%2Fu%2Fa%20b.md');
  assert.equal(S.localFilePath('remote-file://example-mac/Users/u/a%20b.md'), '/Users/u/a b.md on example-mac');
});

test('merges newest first and waits for the other list', () => {
  const page = (url, at) => ({ url, updated: at });
  const m = S.newestFirstMerge();
  m.addPages([page('p9', 9), page('p5', 5)], 'k');
  m.addNotes([page('n7', 7), page('n6', 6), page('n1', 1)], null);
  assert.deepEqual([...m.take().map((d) => d.url)], ['p9', 'n7', 'n6', 'p5']);
  assert.ok(m.needsPages() && !m.needsNotes() && !m.finished());
  m.addPages([page('p3', 3), page('p0', 0)], null);
  assert.deepEqual([...m.take().map((d) => d.url)], ['p3', 'n1', 'p0']);
  assert.ok(m.finished());
  const n = S.newestFirstMerge();
  n.addPages([page('p2', 2), page('p1', 1)], 'k');
  n.endNotes();
  assert.deepEqual([...n.take().map((d) => d.url)], ['p2', 'p1']);
  assert.ok(n.needsPages());
});

test("Hister's own @notes and @pages aren't collections", () => {
  const kept = S.collectionAliases({ '@notes': 'label:vault', '@pages': '* -label:vault -metadata.source:vault', '@systems': 'label:(linux|solaris)', '@tools': 'label:passwords', '@mixed': 'label:(books|vault)' });
  assert.deepEqual(Object.keys(kept).sort(), ['@systems', '@tools']);
});

test('the rooms switcher: known addresses, in the house order', () => {
  const r = S.rooms('kura=https://kura.example/,hister=https://hister.example/,konbini=nope,searxng=https://searx.example/', 'https://shiori.example');
  assert.deepEqual([...r.map((x) => x.key)], ['shiori', 'kura', 'hister', 'searxng']);
  assert.equal(r[0].url, 'https://shiori.example/');
  assert.equal(r[1].tint, 'notes');
  assert.equal(S.rooms('__SHIORI_ROOMS__').length, 0);
  assert.equal(S.rooms('shiori=https://s.example/').length, 1);
});

test("the room `nogon` is Hister's (stage 1 of the rename), and its address wins over `hister=`", () => {
  assert.equal(S.roomKey('nogon'), 'hister');
  assert.equal(S.roomKey(' Nogon '), 'hister');
  assert.equal(S.roomKey('kura'), 'kura');
  const pairs = (stamped) => JSON.parse(JSON.stringify(S.rooms(stamped).map((x) => [x.key, x.url])));
  assert.deepEqual(pairs('nogon=https://nogon.example/'), [['hister', 'https://nogon.example/']]);
  for (const both of ['hister=https://old.example/,nogon=https://nogon.example/', 'nogon=https://nogon.example/,hister=https://old.example/']) {
    assert.deepEqual(pairs(both), [['hister', 'https://nogon.example/']], both);
  }
  assert.equal(S.histerUIBase('nogon=https://nogon.example/', '/', 'https://search.example'), 'https://nogon.example/');
  assert.equal(S.notesSource('nogon', true), 'hister');
});

test("the house's shared settings: cookies in Shiori's terms", () => {
  const c = 'a=1; machiya_theme=day; machiya_textSize=large; machiya_show_niwa=false; machiya_show_kura=true';
  assert.deepEqual(JSON.parse(JSON.stringify(S.houseSettings(c))), { hidden: ['niwa'], theme: 'day', textSize: 'xLarge' });
  // Shiori's Medium is written as the house's "small": reading it back keeps Medium.
  assert.equal(S.houseSettings('machiya_textSize=small', { mine: 'medium' }).textSize, undefined);
  assert.equal(S.houseSettings('machiya_textSize=small', { mine: 'system' }).textSize, 'small');
  assert.equal(S.houseSettings('machiya_theme=auto').theme, 'system');
  assert.equal(S.houseSettings('machiya_theme=purple').theme, undefined);
  assert.equal(S.houseDomain('shiori.tail.ts.net'), 'tail.ts.net');
  assert.equal(S.houseDomain('127.0.0.1'), '');
  assert.equal(S.houseDomain('localhost'), '');
  assert.equal(S.houseCookie('theme', 'night', 'search.tail.ts.net'), 'machiya_theme=night; path=/; max-age=31536000; samesite=lax; domain=tail.ts.net');
  assert.equal(S.houseCookie('textSize', 'xxxLarge', 'localhost'), 'machiya_textSize=xlarge; path=/; max-age=31536000; samesite=lax');
  assert.equal(S.houseCookie('resultStyle', 'tint', 'x.y.z'), null);
});

// NogonKit's SmallWebTests, case for case.
test('Small Web: the gateway search, results and marks', () => {
  assert.equal(S.smallwebSearchURL('https://smallweb.example', '  sample   query ', 2), 'https://smallweb.example/api/search?q=sample+query&page=2');
  assert.equal(S.smallwebSearchURL('https://smallweb.example/', '   '), '');
  assert.equal(S.smallwebSearchURL('', 'x'), '');
  const reply = {
    results: [
      { title: 'A Sample Post', url: 'gemini://capsule.example/sample_post', proxy_url: 'https://smallweb.example/page?url=g', snippet: 'sample notes … my query', marks: [[18, 23], [0, 6]], source: 'tlgs', sources: ['tlgs', 'kennedy'], scheme: 'gemini' },
      { title: '', url: 'gopher://gopher.example/1/phlog', proxy_url: 'https://smallweb.example/page?url=x', source: 'veronica', sources: ['veronica'] },
      { title: 'Not ours', url: 'https://example.com/', proxy_url: 'https://smallweb.example/page?url=y' },
      { title: 'Broken' },
    ],
    sources: { tlgs: { ok: true, next: true }, veronica: { ok: false, next: false } },
    errors: { veronica: 'timeout' },
  };
  const out = S.smallwebResults(reply);
  assert.deepEqual([...out.results.map((r) => r.url)], ['gemini://capsule.example/sample_post', 'gopher://gopher.example/1/phlog']);
  assert.equal(out.results[1].title, 'gopher://gopher.example/1/phlog');
  assert.equal(out.results[1].scheme, 'gopher');
  assert.equal(out.results[0].engines, 'TLGS · Kennedy');
  assert.equal(out.results[0].place, 'capsule.example/sample_post');
  assert.equal(out.more, true);
  assert.deepEqual([...out.failures], ['Veronica-2 timed out']);
  const runs = S.markRuns('sample notes … my query', [[18, 23], [0, 6], [3, 4], [30, 40]]);
  assert.equal(runs.map((r) => (r.marked ? `[${r.text}]` : r.text)).join(''), '[sample] notes … my [query]');
  const r = out.results[0];
  assert.deepEqual(JSON.parse(JSON.stringify(S.smallwebOpen(r, 'direct'))), { href: r.url, other: r.proxy_url, direct: true });
  assert.equal(S.smallwebOpen(r, 'gateway').href, r.proxy_url);
});

// NogonKit's VaultTests, case for case.
test("a vault is private until Kura marks it shared, and again when it can't be read", () => {
  const work = 'https://kura.example/v/work/n/X';
  const client = 'https://kura.example/v/client/n/X';
  S.useVaults([]);
  assert.equal(S.isPrivateNote(work), true);
  assert.equal(S.isPrivateNote('https://kura.example/n/Projects/Example'), false);
  assert.equal(S.isPrivateNote('https://example.com/'), false);
  S.useVaults([
    { name: 'personal', default: true, private: false },
    { name: 'work', default: false, private: false },
    { name: 'client', default: false, private: true },
    { name: 'other', default: false },
  ]);
  assert.equal(S.isPrivateNote(work), false);
  assert.equal(S.isPrivateNote(client), true);
  assert.equal(S.isPrivateNote('https://kura.example/v/other/n/X'), true, 'no flag: private');
  assert.equal(S.isPrivateNote('https://kura.example/v/new/n/X'), true, 'not listed: private');
  S.useVaults(null);
  assert.equal(S.isPrivateNote(work), true, 'a failed read shares nothing');
});


// NogonKit's VaultTests.kuraIsAskedAgainBeforeAnythingIsSent, case for case.
test('Kura is asked again before anything is sent: shared when cached, private when asked, refused', async () => {
  const work = 'https://kura.example/v/work/n/X';
  const shared = [{ name: 'work', default: false, private: false }];
  const madePrivate = [{ name: 'work', default: false, private: true }];
  S.useVaults(shared);
  assert.equal(S.isPrivateNote(work), false);
  assert.equal(await S.isPrivateNoteNow(work, async () => madePrivate), true, 'shared when cached, private when asked: refused');
  assert.equal(S.isPrivateNote(work), true, 'the fresh answer is kept');
  S.useVaults(shared);
  assert.equal(await S.isPrivateNoteNow(work, async () => { throw new Error('unreachable'); }), true, 'Kura out of reach: private');
  assert.equal(await S.isPrivateNoteNow(work, async () => null), true, 'no list: private');
  assert.equal(await S.isPrivateNoteNow(work, async () => shared), false);
  let asked = 0;
  const count = async () => (asked++, shared);
  assert.equal(await S.isPrivateNoteNow('https://kura.example/n/X', count), false);
  assert.equal(await S.isPrivateNoteNow('https://example.com/', count), false);
  assert.equal(asked, 0, "the default vault's notes and pages ask nothing");
  S.useVaults([]);
});

// NogonKit's VaultTests.aSlowOlderAnswerDoesntReplaceANewerOne, case for case.
test('a slow older answer about the vaults does not replace a newer one', async () => {
  const work = 'https://kura.example/v/work/n/X';
  const shared = [{ name: 'work', default: false, private: false }];
  const madePrivate = [{ name: 'work', default: false, private: true }];
  S.useVaults([]);
  let release;
  const gate = new Promise((r) => { release = r; });
  const older = S.isPrivateNoteNow(work, async () => { await gate; return shared; });
  assert.equal(await S.isPrivateNoteNow(work, async () => madePrivate), true);
  release();
  assert.equal(await older, false, 'each check answers from its own read');
  assert.equal(S.isPrivateNote(work), true, 'the newer answer is the one kept');
  S.useVaults([]);
});

test('loadVaults passes what Kura says to useVaults, and [] when it fails', async () => {
  const list = [{ name: 'personal', default: true, private: false }, { name: 'team', default: false, private: false }];
  assert.deepEqual(await S.loadVaults(async () => list), list);
  assert.equal(S.isPrivateNote('https://kura.example/v/team/n/X'), false);
  assert.equal((await S.loadVaults(async () => { throw new Error('down'); })).length, 0);
  assert.equal(S.isPrivateNote('https://kura.example/v/team/n/X'), true);
});

// NogonKit's VaultTests.addressesKuraWouldServeAsAnotherVaults, case for case.
test("decoded once, dots and backslashes as a browser reads them; anything Kura wouldn't name is private", () => {
  // Decoded once only: /v/%2577ork/n/ is the name %77ork, which Kura
  // would refuse; private even with work shared, as is any name outside
  // [a-z0-9-]+.
  S.useVaults([{ name: 'work', default: false, private: false }]);
  assert.equal(S.noteVault('https://kura.example/v/%2577ork/n/X'), '%77ork');
  for (const url of ['https://kura.example/v/%2577ork/n/X', 'https://kura.example/v/work%25zz/n/X', 'https://kura.example/v/Work%2Ex/n/X']) {
    assert.equal(S.isPrivateNote(url), true, url);
  }
  assert.equal(S.isPrivateNote('https://kura.example/v/work/n/X'), false);
  // Dot segments (also escaped) and backslashes lead to /v/ too.
  const ways = [
    'https://kura.example/x/../v/work/n/X',
    'https://kura.example/x/%2e%2e/v/work/n/X',
    'https://kura.example/x%2F..%2Fv/work/n/X',
    'https://kura.example/./v/work/n/X',
    'https://kura.example/a/..//v/work/n/X',
    'https://kura.example/.//v/work/n/X',
    'https://kura.example/a%2F..%2F%2Fv/work/n/X',
    'https://kura.example/v\\work\\n\\X',
  ];
  for (const url of ways) assert.equal(S.noteVault(url), 'work', url);
  // Resolved, that's /v/n/X: a vault named "n" (any /v/<name>/ page is its vault's).
  assert.equal(S.noteVault('https://kura.example/v/work/../n/X'), 'n');
  S.useVaults([]);
  for (const url of [...ways, 'https://kura.example//v/work/n/X', 'https://kura.example/%76/work/n/X', 'https://kura.example/v/%2577ork/n/X']) {
    assert.equal(S.isPrivateNote(url), true, url);
  }
  // An address that can't be parsed could be anything: private.
  assert.equal(S.isPrivateNote('https://[kura/v/work/n/X'), true);
  assert.equal(S.isPrivateNote('https://kura.example/x/../n/X'), false);
});

// The same cases as KuraTests.swift's whatMayBeANote.
test('what may be a note, for what a note must never reach', () => {
  for (const url of ['https://notes.example/n/Plan', 'https://notes.example/v/work/n/Plan', 'https://notes.example/v/work/tags/x',
    'https://kura.example/', 'https://konbini.example/p/card', 'https://notes.example/%6E/Plan', 'not a url at all: [', '']) {
    assert.equal(S.mayBeNote(url), true, url);
  }
  for (const url of ['https://news.example/2026/story', 'https://news.example/news/n/x', 'https://news.example/v/', 'https://example.com/']) {
    assert.equal(S.mayBeNote(url), false, url);
  }
});

test('work vaults: known by the address alone', () => {
  assert.equal(S.noteVault('https://kura.example/v/work/n/Literature%20Notes/Weekly'), 'work');
  assert.equal(S.noteVault('https://kura.example/n/Projects/Example'), null);
  assert.equal(S.noteVault('https://example.com/v/x'), null);
  S.useVaults([]);
  assert.equal(S.isPrivateNote('https://kura.example/v/client/n/X'), true);
  // A private vault's folder and tag pages list its titles: that vault's too.
  for (const page of ['https://kura.example/v/client/', 'https://kura.example/v/client/f/Clients', 'https://kura.example/v/client/t/billing']) {
    assert.equal(S.noteVault(page), 'client', page);
    assert.equal(S.isPrivateNote(page), true, page);
  }
  // Read as Kura serves it: a leading // folded, %XX decoded once.
  for (const same of ['https://kura.example//v/work/n/X', 'https://kura.example///v/work/n/X', 'https://kura.example/%76/work/n/X', 'https://kura.example/v/%77ork/n/X', 'https://kura.example/%2Fv/work/n/X']) {
    assert.equal(S.noteVault(same), 'work', same);
  }
  // What Kura doesn't serve as /v/: decoded twice, or another case.
  for (const other of ['https://kura.example/%2576/work/n/X', 'https://kura.example/V/work/n/X']) {
    assert.equal(S.noteVault(other), null, other);
  }
  assert.equal(S.notePath('https://kura.example/v/work/n/Literature%20Notes/Weekly', []), 'Literature Notes/Weekly.md');
  assert.equal(S.readerURL('https://kura.example/v/work/n/X', 'https://kura.example/', 'X.md'), 'https://kura.example/v/work/n/X');
  assert.equal(S.isNoteURL('https://kura.example/v/work/n/X', 'https://kura.example/'), true);
  assert.ok(!S.kuraURL('https://kura.example/', 'cost').includes('vault='));
  assert.ok(S.kuraURL('https://kura.example/', 'cost', { vault: 'all' }).includes('vault=all'));
});

test('a scrolling row fades at the ends with more to see', () => {
  assert.equal(S.edgeFade({ scrollLeft: 0, scrollWidth: 300, clientWidth: 300 }), '');
  assert.equal(S.edgeFade({ scrollLeft: 0, scrollWidth: 500, clientWidth: 300 }), 'end');
  assert.equal(S.edgeFade({ scrollLeft: 100, scrollWidth: 500, clientWidth: 300 }), 'both');
  assert.equal(S.edgeFade({ scrollLeft: 200, scrollWidth: 500, clientWidth: 300 }), 'start');
  // A fraction of a pixel short at either end still counts as there.
  assert.equal(S.edgeFade({ scrollLeft: 199.5, scrollWidth: 500, clientWidth: 300 }), 'start');
  assert.equal(S.edgeFade({ scrollLeft: 1, scrollWidth: 500, clientWidth: 300 }), 'end');
  assert.equal(S.edgeFade(), '');
});

test('"wiki" in a search asks for Wikipedia', () => {
  assert.equal(S.wikiQuery('wiki moon phases'), 'moon phases');
  assert.equal(S.wikiQuery('moon phases Wikipedia'), 'moon phases');
  assert.equal(S.wikiQuery('WIKI  tokyo'), 'tokyo');
  assert.equal(S.wikiQuery('wikis tokyo'), null);
  assert.equal(S.wikiQuery('mediawiki setup'), null);
  assert.equal(S.wikiQuery('wiki'), null);
  assert.equal(S.wikiQuery(''), null);
});

test('the first Wikipedia article among web results', () => {
  const r = (url) => ({ url });
  const list = [
    r('http://www.stars.example/moon.htm'),
    r('https://www.wikipedia.org/'),
    r('https://en.wikipedia.org/wiki/Main_Page'),
    r('https://en.wikipedia.org/wiki/Special:Search?search=x'),
    r('https://en.wikipedia.org/wiki/Category:Moon'),
    r('https://en.m.wikipedia.org/wiki/Moon'),
    r('https://en.wikipedia.org/wiki/Sun'),
  ];
  assert.deepEqual({ ...S.wikipediaArticle(list) }, {
    url: 'https://en.wikipedia.org/wiki/Moon',
    title: 'Moon',
    lang: 'en',
    index: 5,
  });
  // Titles that only start like a namespace are articles.
  assert.equal(S.wikipediaArticle([r('https://en.wikipedia.org/wiki/Special_relativity')]).title, 'Special relativity');
  assert.equal(S.wikipediaArticle([r('https://en.wikipedia.org/wiki/User_interface')]).title, 'User interface');
  assert.equal(S.wikipediaArticle([r('https://de.wikipedia.org/wiki/Z%C3%BCrich')]).title, 'Zürich');
  assert.equal(S.wikipediaArticle([r('https://cards.wiki.example/wiki/Moon')]), null);
  assert.equal(S.wikipediaArticle([r('https://en.wikipedia.org/wiki/Talk:Moon')]), null);
  // Namespaces are translated: known by shape, not name.
  assert.equal(S.wikipediaArticle([r('https://sw.wikipedia.org/wiki/Faili:Moon.jpg')]), null);
  assert.equal(S.wikipediaArticle([r('https://en.wikipedia.org/wiki/Example:_Subtitle')]).title, 'Example: Subtitle');
  // The reader's language first, else the first in any.
  const mixed = [r('https://sw.wikipedia.org/wiki/Paris'), r('https://en.wikipedia.org/wiki/Moon')];
  assert.equal(S.wikipediaArticle(mixed, ['en-US']).lang, 'en');
  assert.equal(S.wikipediaArticle(mixed, ['fr']).lang, 'sw');
  assert.equal(S.wikipediaArticle(mixed).lang, 'sw');
  assert.equal(S.wikipediaArticle([]), null);
});

test('Wikipedia first: moved up, or put in front', () => {
  const list = [{ url: 'https://a.example/' }, { url: 'https://en.wikipedia.org/wiki/Moon', title: 'G' }, { url: 'https://b.example/' }];
  const article = S.wikipediaArticle(list);
  assert.deepEqual([...S.wikiFirst(list, article).map((x) => x.url)], [
    'https://en.wikipedia.org/wiki/Moon',
    'https://a.example/',
    'https://b.example/',
  ]);
  const found = { url: 'https://en.wikipedia.org/wiki/Lisbon', title: 'Lisbon - Wikipedia', content: 'Capital of Portugal' };
  const other = S.wikipediaArticle([found]);
  const out = S.wikiFirst([{ url: 'https://a.example/' }], other, found);
  assert.equal(out[0], found);
  assert.equal(out.length, 2);
  assert.equal(S.wikiFirst(list, null).length, 3);
});

test("save this note's links: deduplicated across notes, capped (NogonKit's SaveLinks twin)", () => {
  const note = (path, urls) => ({ path, title: path, external_links: urls.map((url) => ({ url, text: 't' })) });
  const rows = S.saveLinkRows([
    note('A', ['https://example.com/a', 'https://www.example.com/a/#top', 'ftp://example.com/x', 'mailto:x@y']),
    note('B', ['https://example.com/a?utm_source=x', 'https://example.org/b']),
  ]);
  assert.deepEqual([...rows.map((r) => r.url)], ['https://example.com/a', 'https://example.org/b']);
  assert.deepEqual([...rows.map((r) => r.notePath)], ['A', 'B']);
  const many = note('C', Array.from({ length: 250 }, (_, i) => `https://example.net/${i}`));
  assert.equal(S.saveLinkRows([many]).length, 200);
  assert.equal(S.saveLinkRows([{ path: 'D' }]).length, 0);
  // Another vault's page in Kura is never offered (it would go to Hister).
  const work = note('W', ['https://kura.example/v/work/n/plan', 'https://kura.example/v/work/f/x', 'https://kura.example/n/shared']);
  assert.deepEqual([...S.saveLinkRows([work]).map((r) => r.url)], ['https://kura.example/n/shared']);
});

test("a note's tags offer only labels that exist", () => {
  const labels = ['vintage-tech', 'books', 'Linux'];
  assert.deepEqual([...S.tagLabelCandidates(['type/idea', 'topic/vintage-tech', '#books', 'linux', 'made-up'], labels)], ['vintage-tech', 'books', 'Linux']);
  assert.deepEqual([...S.tagLabelCandidates(['books', 'Books'], labels)], ['books']);
  assert.deepEqual([...S.tagLabelCandidates([], labels)], []);
});

test('the source link: only a plain web address (NogonKit SourceLink twin)', () => {
  assert.equal(S.sourceLink('https://github.com/example/shiori'), 'https://github.com/example/shiori');
  assert.equal(S.sourceLink(' http://git.example/shiori '), 'http://git.example/shiori');
  assert.equal(S.sourceLink(''), '');
  assert.equal(S.sourceLink(undefined), '');
  assert.equal(S.sourceLink('javascript:alert(1)'), '');
  assert.equal(S.sourceLink('ftp://example.com/x'), '');
  assert.equal(S.sourceLink('https://user:pw@example.com/'), '');
  assert.equal(S.sourceLink('https://exa mple.com/'), '');
  assert.equal(S.sourceLink('__SHIORI_SOURCE_URL__'), '');
  assert.equal(S.LICENSE, 'GNU AGPL-3.0-or-later');
});

test('a link to a file is not a page (NogonKit SaveLinks.looksLikeFile twin)', () => {
  assert.equal(S.linkLooksLikeFile('https://archive.boards.example/debian/pool/main/x_1.0+git_armhf.deb'), true);
  assert.equal(S.linkLooksLikeFile('https://example.com/a/paper.PDF'), true);
  assert.equal(S.linkLooksLikeFile('https://example.com/files.tar.gz'), true);
  assert.equal(S.linkLooksLikeFile('https://github.com/mpv-player/mpv/releases/tag/v0.35.1'), false);
  assert.equal(S.linkLooksLikeFile('https://example.com/index.html'), false);
  assert.equal(S.linkLooksLikeFile('https://example.com/v1.2/notes'), false);
  assert.equal(S.linkLooksLikeFile('not a url'), false);
});

test("a note's chip names its vault (NogonKit Notes.vaultChip twin)", () => {
  const vaults = [{ name: 'personal', title: 'Personal', default: true }, { name: 'work', title: 'Work' }];
  assert.deepEqual({ ...S.vaultChip('https://kura.example/n/Projects/Example', vaults) }, { name: 'personal', text: 'Personal vault' });
  assert.deepEqual({ ...S.vaultChip('https://kura.example/v/work/n/X', vaults) }, { name: 'work', text: 'Work vault' });
  assert.deepEqual({ ...S.vaultChip('https://kura.example/v/client/n/X', vaults) }, { name: 'client', text: 'client vault' });
  assert.deepEqual({ ...S.vaultChip('https://kura.example/n/X', []) }, { name: '', text: 'vault' });
});

test("a note's gemini and gopher links are offered, compared conservatively (SaveLinks twin)", () => {
  const note = (path, urls) => ({ path, title: path, external_links: urls.map((url) => ({ url, text: '' })) });
  const rows = S.saveLinkRows([
    note('A', ['gemini://Example.org:1965/log/', 'gopher://hole.example:70/1/users', 'https://example.com/']),
    note('B', ['gemini://example.org/log/', 'gemini://example.org/log', 'GOPHER://HOLE.EXAMPLE/1/users', 'mailto:x@y']),
  ]);
  assert.deepEqual([...rows.map((r) => r.url)], ['gemini://Example.org:1965/log/', 'gopher://hole.example:70/1/users', 'https://example.com/', 'gemini://example.org/log']);
  assert.equal(S.isSmallWebLink('gemini://a/'), true);
  assert.equal(S.isSmallWebLink('https://a/'), false);
  assert.equal(S.smallWebKey('gemini://Example.org:1965/Log/'), 'gemini://example.org/Log/');
  assert.equal(S.smallWebKey('gopher://h:7070/x'), 'gopher://h:7070/x');
});

test("the browser bar's colours follow the theme, as the rooms set them", () => {
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(S.themeColorMetas('night')), [{ content: '#16161e', media: '' }]);
  assert.deepEqual(plain(S.themeColorMetas('day')), [{ content: '#d0d5e3', media: '' }]);
  assert.deepEqual(plain(S.themeColorMetas('system')), [
    { content: '#16161e', media: '(prefers-color-scheme: dark)' },
    { content: '#d0d5e3', media: '(prefers-color-scheme: light)' },
  ]);
  assert.equal(S.themeColorMetas('').length, 2);
});

test("the web app's text sizes round-trip with the rooms' (the `rooms` steps)", () => {
  const rooms = { steps: 'rooms' };
  // Each of the house's five reads back as the one written, both ways.
  for (const [house, size] of [['xsmall', 'xSmall'], ['small', 'small'], ['standard', 'system'], ['large', 'large'], ['xlarge', 'xLarge']]) {
    assert.equal(S.houseSettings(`machiya_textSize=${house}`, rooms).textSize, size, `house ${house}`);
    assert.equal(S.houseValue('textSize', size, 'rooms'), house, `Shiori ${size}`);
    assert.match(S.houseCookie('textSize', size, 'localhost', rooms), new RegExp(`^machiya_textSize=${house};`));
  }
  // Shiori's own steps round to the nearest, and keep themselves.
  assert.equal(S.houseValue('textSize', 'xxxLarge', 'rooms'), 'xlarge');
  assert.equal(S.houseSettings('machiya_textSize=xlarge', { mine: 'xxxLarge', steps: 'rooms' }).textSize, undefined);
  assert.equal(S.houseSettings('machiya_textSize=small', { mine: 'medium', steps: 'rooms' }).textSize, undefined);
  // The search page keeps Apple's (its Large is Apple's default size).
  assert.equal(S.houseValue('textSize', 'large'), 'standard');
  assert.equal(S.houseSettings('machiya_textSize=large').textSize, 'xLarge');
  assert.equal(S.houseValue('theme', 'night'), 'night');
  assert.equal(S.houseValue('resultStyle', 'tint'), '');
});

test("web results you already have: Hister's answer by normalised URL, notes never", () => {
  const m = S.savedLabels([
    { url: 'https://www.example.com/a/', label: 'paper' },
    { url: 'https://example.org/b', label: '' },
    { url: 'https://kura.example/n/Plan', label: 'vault' },
    { url: 'https://example.org/c' },
    null,
  ]);
  assert.equal(m.get(S.normalizeURL('https://example.com/a')), 'paper');
  assert.equal(m.get(S.normalizeURL('https://example.org/b')), '');
  assert.equal(m.get(S.normalizeURL('https://example.org/c')), '');
  assert.equal(m.has(S.normalizeURL('https://kura.example/n/Plan')), false);
  assert.equal(S.savedLabels(undefined).size, 0);
});

test("a preview's dates: the preview's, else the row's; never a bare \"Added\"", () => {
  const f = (s) => `<${s}>`;
  assert.equal(S.previewDates({ added: 10, updated: 20, details: { visits: 3 } }, {}, f), 'Added <10> · updated <20> · 3 visits');
  assert.equal(S.previewDates({ added: 10, updated: 10 }, {}, f), 'Added <10>');
  // A note: Kura's preview has no dates; the row has created and changed.
  assert.equal(S.previewDates({ content: 'x' }, { added: 10, updated: 20 }, f), 'Added <10> · updated <20>');
  // No created date (Kura's `created: null`): only when it changed.
  assert.equal(S.previewDates({ content: 'x' }, { added: 0, updated: 20 }, f), 'Updated <20>');
  assert.equal(S.previewDates({ content: 'x' }, { url: 'u' }, f), '');
  assert.equal(S.previewDates(null, null, f), '');
});

test("the Rooms menu's rows are the rooms': icon, name, role; here not a link; a rule; Settings", () => {
  // A small stand-in for the DOM: what roomLinks builds, as plain objects.
  const node = (tagName) => ({
    tagName: tagName.toUpperCase(), children: [], dataset: {}, attrs: {}, listeners: {}, className: '', href: '', text: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...kids) { for (const k of kids) this.children.push(typeof k === 'string' ? { text: k } : k); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    set textContent(v) { this.text = v; },
  });
  const doc = { createElement: node, createElementNS: (_, t) => node(t) };
  const ctx2 = { URL, URLSearchParams, document: doc };
  ctx2.globalThis = ctx2;
  vm.createContext(ctx2);
  vm.runInContext(source, ctx2);
  const R = ctx2.ShioriSearch;
  const list = R.rooms('konbini=https://k.example/,niwa=https://n.example/,kura=https://ku.example/,hister=https://h.example/,searxng=https://s.example/,machiya=https://m.example/', 'https://shiori.example');
  let opened = 0;
  const rows = R.roomLinks(list, 'shiori', { settings: { href: '#/settings', open: () => opened++ } });
  const shape = Array.from(rows, (r) => (r.tagName === 'HR' ? '—' : `${r.tagName === 'B' ? '*' : ''}${r.children.map((c) => c.text || '').join('|')}`));
  assert.deepEqual(shape, ['*|Shiori|here', '|Konbini|board', '|Niwa|garden', '|Kura|notes', '—', '|Nogon|pages', '|SearXNG|the web', '—', '|Machiya|home', '—', '|Settings']);
  assert.equal(rows[0].attrs['aria-current'], 'page');
  assert.equal(rows[0].href, '', 'the room you are in is not a link');
  assert.equal(rows[1].href, 'https://k.example/');
  assert.equal(rows[1].children[0].className, 'room-icon');
  const settings = rows[rows.length - 1];
  assert.equal(settings.href, '#/settings');
  settings.listeners.click({ preventDefault() {} });
  assert.equal(opened, 1);
  // The house is linked to its status page; without settings, no rule and no row for it.
  assert.equal(rows[8].href, 'https://m.example/');
  assert.equal(R.roomLinks(list, 'shiori').length, 9);
});

test("a search field's buttons: an X that clears it, a magnifier that submits", () => {
  const node = (tagName) => ({
    tagName: tagName.toUpperCase(), children: [], attrs: {}, listeners: {}, className: '', title: '', type: '',
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...kids) { this.children.push(...kids); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  });
  const ctx3 = { URL, URLSearchParams, Event, document: { createElement: node, createElementNS: (_, t) => node(t) } };
  ctx3.globalThis = ctx3;
  vm.createContext(ctx3);
  vm.runInContext(source, ctx3);
  const events = [];
  let focused = 0;
  const input = { value: 'pi', dispatchEvent: (e) => events.push(e.type), focus: () => focused++ };
  let submitted = 0;
  const [clear, go] = ctx3.ShioriSearch.fieldButtons(input, () => submitted++);
  assert.equal(clear.className, 'field-button field-clear');
  assert.equal(go.className, 'field-button field-go');
  assert.equal(clear.type, 'button');
  assert.equal(go.attrs['aria-label'], 'Search');
  go.listeners.click();
  assert.equal(submitted, 1);
  clear.listeners.click();
  assert.equal(input.value, '');
  assert.deepEqual(events, ['input'], 'the field hears it, as if typed');
  assert.equal(focused, 1);
});

test("Hister's token: sent as X-Access-Token only when there is a sound one (NogonToken twins)", () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.equal(S.histerToken('  ABCDEFGHJKLMNPQRSTUVWXYZ23  '), 'ABCDEFGHJKLMNPQRSTUVWXYZ23');
  assert.equal(S.histerToken('short'), '');
  assert.equal(S.histerToken('has a space in it'), '');
  assert.equal(S.histerToken('line\nbreak-token'), '');
  assert.equal(S.histerToken('tökén-with-umlauts'), '');
  assert.equal(S.histerToken('x'.repeat(513)), '');
  assert.equal(S.histerToken(null), '');
  assert.deepEqual(plain(S.histerHeaders('ABCDEFGHJKLMNPQRSTUVWXYZ23', { Accept: 'application/json' })), { Accept: 'application/json', 'X-Access-Token': 'ABCDEFGHJKLMNPQRSTUVWXYZ23' });
  assert.deepEqual(plain(S.histerHeaders('', { Accept: 'application/json' })), { Accept: 'application/json' });
  assert.deepEqual(plain(S.histerHeaders(undefined)), {});
});

test('All spreads your pages and notes evenly among the web results (MixedResults twins)', () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(S.mixCounts(4, 2)), [1, 0, 1, 0]);
  assert.deepEqual(plain(S.mixCounts(2, 6)), [3, 3]);
  assert.deepEqual(plain(S.mixCounts(10, 40)), [4, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
  assert.deepEqual(plain(S.mixCounts(3, 4)), [2, 1, 1]);
  assert.deepEqual(plain(S.mixCounts(3, 0)), [0, 0, 0]);
  assert.deepEqual(plain(S.mixCounts(0, 5)), []);
  assert.equal(S.mixCounts(7, 13).reduce((a, b) => a + b, 0), 13);
  assert.deepEqual(plain(S.alternate(['p1', 'p2', 'p3'], ['n1'])), ['p1', 'n1', 'p2', 'p3']);
  assert.deepEqual(plain(S.alternate([], ['n1', 'n2'])), ['n1', 'n2']);
  // With media: pages, notes and media take turns in that order; whichever are left carry on.
  assert.deepEqual(plain(S.alternate(['p1', 'p2'], ['n1', 'n2', 'n3'], ['m1'])), ['p1', 'n1', 'm1', 'p2', 'n2', 'n3']);
  assert.deepEqual(plain(S.alternate([], [], ['m1', 'm2'])), ['m1', 'm2']);
  assert.deepEqual(plain(S.alternate(['p1'], [], ['m1', 'm2'])), ['p1', 'm1', 'm2']);
  assert.deepEqual(plain(S.alternate()), []);
});

test('the pills: order and visibility from one setting (PillOrder twins)', () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(S.pillSetting(['notes', '-web', 'all'])), ['notes', '-web', 'all']);
  assert.deepEqual(plain(S.pillSetting(['-all', 'pages'])), ['all', 'pages']);
  assert.deepEqual(plain(S.pillSetting(['notes', 'notes'])), []);
  assert.deepEqual(plain(S.pillSetting(['notes', 'bogus'])), []);
  assert.deepEqual(plain(S.pillSetting('notes')), []);
  assert.deepEqual(plain(S.pillSetting([1])), []);
  assert.deepEqual(plain(S.orderPills(['all', 'pages', 'notes', 'web', 'smallweb'], [])), ['all', 'pages', 'notes', 'web', 'smallweb']);
  assert.deepEqual(plain(S.orderPills(['all', 'pages', 'notes', 'web', 'smallweb'], ['notes', '-web', 'all'])), ['notes', 'all', 'pages', 'smallweb']);
  // Up and down among a surface's own pills, past ones it doesn't have.
  const among = ['all', 'pages', 'notes', 'web'];
  assert.deepEqual(plain(S.pillsChanged([], among, 'web', { by: -1 })).slice(0, 4), ['all', 'pages', 'web', 'notes']);
  assert.deepEqual(plain(S.pillsChanged(['all', 'images', 'pages'], among, 'pages', { by: -1 })).slice(0, 3), ['pages', 'images', 'all']);
  assert.deepEqual(plain(S.pillsChanged([], among, 'all', { by: -1 })).slice(0, 2), ['all', 'pages']);
  assert.ok(S.pillsChanged([], among, 'web', { shown: false }).includes('-web'));
  assert.ok(S.pillsChanged([], among, 'all', { shown: false }).includes('all'));
  assert.equal(S.pillsChanged([], among, 'web', { shown: false }).length, S.PILL_KEYS.length);
});

test('the saved-page lookup goes in batches short enough to send (no 414; NogonKit twins)', () => {
  const urls = Array.from({ length: 130 }, (_, i) => `https://code.example.com/project/issues/${1000 + i}?tab=comments&sort=newest-first-${i}`);
  const queries = S.urlLookupQueries(urls);
  assert.ok(queries.length > 1);
  for (const q of queries) {
    assert.ok(q.length <= S.LOOKUP_MAX, q.length);
    // The request as the pages send it, under 4 KB (nginx refuses past its 8 KB request line).
    const line = `/search?format=json&query=${encodeURIComponent(JSON.stringify({ text: S.histerText(q), limit: 100 }))}`;
    assert.ok(line.length < 4096, line.length);
  }
  // Every URL is asked, with its other form beside it in the same batch.
  for (const u of urls) assert.ok(queries.some((q) => q.includes(`(${u}|${u}/`) || q.includes(`|${u}|${u}/`)), u);
  // A URL too long alone is left out; ( ) | stay out as before; nothing: no query.
  assert.deepEqual(Array.from(S.urlLookupQueries(['https://a.example/' + 'x'.repeat(2100), 'https://b.example/'])), ['url:(https://b.example/|https://b.example)']);
  assert.deepEqual(Array.from(S.urlLookupQueries(['https://w.example/a_(b)'])), []);
  assert.deepEqual(Array.from(S.urlLookupQueries([])), []);
  assert.deepEqual(Array.from(S.urlLookupQueries(['https://a.example/x', 'https://b.example/'], 2000)), ['url:(https://a.example/x|https://a.example/x/|https://b.example/|https://b.example)']);
});

test('the hosted pages: where to sign in, what an answer asks, and no loop', () => {
  const stamped = 'hister=https://hister.example.ts.net/,kura=https://kura.example.ts.net/';
  const back = 'https://shiori.example.ts.net/#/search?q=a b';
  assert.equal(S.histerSignInURL(stamped, 'https://shiori.example.ts.net/', back),
    'https://hister.example.ts.net/machiya/signin?return=https%3A%2F%2Fshiori.example.ts.net%2F%23%2Fsearch%3Fq%3Da+b');
  assert.equal(S.histerSignInURL('kura=https://kura.example.ts.net/', 'https://shiori.example.ts.net/', back), '');
  assert.equal(S.histerSignInURL('hister=http://hister.lan/', '', back), '');
  assert.equal(S.histerSignInURL('__SHIORI_ROOMS__', '', back), '');
  assert.equal(S.histerSessionsURL(stamped, ''), 'https://hister.example.ts.net/machiya/sessions');
  // A room's 401: on Hister's sign-in, this host's sign-in and back; else the room's own.
  assert.equal(S.roomSignInURL(true, 'https://kura.example.ts.net/', stamped, 'https://shiori.example.ts.net/', back),
    'https://hister.example.ts.net/machiya/signin?return=https%3A%2F%2Fshiori.example.ts.net%2F%23%2Fsearch%3Fq%3Da+b');
  assert.equal(S.roomSignInURL(false, 'https://kura.example.ts.net/', stamped, 'https://shiori.example.ts.net/', back), 'https://kura.example.ts.net/signin');
  assert.equal(S.roomSignInURL(true, 'https://kura.example.ts.net/', '__SHIORI_ROOMS__', '', back), 'https://kura.example.ts.net/signin');
  assert.equal(S.roomSignInURL(false, '', stamped, '', back), '');
  assert.equal(S.signInAsked(401), 'signin');
  assert.equal(S.signInAsked(403), 'signin');
  assert.equal(S.signInAsked(500), 'unavailable');
  assert.equal(S.signInAsked(404), '');
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(S.signInDue(storage, 100_000), true);
  assert.equal(S.signInDue(storage, 110_000), false);
  assert.equal(S.signInDue(storage, 131_000), true);
  assert.equal(S.signInDue({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }, 1_000_000), true);
});

test("who Hister says is signed in, from /api/profile, never from a bare 200", () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(S.histerAccount(200, { user_id: 1, username: 'alex', is_admin: true })), { state: 'in', name: 'alex' });
  assert.deepEqual(plain(S.histerAccount(200, null)), { state: 'none' });
  assert.deepEqual(plain(S.histerAccount(200, {})), { state: 'none' });
  assert.deepEqual(plain(S.histerAccount(200, { username: '' })), { state: 'none' });
  assert.deepEqual(plain(S.histerAccount(403, null)), { state: 'out' });
  assert.deepEqual(plain(S.histerAccount(401, null)), { state: 'out' });
  assert.deepEqual(plain(S.histerAccount(502, null)), { state: 'none' });
  assert.equal(S.histerAccount(200, { username: 'x'.repeat(100) }).name.length, 64);
});

test('Code: its own pill, never anywhere else, filters as metadata terms (CodeDocs twins)', () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  // Every other query leaves code out; the Code pill's keeps it, and the other exclusions.
  assert.equal(S.histerText('kura'), '(kura|kura*) -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code');
  assert.equal(S.histerText(S.codeQuery('tag page')), 'metadata.source:code tag (page|page*) -label:vault -metadata.source:vault -type:local -type:remote');
  assert.equal(S.histerText(S.histerText('x')), S.histerText('x'));
  assert.equal(S.typedQuery(S.histerText('kura')), 'kura');
  // Filters before the words, so the last word stays a prefix.
  assert.equal(S.codeQuery(''), 'metadata.source:code *');
  assert.equal(S.codeQuery('fix', { kind: 'pr', open: true }), 'metadata.source:code metadata.code_kind:pr metadata.code_state:open fix');
  assert.equal(S.codeQuery('', { kind: 'docs' }), 'metadata.source:code metadata.code_kind:(readme|doc) *');
  assert.equal(S.codeQuery('', { kind: 'bogus', host: 'Git Hub' }), 'metadata.source:code *');
  assert.equal(S.codeQuery('x', { host: 'forgejo', repo: 'Machiya-Kobo/Kura', private: true }),
    'metadata.source:code metadata.code_host:forgejo metadata.code_repo:machiya_kobo__kura metadata.code_private:true x');
  assert.equal(S.codeRepoKey('machiya-kobo/kura'), 'machiya_kobo__kura');
  // A row's facts from its metadata; private is the string "true".
  const doc = { url: 'https://github.example/o/r/pull/3', metadata: { source: 'code', code_kind: 'pr', code_host: 'github', code_repo: 'o__r', code_repo_name: 'o/r', code_state: 'merged', code_private: 'true', code_number: 3 } };
  assert.deepEqual(plain(S.codeInfo(doc)), { kind: 'pr', host: 'github', repo: 'o__r', repoName: 'o/r', state: 'merged', private: true, number: '3', tag: '', path: '' });
  assert.equal(S.codeInfo({ url: 'https://a.example/', metadata: { source: 'shiori' } }), null);
  assert.equal(S.codeInfo({ url: 'https://a.example/' }), null);
  assert.equal(S.codeNotePath('machiya-kobo/kura'), 'Repos/kura.git.md');
  assert.equal(S.codeNotePath('o/a b'), '');
  assert.equal(S.codeNotePath('../x'), 'Repos/x.git.md'); // the last segment only
  // @code is no collection, as @notes isn't; the pill is in the order setting, after Files.
  assert.deepEqual(Object.keys(S.collectionAliases({ '@code': 'metadata.source:code', '@lanterns': 'label:(a|b)' })), ['@lanterns']);
  assert.deepEqual(plain(S.PILL_KEYS.slice(-4)), ['files', 'code', 'media', 'opened']);
});

test('code never folds by site (one forge holds every repo)', () => {
  const code = (n) => ({ url: `https://github.example.com/o/r/issues/${n}`, metadata: { source: 'code', code_kind: 'issue' } });
  const items = S.siteRuns([code(1), code(2), code(3), code(4)]);
  assert.equal(items.length, 4);
  assert.ok(items.every((i) => i.page));
});

test("code rows name their forge (CodeDocs twins)", () => {
  assert.equal(S.codeHostName('forgejo'), 'Forgejo');
  assert.equal(S.codeHostName('github'), 'GitHub');
  assert.equal(S.codeHostName('gitea'), 'gitea');
  assert.deepEqual(Array.from(S.CODE_HOSTS, ([k]) => k), ['forgejo', 'github']);
  assert.equal(S.codeQuery('', { host: 'github' }), 'metadata.source:code metadata.code_host:github *');
});

// The same cases as ElsewhereTests.swift.
test('a web page elsewhere: archives, and the front ends the build names (Elsewhere twins)', () => {
  const instances = S.frontendInstances('redlib=https://redlib.example.ts.net/, invidious=https://invidious.example.ts.net,breezewiki=https://bw.example.ts.net/,libmedium=https://libmedium.example.ts.net/,unknown=https://x.example/,nitter=ftp://n.example/');
  assert.deepEqual(Array.from(instances, (i) => i.frontend.key), ['redlib', 'invidious', 'breezewiki', 'libmedium']);
  assert.equal(S.frontendInstances('').length, 0);
  const links = (url) => Array.from(S.frontendLinks(url, instances), (l) => `${l.name} ${l.url}`);
  assert.deepEqual(links('https://www.reddit.com/r/raspberry_pi/comments/abc/a_title/?sort=new'), ['Redlib https://redlib.example.ts.net/r/raspberry_pi/comments/abc/a_title/?sort=new']);
  assert.deepEqual(links('https://old.reddit.com/r/unix/'), ['Redlib https://redlib.example.ts.net/r/unix/']);
  assert.deepEqual(links('https://redd.it/abc123'), ['Redlib https://redlib.example.ts.net/comments/abc123']);
  assert.deepEqual(links('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42'), ['Invidious https://invidious.example.ts.net/watch?v=dQw4w9WgXcQ&t=42']);
  assert.deepEqual(links('https://youtu.be/dQw4w9WgXcQ?t=42'), ['Invidious https://invidious.example.ts.net/watch?v=dQw4w9WgXcQ&t=42']);
  assert.deepEqual(links('https://www.youtube.com/shorts/abcDEF'), ['Invidious https://invidious.example.ts.net/watch?v=abcDEF']);
  assert.deepEqual(links('https://www.youtube.com/@channel/videos'), ['Invidious https://invidious.example.ts.net/@channel/videos']);
  assert.deepEqual(links('https://zelda.fandom.com/wiki/Link'), ['BreezeWiki https://bw.example.ts.net/zelda/wiki/Link']);
  assert.deepEqual(links('https://www.fandom.com/'), []);
  assert.deepEqual(links('https://medium.com/@someone/a-post-123abc'), ['LibMedium https://libmedium.example.ts.net/@someone/a-post-123abc']);
  assert.deepEqual(links('https://a.example/r/unix/'), []);
  assert.deepEqual(links('https://reddit.com.evil.example/r/x'), []);
  assert.deepEqual(links('https://x.com/someone'), []);
  assert.equal(S.frontendLinks('https://www.reddit.com/r/x', []).length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(S.elsewhereLinks('https://a.example/x?y=1', []))), [
    { name: 'Archive.org', url: 'https://web.archive.org/web/https://a.example/x?y=1' },
    { name: 'Archive.is', url: 'https://archive.is/newest/https://a.example/x?y=1' },
  ]);
  assert.equal(S.elsewhereLinks('gemini://a.example/', instances).length, 0);
  // A front end's page opens on its own site too (ElsewhereTests' aFrontEndPageOpensOnItsOwnSiteToo).
  const original = (url) => { const o = S.originalLink(url, instances); return o ? `${o.site} ${o.url}` : null; };
  assert.equal(original('https://redlib.example.ts.net/r/unix/comments/abc/a_title/?sort=new'), 'Reddit https://www.reddit.com/r/unix/comments/abc/a_title/?sort=new');
  assert.equal(original('https://invidious.example.ts.net/watch?v=dQw4w9WgXcQ&t=42'), 'YouTube https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42');
  assert.equal(original('https://bw.example.ts.net/zelda/wiki/Link'), 'Fandom https://zelda.fandom.com/wiki/Link');
  assert.equal(original('https://libmedium.example.ts.net/@someone/a-post-123abc'), 'Medium https://medium.com/@someone/a-post-123abc');
  assert.equal(original('https://www.reddit.com/r/unix/'), null);
  assert.equal(original('https://redlib.example.ts.net.evil.example/r/unix/'), null);
  assert.equal(original('https://bw.example.ts.net/'), null);
  // Its archives are of the original, which they can reach.
  assert.deepEqual(JSON.parse(JSON.stringify(S.elsewhereLinks('https://redlib.example.ts.net/r/unix/', instances))), [
    { name: 'Original', site: 'Reddit', url: 'https://www.reddit.com/r/unix/' },
    { name: 'Archive.org', url: 'https://web.archive.org/web/https://www.reddit.com/r/unix/' },
    { name: 'Archive.is', url: 'https://archive.is/newest/https://www.reddit.com/r/unix/' },
  ]);
});

test("an image result's Open Image link is the picture's own address, out of SearXNG's proxy", () => {
  const proxied = 'https://searx.example/image_proxy?url=' + encodeURIComponent('https://img.example/a/pi.jpg?hash=1') + '&h=abc';
  assert.equal(S.originalImage(proxied), 'https://img.example/a/pi.jpg?hash=1');
  assert.equal(S.originalImage('https://img.example/b.png'), 'https://img.example/b.png');
  // SearXNG's proxy is /image since its 2026-10 release.
  assert.equal(S.originalImage(proxied.replace('/image_proxy?', '/image?')), 'https://img.example/a/pi.jpg?hash=1');
  for (const bad of ['https://searx.example/image_proxy?h=abc', 'https://searx.example/image_proxy?url=javascript:alert(1)',
    'data:image/png;base64,AAAA', '', null]) {
    assert.equal(S.originalImage(bad), '', String(bad));
  }
});

// The same cases as SearxTests.swift's imageProxyPaths.
test("SearXNG's image proxy is /image, or /image_proxy before its 2026-10 release", () => {
  for (const yes of ['/image', '/image_proxy', '/searx/image', '/searx/image_proxy']) assert.equal(S.isImageProxy(yes), true, yes);
  for (const no of ['/images', '/image/x', '/search', '/my_image', '/', '']) assert.equal(S.isImageProxy(no), false, no);
});

// The same cases as SafeHrefTests.swift.
test('a stored address becomes a link only when it is the web (SafeHref twins)', () => {
  assert.equal(S.safeHref('https://a.example/x?y=1'), 'https://a.example/x?y=1');
  assert.equal(S.safeHref('http://a.example'), 'http://a.example/');
  for (const bad of ['javascript://example.com/%0Aalert(document.domain)', 'JavaScript:alert(1)', ' \tjava\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///etc/passwd', 'obsidian://open?vault=x', '', '   ', null, 42, 'not a url']) {
    assert.equal(S.safeHref(bad), '', String(bad));
  }
  const page = 'https://search.example/?q=x';
  assert.equal(S.linkHref('obsidian://open?vault=v&file=a', page), 'obsidian://open?vault=v&file=a');
  assert.equal(S.linkHref('gemini://g.example/', page), 'gemini://g.example/');
  assert.equal(S.linkHref('?q=y&p=2', page), 'https://search.example/?q=y&p=2');
  assert.equal(S.linkHref('#settings', page), 'https://search.example/?q=x#settings');
  assert.equal(S.linkHref('search.html?q=z', 'safari-web-extension://abc/search.html'), 'safari-web-extension://abc/search.html?q=z');
  assert.equal(S.linkHref('safari-web-extension://other/search.html', 'safari-web-extension://abc/search.html'), '');
  for (const bad of ['javascript://example.com/%0Aalert(1)', 'data:text/html,x', 'file:///etc/passwd', ' java\tscript:alert(1)']) {
    assert.equal(S.linkHref(bad, page), '', bad);
  }
});

test("Hister's token goes only with redirect: 'error' (S.histerFetchOptions)", () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const T = 'ABCDEFGHJKLMNPQRSTUVWXYZ23';
  assert.deepEqual(plain(S.histerFetchOptions(T, { method: 'POST', headers: { Accept: 'application/json' } })),
    { method: 'POST', headers: { Accept: 'application/json', 'X-Access-Token': T }, redirect: 'error' });
  assert.deepEqual(plain(S.histerFetchOptions('', { headers: { Accept: 'application/json' } })), { headers: { Accept: 'application/json' } });
  assert.deepEqual(plain(S.histerFetchOptions('not a token')), {});
});

test("a page's own Settings keep only what SharedSettings.apply would, and never an address", () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const swift = readFileSync(new URL('../Shared/Settings/SharedSettings.swift', import.meta.url), 'utf8');
  const keyName = (k) => k.trim().replace(/^Key\./, '');
  const flags = swift.match(/static let flagKeys = \[([^\]]*)\]/)[1].split(',').map(keyName).filter(Boolean);
  assert.deepEqual(Array.from(S.PAGE_FLAG_KEYS), flags);
  for (const [key, list] of [['resultStyle', 'resultStyles'], ['smallWebOpen', 'smallWebOpens'], ['pillRow', 'pillRows'], ['palette', 'palettes'], ['textSize', 'textSizes']]) {
    const values = [...swift.match(new RegExp(`static let ${list} = \\[([^\\]]*)\\]`))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(Array.from(S.PAGE_CHOICES[key]), values, key);
  }
  assert.deepEqual(plain(S.pageSettings({
    theme: 'day', showInfobox: false, histerCount: 10, pills: ['all', '-web'], obsidianVault: 'Sample',
    niwaURL: 'https://evil.example/', searxngURL: 'https://evil.example/', aiEnabled: true, histerCount2: 1, palette: 'nope', textSize: 'huge',
  })), { showInfobox: false, histerCount: 10, theme: 'day', obsidianVault: 'Sample', pills: ['all', '-web'] });
  assert.deepEqual(plain(S.pageSettings(null)), {});
});

// The same cases as CodeDocsTests' aDanglingQuoteIsClosed.
test('a dangling quote is closed before the exclusions go on (SearchText twins)', () => {
  const suffix = ' -label:vault -metadata.source:vault -type:local -type:remote -metadata.source:code';
  assert.equal(S.histerText('raspberry "pi'), 'raspberry "pi"' + suffix);
  assert.equal(S.histerText('"raspberry pi" zero'), '"raspberry pi" (zero|zero*)' + suffix);
  assert.equal(S.histerText('"'), '""' + suffix);
});

test("pull to refresh: the rooms' gesture, step by step (S.pullStep)", () => {
  const run = (events) => events.reduce((s, e) => S.pullStep(s, e), S.PULL_IDLE);
  const start = { type: 'start', ok: true, x: 100, y: 100 };
  const move = (dx, dy, ok = true) => ({ type: 'move', ok, x: 100 + dx, y: 100 + dy });
  // Down past the threshold and let go: reload.
  assert.equal(run([start, move(0, 30), move(2, 140), { type: 'end' }]).phase, 'reload');
  // Not far enough: back to idle.
  assert.equal(run([start, move(0, 60), { type: 'end' }]).phase, 'idle');
  // Within the dead zone it waits; the travel is 0.6x the finger past it, capped.
  assert.equal(run([start, move(3, 8)]).phase, 'armed');
  assert.equal(run([start, move(0, 60)]).d, 30);
  // Past ready it gets harder to pull, and never goes past max.
  const far = run([start, move(0, 400)]).d;
  assert.ok(far > S.PULL.threshold && far < S.PULL.max, String(far));
  assert.ok(run([start, move(0, 5000)]).d <= S.PULL.max);
  assert.ok(run([start, move(0, 300)]).d - run([start, move(0, 250)]).d < 0.6 * 50, 'stiffer past ready');
  // A release past ready rests at hold while it reloads.
  assert.deepEqual(JSON.parse(JSON.stringify(run([start, move(0, 30), move(0, 200), { type: 'end' }]))), { phase: 'reload', d: S.PULL.hold });
  // Sideways or upward first: off until the finger lifts.
  assert.equal(run([start, move(40, 20)]).phase, 'off');
  assert.equal(run([start, move(0, -30), move(0, 200), { type: 'end' }]).phase, 'idle');
  // Not ok at the start (scrolled, a menu open, two fingers), or later: never.
  assert.equal(run([{ ...start, ok: false }, move(0, 200), { type: 'end' }]).phase, 'idle');
  assert.equal(run([start, move(0, 100), move(0, 200, false), { type: 'end' }]).phase, 'idle');
  // A cancelled touch: idle. Once reloading, it stays.
  assert.equal(run([start, move(0, 200), { type: 'cancel' }]).phase, 'idle');
  assert.equal(S.pullStep({ phase: 'reload', d: 70 }, start).phase, 'reload');
});

test('New Items counts only results newer than the top (NewItemsTests, the twin)', () => {
  const doc = (path, minutesAgo) => ({ url: `https://example.com/${path}`, updated: 1_800_000_000 - minutesAgo * 60 });
  const shown = [doc('a', 10), doc('b', 20)];
  const seen = new Set(shown.map((d) => d.url));
  const top = Math.max(...shown.map((d) => d.updated));
  // c and d are older ones All held back (or an import added below the top); e is new.
  assert.equal(S.newItemsCount([doc('e', 1), doc('a', 10), doc('b', 20), doc('c', 30), doc('d', 40)], seen, top), 1);
  assert.equal(S.newItemsCount([doc('a', 10), doc('b', 20), doc('c', 30)], seen, top), 0);
  assert.equal(S.newItemsCount([doc('a', 1), doc('b', 2)], new Set(), 0), 2);
});

test('New Items asks less often while nothing changes (NewItemsTests, the twin)', () => {
  const o = { first: 60, most: 600 };
  assert.equal(S.newItemsWait(60, false, o), 120);
  assert.equal(S.newItemsWait(480, false, o), 600);
  assert.equal(S.newItemsWait(600, false, o), 600);
  assert.equal(S.newItemsWait(600, true, o), 60);
  assert.equal(S.newItemsWait(10, false, o), 120);
});

// Notes from Kura or from Hister: the twins' shared cases.
const notesCases = JSON.parse(readFileSync(fileURLToPath(new URL('./notes-source-cases.json', import.meta.url)), 'utf8'));

test('notes come from the chosen source, else Kura when one is set up', () => {
  for (const c of notesCases.source) assert.equal(S.notesSource(c.choice, c.kura), c.want, JSON.stringify(c));
});

test("Hister's query for notes: the words, the last a prefix, and label:vault", () => {
  for (const c of notesCases.text) assert.equal(S.histerNotesText(c.q), c.want, JSON.stringify(c.q));
});

test("only the default vault's notes are shown from Hister", () => {
  for (const c of notesCases.keep) assert.equal(S.histerNoteShown(c.url), c.keep, c.url);
});

test("Hister's notes in Kura's shape, other vaults dropped", () => {
  const got = S.histerNoteDocuments(notesCases.documents.reply);
  const want = notesCases.documents.want;
  assert.equal(got.total, want.total);
  assert.deepEqual(
    got.documents.map((d) => ({ url: d.url, title: d.title, text: d.text, path: d.path, added: d.added, updated: d.updated, tags: [...d.metadata.tags] })),
    want.documents,
  );
  assert.ok(got.documents.every((d) => d.label === 'vault' && d.vault === ''));
  assert.equal(JSON.stringify(S.histerNoteDocuments(null)), JSON.stringify({ total: 0, documents: [] }));
});

// The web engines that didn't answer: the twins' shared cases.
const engineCases = JSON.parse(readFileSync(fileURLToPath(new URL('./engine-health-cases.json', import.meta.url)), 'utf8'));

test("the web engines that didn't answer, and the line that says so", () => {
  for (const c of engineCases.cases) {
    const names = S.unansweredEngines(c.reply);
    assert.deepEqual([...names], c.names, JSON.stringify(c.reply));
    assert.equal(S.engineHealthLine(names), c.line, JSON.stringify(c.reply));
  }
  assert.deepEqual([...S.unansweredEngines(null)], []);
});

test('Open in Hister: the rooms\' Hister on a hosted page, never back to the page itself', () => {
  assert.equal(S.histerUIBase('hister=https://hister.example', 'https://search.example/', 'https://search.example'), 'https://hister.example/');
  assert.equal(S.histerUIBase('__SHIORI_ROOMS__', 'https://search.example/', 'https://search.example'), '');
  assert.equal(S.histerUIBase('__SHIORI_ROOMS__', 'https://hister.example/', 'safari-web-extension://x'), 'https://hister.example/');
  assert.equal(S.histerUIBase('', 'https://hister.example', ''), 'https://hister.example/');
  assert.equal(S.histerUIBase('', '', ''), '');
});

const openedFirstCases = JSON.parse(readFileSync(fileURLToPath(new URL('./opened-first-cases.json', import.meta.url)), 'utf8'));

test('a page you opened stays in its search, first and once', () => {
  for (const c of openedFirstCases.cases) {
    const got = S.openedFirst(c.history, c.documents, (u) => !c.skip.includes(u));
    assert.deepEqual(Array.from(got, (d) => d.url), c.want, c.name);
    const lifted = new Set(c.history.map((h) => h.url));
    for (const d of got) assert.equal(!!d.opened, lifted.has(d.url) && !c.documents.some((x) => x.url === d.url && !lifted.has(x.url)), c.name);
  }
});

const sameItemCases = JSON.parse(readFileSync(fileURLToPath(new URL('./same-item-cases.json', import.meta.url)), 'utf8'));

test('one item under several addresses: one key, listed once, your page in the web\'s place', () => {
  for (const c of sameItemCases.keys) assert.equal(S.itemKey(c.a) === S.itemKey(c.b), c.same, c.name);
  for (const c of sameItemCases.unique) {
    const items = c.urls.map((url, i) => ({ url, i }));
    assert.deepEqual(Array.from(S.uniqueItems(items), (d) => d.i), c.want, c.name);
  }
  // A page's seen keys carry over to the next.
  const seen = new Set();
  S.uniqueItems([{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }], seen);
  assert.equal(S.uniqueItems([{ url: 'https://youtu.be/dQw4w9WgXcQ' }], seen).length, 0);
  for (const c of sameItemCases.fold) {
    const got = S.foldMine(c.web, c.mine);
    assert.deepEqual(Array.from(got.rows, (r) => [r.web, r.mine]), c.rows, c.name);
    assert.deepEqual(Array.from(got.rest), c.rest, c.name);
  }
});

test('layoutScale: off the Mac a wide window widens the two columns, up to the Mac zoom\'s 1.2', () => {
  assert.equal(S.layoutScale(1100), 1, 'no room past the columns');
  assert.equal(S.layoutScale(1344), 1, 'exactly the columns and the margins');
  assert.equal(S.layoutScale(1440), 1.08);
  assert.equal(S.layoutScale(1920), 1.2, 'capped at the Mac\'s');
  assert.equal(S.layoutScale(3840), 1.2);
  assert.equal(S.layoutScale(1920, 20), 1.18, 'a larger root font needs more room');
  assert.equal(S.layoutScale(NaN), 1);
});

test("Images, Videos and News narrow and reorder what SearXNG sent, in place", () => {
  const img = (n, resolution, img_format = '', img_src = '') => ({ url: `https://i${n}.example/`, resolution, img_format, img_src });
  assert.deepEqual({ ...S.imageSize({ resolution: '1920 x 1080' }) }, { w: 1920, h: 1080 });
  assert.deepEqual({ ...S.imageSize({ img_format: 'JPEG 800×600' }) }, { w: 800, h: 600 });
  assert.equal(S.imageSize({}), null);
  assert.equal(S.webValue('size', img(1, '1920 x 1080')), 'large');
  assert.equal(S.webValue('size', img(1, '800 x 600')), 'medium');
  assert.equal(S.webValue('size', img(1, '300 x 200')), 'small');
  assert.equal(S.webValue('shape', img(1, '1080 x 1920')), 'tall');
  assert.equal(S.webValue('shape', img(1, '500 x 500')), 'square');
  assert.equal(S.webValue('format', img(1, '', 'png')), 'png');
  assert.equal(S.webValue('format', img(1, '', '', 'https://x.example/a.JPG?s=1')), 'jpeg');
  assert.equal(S.webValue('size', img(1, '')), '', 'unknown stays unknown');
  assert.equal(S.lengthSeconds('3:45'), 225);
  assert.equal(S.lengthSeconds('1:02:10'), 3730);
  assert.equal(S.lengthSeconds(90), 90);
  assert.equal(S.lengthSeconds('None'), null);
  assert.equal(S.webValue('length', { length: '3:59' }), 'short');
  assert.equal(S.webValue('length', { length: '12:00' }), 'medium');
  assert.equal(S.webValue('length', { length: '1:00:00' }), 'long');
  assert.equal(S.webValue('source', { url: 'https://www.youtube.com/watch?v=1' }), 'youtube.com');

  const images = [img(1, '300 x 300', 'png'), img(2, '4000 x 3000', 'jpeg'), img(3, '', 'jpeg'), img(4, '1920 x 1080', 'png')];
  const none = S.webChoices('images', new URLSearchParams(''));
  assert.equal(none.order, '');
  assert.deepEqual(S.webNarrow('images', images, none).map((r) => r.url), images.map((r) => r.url), 'no choice: SearXNG\'s order');
  const largest = S.webNarrow('images', images, { ...none, order: 'largest' }).map((r) => r.url);
  assert.deepEqual(largest, ['https://i2.example/', 'https://i4.example/', 'https://i1.example/', 'https://i3.example/'], 'unknown size last');
  const large = S.webChoices('images', new URLSearchParams('ws=large&wo=bogus'));
  assert.equal(large.order, '', 'an order the tab lacks is ignored');
  assert.deepEqual(S.webNarrow('images', images, large).map((r) => r.url), ['https://i2.example/', 'https://i4.example/']);
  assert.equal(S.webChoiceKey('order'), 'wo');
  assert.equal(S.webChoiceKey('size'), 'ws');

  const row = S.webChoiceRow('images', images, large);
  assert.deepEqual([...row.map((s) => s.key)], ['order', 'size', 'format'], 'shape: every known one is the same');
  const size = row.find((s) => s.key === 'size');
  assert.deepEqual([...size.choices.map(([v]) => v)], ['', 'large', 'small']);
  assert.equal(size.choices[1][1], 'Large · 2');
  // Format's counts follow the size chosen: both large ones.
  assert.deepEqual([...row.find((s) => s.key === 'format').choices.map(([, l]) => l)], ['Any Format', 'JPEG · 1', 'PNG · 1']);

  const videos = [{ url: 'https://youtube.com/1', length: '0:45', publishedDate: '2026-01-01' }, { url: 'https://vimeo.com/2', length: '30:00', publishedDate: '2026-03-01' }, { url: 'https://youtube.com/3' }];
  const vrow = S.webChoiceRow('videos', videos, S.webChoices('videos', new URLSearchParams('')));
  assert.deepEqual([...vrow.find((s) => s.key === 'order').choices.map(([v]) => v)], ['', 'newest', 'shortest', 'longest']);
  assert.deepEqual([...vrow.find((s) => s.key === 'source').choices.map(([, l]) => l)], ['All Sources', 'youtube.com · 2', 'vimeo.com · 1']);
  assert.deepEqual(S.webNarrow('videos', videos, { order: 'newest' }).map((r) => r.url), ['https://vimeo.com/2', 'https://youtube.com/1', 'https://youtube.com/3']);
  assert.deepEqual(S.webNarrow('videos', videos, { order: 'longest' }).map((r) => r.url), ['https://vimeo.com/2', 'https://youtube.com/1', 'https://youtube.com/3']);
  assert.deepEqual([...S.webChoiceRow('general', videos, {})], [], 'All and Web have no row of their own');
});

test("Images, Videos and News choices, on scripts/web-choices-cases.json (NogonKit's WebChoices runs them too)", () => {
  const data = JSON.parse(readFileSync(fileURLToPath(new URL('./web-choices-cases.json', import.meta.url)), 'utf8'));
  const plain = (x) => JSON.parse(JSON.stringify(x));
  for (const [input, out] of data.lengths) assert.equal(S.lengthSeconds(input), out, `lengthSeconds(${JSON.stringify(input)})`);
  for (const [resolution, img_format, out] of data.sizes) assert.deepEqual(plain(S.imageSize({ resolution, img_format })), out, resolution || img_format);
  for (const [r, key, out] of data.values) assert.equal(S.webValue(key, r), out, `${key} of ${r.url}`);
  for (const [key, out] of data.keys) assert.equal(S.webChoiceKey(key), out);
  assert.ok(data.cases.length > 10);
  for (const c of data.cases) {
    const choices = S.webChoices(c.cat, new URLSearchParams(c.params));
    assert.deepEqual(plain(choices), c.choices, `${c.cat} ${c.params} choices`);
    assert.deepEqual(plain(S.webNarrow(c.cat, c.results, choices).map((r) => r.url)), c.narrow, `${c.cat} ${c.params} narrow`);
    assert.deepEqual(plain(S.webChoiceRow(c.cat, c.results, choices)), c.row, `${c.cat} ${c.params} row`);
  }
  for (const [choice, level] of data.safeSearch) assert.equal(S.safeSearchLevel(choice), level, `safeSearchLevel(${choice})`);
  assert.equal(S.ANIMATED_ENGINES, data.animated.engines);
  assert.equal(S.ANIMATED_KEY, data.animated.key);
  for (const [q, out] of data.animated.queries) assert.equal(S.animatedQuery(q), out, `animatedQuery(${q})`);
  for (const f of data.animated.files) {
    assert.equal(S.downloadName(f.result), f.name, `downloadName(${f.result.title})`);
    assert.equal(S.isAnimated(f.result), f.animated, `isAnimated(${f.result.title})`);
  }
  for (const [q, out] of data.phrases.quoted) assert.deepEqual(plain(S.quotedPhrases(q)), out, q);
  for (const c of data.phrases.first) assert.deepEqual(plain(S.phrasesFirst(c.q, c.results).map((r) => r.url)), c.order, c.q);
  const nicks = data.phrases.first[0];
  assert.equal(S.phrasesFirst(nicks.q, nicks.results).at(-2).url, 'https://a.example/nicks', 'the other Stevie goes after every picture naming the phrase');
  assert.equal(S.phrasesFirst('no quotes', nicks.results), nicks.results, 'no quotes: as they came');
});

test('Save Web Results You Open: only a gateway that never replaces a held page, only web pages', () => {
  assert.equal(S.webSaveReady({ hister: { enabled: true, only_new: true } }), true);
  assert.equal(S.webSaveReady({ hister: { enabled: true } }), false);
  assert.equal(S.webSaveReady({ hister: { enabled: false, only_new: true } }), false);
  assert.equal(S.webSaveReady(null), false);
  // smallweb 0.5.0 names it `nogon` beside `hister`; the new name wins.
  assert.equal(S.webSaveReady({ nogon: { enabled: true, only_new: true } }), true);
  assert.equal(S.webSaveReady({ nogon: { enabled: false }, hister: { enabled: true, only_new: true } }), false);
  assert.deepEqual(JSON.parse(JSON.stringify(S.webSaveBody('https://example.com/a', 'A &amp; B', ' penne '))),
    { url: 'https://example.com/a', only_new: true, via: 'web-result', title: 'A & B', query: 'penne' });
  assert.deepEqual(JSON.parse(JSON.stringify(S.webSaveBody('https://example.com/a', '', ''))),
    { url: 'https://example.com/a', only_new: true, via: 'web-result' });
  assert.equal(S.webSaveBody('gemini://capsule.example/', 'x', 'q'), null);
  assert.equal(S.webSaveBody('javascript:alert(1)', 'x', 'q'), null);
  assert.equal(S.webSaveBody('https://kura.example.ts.net/v/work/n/plan', 'x', 'q'), null);
  assert.equal(S.webSaveBody('https://example.com/a', 'x', 'q'.repeat(300)).query.length, 200);
});

test('sites through their front ends: where a page goes, and what stays', () => {
  const redirects = S.frontendInstances('redlib=https://redlib.example.ts.net/,breezewiki=https://bw.example.ts.net/');

  const go = (url, type) => S.frontendRedirect(url, redirects, type);
  assert.equal(go('https://www.reddit.com/r/unix/comments/abc/title/?utm_source=share&utm_term=1'),
    'https://redlib.example.ts.net/r/unix/comments/abc/title/?utm_source=share&utm_term=1');
  assert.equal(go('https://old.reddit.com/r/unix/', 'navigate'), 'https://redlib.example.ts.net/r/unix/');
  assert.equal(go('https://redd.it/abc', 'reload'), 'https://redlib.example.ts.net/comments/abc');
  assert.equal(go('https://minecraft.fandom.com/wiki/Creeper'), 'https://bw.example.ts.net/minecraft/wiki/Creeper');
  // Back and Forward, a visit marked to stay, and what Redlib can't show stay on the site.
  assert.equal(go('https://www.reddit.com/r/unix/', 'back_forward'), null);
  assert.equal(go('https://www.reddit.com/r/unix/#shiori-stay'), null);
  for (const path of ['/login', '/settings/account', '/submit', '/media?url=x', '/message/inbox', '/api/v1/me']) {
    assert.equal(go('https://www.reddit.com' + path), null, path);
  }
  assert.equal(go('https://www.reddit.com/r/settings/'), 'https://redlib.example.ts.net/r/settings/');
  // Sites with no front end in the build, and non-web addresses.
  assert.equal(go('https://www.youtube.com/watch?v=x'), null);
  assert.equal(go('https://example.com/'), null);
  assert.equal(go('not a url'), null);
  assert.equal(S.frontendRedirect('https://www.reddit.com/r/unix/', []), null);

  assert.equal(S.stayingURL('https://www.reddit.com/r/unix/#top'), 'https://www.reddit.com/r/unix/#shiori-stay');
  assert.equal(go(S.stayingURL('https://www.reddit.com/r/unix/')), null);

  const matches = Array.from(S.frontendMatches(redirects));
  assert.ok(matches.includes('*://www.reddit.com/*') && matches.includes('*://redd.it/*'));
  assert.ok(matches.includes('*://*.fandom.com/*'));
  assert.ok(!matches.some((m) => m.includes('youtube')));
  assert.equal(S.frontendMatches([]).length, 0);
});

test('installHint: only the way for this browser', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
  const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
  const macChrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const edge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const androidFirefox = 'Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';
  assert.equal(S.installHint(iphone), 'Install it: Share → Add to Home Screen.');
  assert.equal(S.installHint(macSafari, 5), 'Install it: Share → Add to Home Screen.', 'an iPad asks as a Mac');
  assert.equal(S.installHint(macSafari, 0), 'Install it: File → Add to Dock.');
  assert.equal(S.installHint(macChrome), 'Install it from the browser’s menu.');
  assert.equal(S.installHint(edge), 'Install it from the browser’s menu.');
  assert.equal(S.installHint(firefox), '');
  assert.equal(S.installHint(androidFirefox), 'Install it from the browser’s menu.');
  assert.equal(S.installHint(iphone, 0, true), '', 'nothing once installed');
});

test("the web's order: by score, the same page once, the named site first (WebOrder twins, scripts/web-order-cases.json)", () => {
  const cases = JSON.parse(readFileSync(new URL('./web-order-cases.json', import.meta.url), 'utf8'));
  for (const c of cases.siteNames) assert.equal(S.siteName(c.url), c.name, c.url);
  for (const c of cases.names) assert.equal(S.namesSite(c.words, c.site), c.named, c.name);
  for (const c of cases.orders) {
    const ordered = S.webOrder(c.results, c.texts);
    assert.deepEqual([...ordered].map((r) => r.url), c.want, c.name);
    if (c.engines) assert.deepEqual([...ordered].map((r) => [...r.engines]), c.engines, c.name);
  }
  for (const c of cases.respellings) assert.deepEqual([...S.respellings(c.query, c.suggestions)], c.want, c.name);
});
