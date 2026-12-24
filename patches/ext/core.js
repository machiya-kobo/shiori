// Shiori's part of Safari's background.js: prepended at build time after
// Safari's shims and the host (ext/host-native.js: the app, through native
// messaging), which it reaches only through `shioriHost`.
//
// 1. Offline capture queue. The Hister server is often unreachable (VPN
//    off, no signal), and upstream's only retry lives in the page's content
//    script, which dies with the tab. We wrap fetch for the Hister API: see
//    installCaptureQueue below.

// Only requests to the configured Hister server are touched, api/add and
// api/rules most; everything else (favicons, pages) passes through.
//
// - Every POST api/add gets metadata.client = "shiori" and
//   metadata.client_version = the manifest version.
//
// - Any request naming a private vault's note (/v/<vault>/n/… that Kura
//   doesn't mark shared) is answered here (406, or 404 for a lookup) and
//   never sent or queued; one already queued is asked about again first.
// - Every request goes without the browser's cookies.
// - POST api/add that fails at the network level is queued in
//   storage.local, stamped with the visit time (`added`, unix seconds), and
//   replayed later unchanged. An automatic capture then answers with a
//   synthetic 201 so upstream shows no error badge and the page does not
//   resubmit; a manual "index this page" still fails, with a message
//   saying it was queued.
// - 5xx and 429 from the server are queued the same way, with a retry
//   budget, but return the real response.
// - GET api/rules that succeeds is remembered (and fetched as soon as the
//   worker starts); while offline the remembered rules answer instead, so
//   skip-listed pages (banks, mail, ...) are recognised and never reach the
//   queue. With no remembered rules at all, nothing is queued.
// - Queued captures never store credentials (the token is re-read when
//   sending), and are dropped after 14 days.
// - The queue drains whenever the server answers anything below 500 but a
//   refusal (401, 403), and once each time the service worker starts.
//
// Replies of 406 (skip rule), 413 (too large), 422 (sensitive content) and
// any other 4xx drop the queued capture: retrying cannot change them. A 401
// or 403 is Hister wanting a credential (its users on, the token not here
// yet or made anew): the capture is kept, with no try counted, until a
// token is (14 days at most, as any).

// Hister's token (X-Access-Token, for a server with users). The app keeps
// it (its Keychain, asked over native messaging); here it lives in memory
// only, a minute at most, never in storage, where every content script
// could read it. The fetch wrapper below adds it to the background's own
// requests to the configured Hister server (upstream's included), and the
// extension's own pages ask for it by message (`hister-token`), never a
// content script. Its listener is added before section 2's wrapper, which
// would hide it.
const shioriHisterToken = (() => {
  const FRESH_MS = 60_000;
  const UNSET_MS = 5_000; // none (unset, or the app didn't answer): asked again soon
  let cached = { at: 0, token: '', server: '', ttl: 0 };
  const hasStorage = typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.local;

  const originOf = (url) => {
    try {
      return new URL(url).origin;
    } catch (_) {
      return '';
    }
  };
  /**
   * Whether the token is the configured server's: the app says whose it is,
   * and its server and this extension's can differ for a moment after a
   * change. The token in memory is checked too, each time.
   */
  async function forThisServer({ token, server }) {
    if (!token || !hasStorage || !server) return !!token;
    try {
      const base = (await chrome.storage.local.get(['histerURL'])).histerURL;
      return originOf(String(base || '').trim()) === originOf(server);
    } catch (_) {
      return false;
    }
  }

  /** The token, checked ('' when the app has none, or one for another server). */
  async function get({ fresh = false } = {}) {
    if (!fresh && Date.now() - cached.at < cached.ttl && (!cached.token || (await forThisServer(cached)))) return cached.token;
    let raw = {};
    try {
      raw = (typeof shioriHost.histerToken === 'function' && (await shioriHost.histerToken())) || {};
    } catch (_) {}
    const S = globalThis.ShioriSearch;
    const answer = { token: S ? S.histerToken(raw.token || '') : '', server: raw.server || '' };
    const token = (await forThisServer(answer)) ? answer.token : '';
    cached = { at: Date.now(), token, server: answer.server, ttl: token ? FRESH_MS : UNSET_MS };
    return token;
  }

  // Earlier versions kept it in storage.local: gone at start.
  if (hasStorage) void Promise.resolve(chrome.storage.local.remove('histerToken')).catch(() => {});

  const isExtensionPage = (sender) =>
    !!sender && typeof sender.url === 'string' && typeof chrome.runtime.getURL === 'function' &&
    sender.url.startsWith(chrome.runtime.getURL('')) && (!sender.id || sender.id === chrome.runtime.id);
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener) {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (!request || request.shiori !== 'hister-token') return false;
      if (!isExtensionPage(sender)) {
        sendResponse({ ok: false });
        return false;
      }
      get().then((token) => sendResponse({ ok: true, token }), () => sendResponse({ ok: false }));
      return true;
    });
  }

  return { get };
})();

(function installCaptureQueue() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  if (typeof globalThis.fetch !== 'function') return;
  const refusedForCredentials = (status) => status === 401 || status === 403;

  const INDEX_KEY = 'shioriQueueIndex';
  const ITEM_PREFIX = 'shioriQueueItem:';
  const RULES_KEY = 'shioriCachedRules';
  const MAX_ITEMS = 100;
  const MAX_BYTES = 24 * 1024 * 1024;
  // Safari's own limit comes first: 10 MB (QUOTA_BYTES) for all the extension
  // stores. This much of it stays free for the settings and the skip rules.
  const RESERVE_BYTES = 512 * 1024;
  const MAX_ATTEMPTS = 5;
  const TRY_INTERVAL_MS = 60 * 60 * 1000; // a page loses one try in this long, at most
  const REST_MS = 10 * 60 * 1000; // and after any failure it isn't sent again for this long
  const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

  const originalFetch = globalThis.fetch.bind(globalThis);
  const storage = chrome.storage.local;

  // Serialise every queue mutation: the service worker interleaves awaits.
  let lock = Promise.resolve();
  function withLock(fn) {
    const run = lock.then(fn, fn);
    lock = run.catch(() => {});
    return run;
  }

  async function serverBase() {
    const data = await storage.get(['histerURL']);
    const u = data.histerURL || '';
    if (!u) return '';
    return u.endsWith('/') ? u : u + '/';
  }

  function requestURL(input) {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    return (input && input.url) || '';
  }

  // The endpoint (api/add, api/rules) when url is on the Hister server, else ''.
  async function histerEndpoint(url) {
    const base = await serverBase();
    if (!base || !url.startsWith(base)) return '';
    return url.slice(base.length).split(/[?#]/, 1)[0];
  }

  async function readIndex() {
    const data = await storage.get([INDEX_KEY]);
    return Array.isArray(data[INDEX_KEY]) ? data[INDEX_KEY] : [];
  }

  function stampAdded(body) {
    try {
      const doc = JSON.parse(body);
      if (doc && typeof doc === 'object' && doc.added === undefined) {
        doc.added = Math.floor(Date.now() / 1000);
        return { body: JSON.stringify(doc), pageURL: String(doc.url || '') };
      }
      return { body, pageURL: String((doc && doc.url) || '') };
    } catch (_) {
      return null;
    }
  }

  // Credentials are never written to disk; drain() re-reads them.
  function withoutCredentials(headers) {
    const out = {};
    for (const [k, v] of Object.entries(headers)) {
      if (!/^(x-access-token|cookie|authorization)$/i.test(k)) out[k] = v;
    }
    return out;
  }

  function enqueue(url, headers, rawBody) {
    return withLock(async () => {
      // Fail closed: without a copy of the server's skip rules, a page it
      // would refuse (a bank, mail) could not be recognised and would sit
      // in the queue until the server said no.
      if (typeof (await storage.get([RULES_KEY]))[RULES_KEY] !== 'string') return false;
      const stamped = stampAdded(rawBody);
      if (!stamped) return false;
      const index = await readIndex();

      // One entry per page: a newer snapshot replaces the queued one but
      // keeps the first visit time.
      const existing = index.find((e) => e.pageURL === stamped.pageURL);
      let body = stamped.body;
      if (existing) {
        const old = (await storage.get([existing.key]))[existing.key];
        try {
          const firstAdded = JSON.parse(old.body).added;
          if (firstAdded !== undefined) {
            const doc = JSON.parse(body);
            doc.added = firstAdded;
            body = JSON.stringify(doc);
          }
        } catch (_) {}
      }

      if (body.length > MAX_BYTES) return false;
      const key = ITEM_PREFIX + Date.now() + ':' + Math.random().toString(36).slice(2);
      const entry = {
        key,
        pageURL: stamped.pageURL,
        // As stored: Japanese takes three bytes a letter, not one.
        bytes: new TextEncoder().encode(body).length,
        attempts: 0,
        queuedAt: Date.now(),
      };

      // Over the cap: the oldest captures go first.
      const waiting = index.filter((e) => e !== existing);
      const gone = existing ? [existing] : [];
      let total = waiting.reduce((n, e) => n + e.bytes, entry.bytes);
      while (waiting.length + 1 > MAX_ITEMS || total > MAX_BYTES) {
        const e = waiting.shift();
        total -= e.bytes;
        gone.push(e);
      }
      return store(entry, { url, headers: withoutCredentials(headers), body }, waiting, gone);
    });
  }

  /** Writes a capture and the index in one go, then removes `gone` (the
   *  page's older copy, what the cap pushed out), and the oldest of `waiting`
   *  till the reserve is free again: nothing goes before the new copy is
   *  there. Only a page Safari has no room for at all needs some made first:
   *  `gone`, then the oldest, up to twice its size. Still refused, all of it
   *  is put back, and false. Under the lock. */
  async function store(entry, item, waiting, gone) {
    const write = () => storage.set({ [entry.key]: item, [INDEX_KEY]: [...waiting, entry] }).then(() => true, () => false);
    const tight = async () => !!storage.getBytesInUse
      && (await storage.getBytesInUse().catch(() => 0)) + RESERVE_BYTES > (storage.QUOTA_BYTES ?? Infinity);
    const before = await readIndex();
    const taken = {};
    let freed = 0;
    let stored = await write();
    while (!stored && freed < 2 * entry.bytes) {
      const e = gone.shift() || waiting.shift();
      if (!e) break;
      Object.assign(taken, await storage.get([e.key]));
      await storage.remove(e.key);
      freed += e.bytes;
      stored = await write();
    }
    if (stored) {
      if (gone.length) await storage.remove(gone.map((e) => e.key)).catch(() => {});
      while (waiting.length && (await tight())) {
        const e = waiting.shift();
        await storage.remove(e.key).catch(() => {});
        await storage.set({ [INDEX_KEY]: [...waiting, entry] }).catch(() => {});
      }
      return true;
    }
    for (const [key, value] of Object.entries(taken)) await storage.set({ [key]: value }).catch(() => {});
    await storage.set({ [INDEX_KEY]: before }).catch(() => {});
    return false;
  }

  // Tell the host how many captures are waiting (the app's Settings →
  // Account → Waiting to Send; it can't read the browser's storage). Debounced; best
  // effort.
  let reportTimer = null;
  function reportQueue() {
    if (!shioriHost.canReportQueue()) return;
    clearTimeout(reportTimer);
    reportTimer = setTimeout(async () => {
      try {
        const index = await readIndex();
        const oldest = index.length
          ? Math.min(...index.map((e) => e.queuedAt || Date.now())) / 1000
          : null;
        await shioriHost.reportQueue(index.length, oldest);
      } catch (_) {}
    }, 500);
  }

  function forget(pageURL) {
    if (!pageURL) return Promise.resolve();
    return withLock(async () => {
      const index = await readIndex();
      const stale = index.filter((e) => e.pageURL === pageURL);
      if (!stale.length) return;
      await storage.remove(stale.map((e) => e.key));
      await storage.set({ [INDEX_KEY]: index.filter((e) => e.pageURL !== pageURL) });
    });
  }

  let draining = false;
  /** Removes a capture and its index entry. Under the lock. */
  async function take(key) {
    const index = (await readIndex()).filter((e) => e.key !== key);
    await storage.remove(key);
    await storage.set({ [INDEX_KEY]: index });
  }

  /** The server failed on a page: it goes behind the others next time (or two
   *  of them in front would hold up the rest for good). `count`s a try when the
   *  server took another, one an hour: five pages saved in as many minutes
   *  mustn't use them up. Out of tries, the page goes. */
  function markFailed(key, count) {
    return withLock(async () => {
      const index = await readIndex();
      const e = index.find((x) => x.key === key);
      if (!e) return;
      e.failedAt = Date.now();
      if (count && Date.now() - (e.triedAt ?? 0) >= TRY_INTERVAL_MS) {
        e.triedAt = Date.now();
        e.attempts = (e.attempts ?? 0) + 1;
      }
      if (e.attempts >= MAX_ATTEMPTS) return take(key);
      await storage.set({ [INDEX_KEY]: index });
    });
  }

  // `up`: the server has just taken a page, so a failure is the page's.
  async function drain({ up = false } = {}) {
    if (draining) return;
    draining = true;
    const passed = new Set(); // failed in this run: left for the next
    let failed = null; // the last of them, not yet known to be at fault
    try {
      for (;;) {
        // Oldest first, but the ones that failed last after all the others. One
        // that lost a try rests for the hour, and one that failed for ten
        // minutes unless the server has just taken a page: every save, rules
        // reply and start of the worker drains, and each would send it again,
        // megabytes of it.
        const now = Date.now();
        const resting = (e) => now - (e.triedAt ?? 0) < TRY_INTERVAL_MS || (!up && now - (e.failedAt ?? 0) < REST_MS);
        const head = (await readIndex()).filter((e) => !passed.has(e.key) && !resting(e)).sort((a, b) => (a.failedAt ?? 0) - (b.failedAt ?? 0))[0];
        if (!head) return;
        const item = (await storage.get([head.key]))[head.key];
        const expired = Date.now() - (head.queuedAt ?? Date.now()) > MAX_AGE_MS;
        // Asked again: its vault may have been made private while it waited.
        // Unanswered, every other vault is private, and the copy goes too
        // (it's a note's text on this device).
        if (item && !expired && !(await staysInKura(head.pageURL))) {
          // Hister's token (from the app), read at replay and never stored
          // with the queued item. Unset while the server has no users; with
          // users, a replay without it is refused and the capture kept.
          const histerToken = await shioriHisterToken.get();
          const headers = { ...item.headers };
          if (histerToken) headers['X-Access-Token'] = histerToken;
          let r;
          try {
            r = await originalFetch(item.url, {
              method: 'POST',
              headers,
              body: item.body,
              credentials: 'omit',
              // The token never follows a redirect to another host.
              ...(histerToken ? { redirect: 'error' } : {}),
            });
          } catch (_) {
            return; // still offline; keep everything
          }
          // No credential (yet): keep everything, count nothing.
          if (refusedForCredentials(r.status)) return;
          // Busy: everything waits, no try counted.
          if (r.status === 429) return;
          if (r.status >= 500) {
            // The server's trouble, or this page's? Two in a row: stop, the
            // others go first next time. A try only if it takes another page.
            passed.add(head.key);
            await markFailed(head.key, up);
            if (failed) return;
            failed = head;
            continue;
          }
          // It answered for this page, so the one before it was at fault.
          if (failed && !up) await markFailed(failed.key, true);
          failed = null;
          up = true;
        }
        await withLock(() => take(head.key));
      }
    } catch (_) {
    } finally {
      draining = false;
      reportQueue();
    }
  }

  function plainHeaders(h) {
    if (!h) return {};
    if (typeof Headers !== 'undefined' && h instanceof Headers) {
      const out = {};
      h.forEach((v, k) => (out[k] = v));
      return out;
    }
    return Array.isArray(h) ? Object.fromEntries(h) : { ...h };
  }

  // Provenance: Hister stores arbitrary metadata, so every capture says
  // which client sent it. Two fields, not "shiori/<version>": Hister's
  // query parser cannot match a "/" (metadata.client:shiori
  // metadata.client_version:0.1.0 both work). And `source: "shiori"`,
  // Hister's convention for where a document came from (its importers set
  // `source: "<service>"`), unless one is set.
  const clientVersion = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch (_) {
      return '';
    }
  })();

  // Safari's stand-ins for a title it doesn't have: the tab of a PDF (and
  // of a page reached from Shiori's results) can report "Start Page", and
  // upstream sends a PDF with the tab's title (a PDF was indexed as
  // "Start Page").
  const PLACEHOLDER_TITLES = new Set(['Start Page', 'Untitled', 'Favorites']);

  /** A title from the URL's file name: "Sample_Report_2021.pdf" → "Sample Report 2021". */
  function titleFromURL(pageURL) {
    try {
      const u = new URL(pageURL);
      const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
      const name = last.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_+-]+/g, ' ').replace(/\s+/g, ' ').trim();
      return name || u.host;
    } catch (_) {
      return '';
    }
  }

  /** The document with a real title: an empty one, the URL itself, or (for
   *  a PDF) Safari's placeholder is replaced from the file name. */
  function withTitle(doc, isPDF) {
    if (!doc || typeof doc !== 'object' || typeof doc.url !== 'string') return doc;
    const title = typeof doc.title === 'string' ? doc.title.trim() : '';
    const missing = !title || title === doc.url || (isPDF && PLACEHOLDER_TITLES.has(title));
    if (!missing) return doc;
    const better = titleFromURL(doc.url);
    return better ? { ...doc, title: better } : doc;
  }

  /** api/add's body with the client tag and a real title, and the page it's
   *  for. Parsed once: the body is the whole page, megabytes on a big one. */
  function prepAdd(body) {
    try {
      const doc = withTitle(JSON.parse(body), false);
      if (!doc || typeof doc !== 'object') return { body, pageURL: '' };
      doc.metadata = { source: 'shiori', ...(doc.metadata || {}), client: 'shiori' };
      if (clientVersion) doc.metadata.client_version = clientVersion;
      return { body: JSON.stringify(doc), pageURL: String(doc.url || '') };
    } catch (_) {
      return { body, pageURL: '' };
    }
  }

  /** api/add_pdf's body: {document, pdf}. Tag the client and fix the title. */
  function prepPDF(body) {
    try {
      const outer = JSON.parse(body);
      if (!outer || typeof outer !== 'object' || !outer.document) return body;
      const doc = withTitle(outer.document, true);
      doc.metadata = { source: 'shiori', ...(doc.metadata || {}), client: 'shiori' };
      if (clientVersion) doc.metadata.client_version = clientVersion;
      return JSON.stringify({ ...outer, document: doc });
    } catch (_) {
      return body;
    }
  }

  function isManual(body) {
    try {
      const doc = JSON.parse(body);
      return !!(doc && doc.metadata && doc.metadata.ignore_skip_rules);
    } catch (_) {
      return false;
    }
  }

  globalThis.fetch = async function shioriFetch(input, init) {
    const url = requestURL(input);
    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const endpoint = url ? await histerEndpoint(url) : '';
    // A private vault's note never reaches Hister, not even its address,
    // whatever names it: the automatic capture, the shortcut, the menu, a
    // label, a skip rule, a delete, the already-indexed badge's lookup.
    // Refused here as a skip rule would refuse it, and never queued.
    if (endpoint) {
      for (const page of pagesNamed(endpoint, method, url, init && init.body)) {
        if (!(await staysInKura(page))) continue;
        // A lookup: not there, which is so.
        if (method === 'GET' || method === 'HEAD') return new Response(null, { status: 404, headers: { 'X-Shiori-Refused': 'work-note' } });
        return new Response('{}', {
          status: 406,
          headers: { 'Content-Type': 'application/json', 'X-Shiori-Refused': 'work-note' },
        });
      }
      // The token alone signs in: never the browser's own Hister session.
      init = { ...(init || {}), credentials: 'omit' };
    }
    // Hister's token goes on every request to Hister that lacks one (upstream
    // has none: it reads storage, where the token no longer is). A request
    // carrying it never follows a redirect: fetch would keep the header for
    // any host.
    if (endpoint) {
      const headers = plainHeaders((init && init.headers) || (input && typeof input === 'object' && input.headers));
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'x-access-token')) {
        const token = await shioriHisterToken.get();
        if (token) init = { ...(init || {}), headers: { ...headers, 'X-Access-Token': token } };
      }
      if (init && Object.keys(plainHeaders(init.headers)).some((k) => k.toLowerCase() === 'x-access-token')) {
        init = { ...init, redirect: 'error' };
      }
    }

    if (endpoint === 'api/rules' && method === 'GET') {
      try {
        const r = await originalFetch(input, init);
        if (r.ok) {
          const text = await r.clone().text();
          void storage.set({ [RULES_KEY]: text }).catch(() => {});
        }
        if (r.status < 500 && !refusedForCredentials(r.status)) void drain();
        return r;
      } catch (err) {
        const cached = (await storage.get([RULES_KEY]))[RULES_KEY];
        if (typeof cached === 'string') {
          return new Response(cached, {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Shiori-Cached': '1' },
          });
        }
        throw err;
      }
    }

    // PDFs aren't queued (they can be large); they get the client tag and a
    // real title, then go as they are.
    if (endpoint === 'api/add_pdf' && method === 'POST' && init && typeof init.body === 'string') {
      return originalFetch(input, { ...init, body: prepPDF(init.body) });
    }

    if (endpoint === 'api/add' && method === 'POST' && init && typeof init.body === 'string') {
      const prepared = prepAdd(init.body);
      init = { ...init, body: prepared.body };
      const headers = plainHeaders(init.headers);
      let r;
      try {
        r = await originalFetch(input, init);
      } catch (err) {
        const queued = await enqueue(url, headers, init.body).catch(() => false);
        if (queued) reportQueue();
        if (!queued) throw err;
        if (isManual(init.body)) {
          throw new TypeError('Nogon is unreachable. Queued; it will be sent when the server is back.');
        }
        return new Response('{}', {
          status: 201,
          headers: { 'Content-Type': 'application/json', 'X-Shiori-Queued': '1' },
        });
      }
      if (r.status >= 500 || r.status === 429 || refusedForCredentials(r.status)) {
        await enqueue(url, headers, init.body).catch(() => false);
      } else {
        // The server has answered for this page; a queued copy is stale.
        await forget(prepared.pageURL).catch(() => {});
        void drain({ up: true });
      }
      return r;
    }

    return originalFetch(input, init);
  };

  /**
   * Whether a page's address must not go to Hister: a private vault's note.
   * Kura is asked afresh which vaults are shared, every time; unanswered,
   * every other vault is private. Without search-core, every other vault's
   * note is refused.
   */
  async function staysInKura(pageURL) {
    if (!pageURL) return false;
    const S = globalThis.ShioriSearch;
    return S ? S.isPrivateNoteNow(pageURL, readVaults) : /\/v\/[^/?#]+(?:[/?#]|$)/.test(pageURL);
  }

  /** The web addresses a request to Hister names: its `url` parameter, its body's page, a delete's `url:` terms, the rule being added. */
  function pagesNamed(endpoint, method, url, body) {
    const named = [];
    try {
      named.push(new URL(url).searchParams.get('url'));
    } catch (_) {}
    if (method === 'POST' && typeof body === 'string' && body) {
      if (endpoint === 'api/rules') {
        // Every rule goes each time; the new one is last (upstream's
        // saveSkipRule), the page's address as a pattern: ^https://a\.example/x$.
        const last = (new URLSearchParams(body).get('skip') || '').trim().split(/\s+/).pop();
        named.push(last.replace(/^(\(\?i\))?\^?/, '').replace(/\$$/, '').replace(/\\(.)/g, '$1'));
      } else {
        try {
          const doc = JSON.parse(body);
          named.push(doc.url, doc.document && doc.document.url);
          for (const m of String(doc.query || '').matchAll(/url:(?:"((?:[^"\\]|\\.)*)"|(\S+))/g)) named.push((m[1] ?? m[2]).replace(/\\(.)/g, '$1'));
        } catch (_) {}
      }
    }
    return named.filter((u) => typeof u === 'string' && /^https?:/i.test(u));
  }

  // Kura's vaults (/api/vaults), for which are shared: read afresh each
  // time another vault's note is about to be sent (a vault made private
  // again counts at once), from the Kura address in the settings or, before
  // the settings were ever stored, the build's (installCombinedSearch's
  // DEFAULTS.niwaURL). A failure throws: isPrivateNoteNow then shares none.
  const KURA_DEFAULT = '__SHIORI_KURA_URL__';
  async function readVaults() {
    const settings = { niwaURL: KURA_DEFAULT, ...((await storage.get(['shioriSettings'])).shioriSettings || {}) };
    const base = String(settings.niwaURL || '').trim();
    if (!/^https?:\/\//i.test(base)) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const url = base.replace(/\/?$/, '/') + 'api/vaults';
      // Kura with Machiya's identity file wants the sign-in (the host rule decides).
      const init = { signal: controller.signal, credentials: 'omit' };
      const r = await originalFetch(url, shioriMachiya ? await shioriMachiya.fetchOptions(url, init) : init);
      if (!r.ok) return [];
      return ((await r.json()) || {}).vaults || [];
    } finally {
      clearTimeout(timer);
    }
  }

  /** The server's skip rules, remembered for the queue; whether it answered. */
  async function fetchRules(base) {
    try {
      const token = await shioriHisterToken.get();
      const r = await originalFetch(base + 'api/rules', {
        headers: token ? { 'X-Access-Token': token } : {},
        credentials: 'omit',
        ...(token ? { redirect: 'error' } : {}),
      });
      if (r.ok) await storage.set({ [RULES_KEY]: await r.text() });
      return r.ok;
    } catch (_) {
      return false;
    }
  }

  // Fetch the skip rules as soon as the worker starts, so the queue has
  // them before the first offline capture (enqueue fails closed without).
  (async () => {
    const base = await serverBase();
    if (base) await fetchRules(base);
  })().finally(() => void drain());

  const baseOf = (u) => (typeof u === 'string' && u ? (u.endsWith('/') ? u : u + '/') : '');

  /** The server moved from old to base (either may be ''): the old
   *  server's rules go, and pages queued for it are sent to the new one
   *  rather than waiting out their 14 days at the old address. Under the
   *  lock. */
  async function followServer(old, base) {
    await storage.remove(RULES_KEY);
    if (!old || !base) return;
    // With one address inside the other (`h/` and `h/x/`), a page already
    // addressed to the new server isn't the old one's.
    const isOld = (url) => url.startsWith(old) && !(base.startsWith(old) && url.startsWith(base));
    for (const e of await readIndex()) {
      const item = (await storage.get([e.key]))[e.key];
      if (item && typeof item.url === 'string' && isOld(item.url)) {
        await storage.set({ [e.key]: { ...item, url: base + item.url.slice(old.length) } });
      }
    }
  }

  // A server set anywhere follows: on Safari the app's (askHost stores
  // it), upstream's own options page, and upstream's
  // default on a fresh install, whose rules the start-up fetch above ran too
  // early to get.
  if (chrome.storage.onChanged && chrome.storage.onChanged.addListener) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes || !changes.histerURL) return;
      const old = baseOf(changes.histerURL.oldValue);
      const base = baseOf(changes.histerURL.newValue);
      if (old === base) return;
      withLock(() => followServer(old, base))
        .then(async () => {
          if (base && (await fetchRules(base))) void drain();
        })
        .catch(() => {});
    });
  }
})();

// Machiya sign-in (docs/signing-in.md). With Machiya's identity file the
// rooms (Kura, Konbini, Niwa) want a proof: a token, `mch_…` pasted or
// `mcd_…` from pairing with a code, sent as `Authorization: Bearer …`.
// The app keeps it (its Keychain, asked over native messaging and never
// stored here). It goes only where search-core's host
// rule allows (S.machiyaFetchOptions): the configured Kura and Konbini by
// origin, never Hister or SearXNG, never across a redirect. Hister's
// requests never carry it, and the capture queue strips `authorization`
// before anything is stored.
//
// Its messages are answered before section 2's wrapper (which would hide
// them): extension pages only, never a content script.
const shioriMachiya = (() => {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return null;
  const KURA_DEFAULT = '__SHIORI_KURA_URL__';
  const KONBINI_DEFAULT = '__SHIORI_KONBINI_URL__';
  const SEARXNG_DEFAULT = '__SHIORI_SEARXNG_URL__';
  const FRESH_MS = 60_000;
  let cached = { at: 0, value: {} };
  const S = () => globalThis.ShioriSearch;

  /** {token, principal} from the host, checked; {} when signed out. Kept in memory a minute at most. */
  async function signIn({ fresh = false } = {}) {
    if (!fresh && Date.now() - cached.at < FRESH_MS) return cached.value;
    let reply = {};
    try {
      reply = (typeof shioriHost.machiya === 'function' && (await shioriHost.machiya())) || {};
    } catch (_) {}
    const token = S() ? S().machiyaToken(reply.token) : '';
    const value = token ? { token, principal: typeof reply.principal === 'string' ? reply.principal.slice(0, 64) : '' } : {};
    cached = { at: Date.now(), value };
    return value;
  }

  /** The configured Kura and Konbini (the build's until the settings say), less Hister's and SearXNG's origins. */
  async function rooms() {
    const stored = await chrome.storage.local.get(['shioriSettings', 'histerURL']);
    const settings = { niwaURL: KURA_DEFAULT, konbiniURL: KONBINI_DEFAULT, searxngURL: SEARXNG_DEFAULT, ...(stored.shioriSettings || {}) };
    if (!S()) return [];
    return S().machiyaRooms([settings.niwaURL, settings.konbiniURL], [stored.histerURL, settings.searxngURL]);
  }

  /** A fetch's options for url: the token's header where the host rule allows, else init unchanged. */
  async function fetchOptions(url, init = {}) {
    const { token } = await signIn();
    // The rooms get the app's id (mhs_, from the handler) or the identity
    // file's token: never Hister's token, which stays for Hister alone.
    if (!token || !S()) return init;
    return S().machiyaFetchOptions(url, token, await rooms(), init);
  }

  const isExtensionPage = (sender) =>
    !!sender && typeof sender.url === 'string' && typeof chrome.runtime.getURL === 'function' &&
    sender.url.startsWith(chrome.runtime.getURL('')) && (!sender.id || sender.id === chrome.runtime.id);
  if (chrome.runtime && chrome.runtime.onMessage && chrome.runtime.onMessage.addListener) {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (!request || typeof request.shiori !== 'string' || !request.shiori.startsWith('machiya')) return false;
      if (!isExtensionPage(sender)) {
        sendResponse({ ok: false });
        return false;
      }
      const answer = (promise) => {
        promise.then(sendResponse, () => sendResponse({ ok: false }));
        return true;
      };
      switch (request.shiori) {
        case 'machiya':
          // The token itself, for the results page's own fetches (it applies the host rule).
          return answer(signIn().then((v) => ({ ok: true, token: v.token || '', principal: v.principal || '' })));
        case 'machiya-status':
          // Signing in and out happens in the app (Settings → Account).
          return answer(signIn({ fresh: true }).then((v) => ({
            ok: true, signedIn: !!v.token, principal: v.principal || '', owns: false, text: S() ? S().machiyaStatusText(v) : '',
          })));
      }
      sendResponse({ ok: false });
      return false;
    });
  }

  return { signIn, rooms, fetchOptions };
})();

// 2. Combined search. The duckduckgo.com content script (shiori/redirect.js)
//    asks here whether to take a search over; if the setting is on, the tab
//    moves to search.html. Settings come from the host (on Safari the app,
//    through native messaging and its App Group) and are cached in
//    storage.local for the results page. Shiori's messages carry `shiori:`
//    and are kept away from upstream's own onMessage handler.
(function installCombinedSearch() {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) return;
  if (!chrome.storage || !chrome.storage.local) return;

  const SETTINGS_KEY = 'shioriSettings';
  // SearXNG default baked in by scripts/build-extension.sh (local.yml).
  const DEFAULTS = {
    combinedSearch: true,
    // Sites opened through the build's front ends (shiori/frontend-redirect.js): this device's own, off by default.
    frontendRedirect: false,
    searxngURL: '__SHIORI_SEARXNG_URL__',
    theme: 'system',
    // One of the Machiya rooms' themes (S.PALETTES).
    palette: 'tokyo-night',
    // The results page's options (the app's Settings → Results, and Safari → Shiori Search).
    showInfobox: true,
    showRelated: true,
    aiAnswer: true,
    showThumbnails: true,
    histerInGeneral: true,
    histerTab: true,
    histerCount: 5,
    vaultInGeneral: true,
    vaultTab: true,
    vaultCount: 3,
    webResults: true,
    searchHistory: true,
    recentSearches: [],
    textSize: 'system',
    previewImages: true,
    rememberOpened: true,
    showOpened: true,
    resultStyle: 'tint',
    // The pills' order and which show (S.pillSetting): [] is the default.
    pills: [],
    smallWebTab: true,
    smallWebOpen: 'gateway',
    safeSearch: 'off',
    pillRow: 'auto',
    smallwebURL: '',
    // Sent by the app too; without them here the page never heard of a
    // change (refreshSettings keeps only these keys).
    previewPane: true,
    foldRepeats: true,
    searchFilters: true,
    relatedByMeaning: true,
    labelSuggestions: true,
    obsidianVault: '__SHIORI_OBSIDIAN_VAULT__',
    niwaURL: '__SHIORI_KURA_URL__',
    konbiniURL: '__SHIORI_KONBINI_URL__',
    // Where notes come from: '' until chosen (Kura when one is set up), 'kura' or 'hister' (S.notesSource).
    notesSource: '',
  };
  // The results page asks for fresh settings as it opens, just after the
  // search handed it over, which asked the app already.
  const PAGE_FRESH_MS = 5_000;
  let lastRefresh = 0;
  let refreshing = null;

  async function readSettings() {
    const stored = (await chrome.storage.local.get([SETTINGS_KEY]))[SETTINGS_KEY];
    return { ...DEFAULTS, ...(stored || {}) };
  }

  /** Ask the host for its settings. A request already under way is shared,
   *  and with maxAge a copy fetched that recently counts. `after: true` is
   *  for a caller that just changed them: it waits out a request that set
   *  off before the change, then asks again. */
  function refreshSettings({ maxAge = 0, after = false } = {}) {
    if (refreshing) {
      if (!after) return refreshing;
      return refreshing.catch(() => {}).then(() => refreshSettings({ after: true }));
    }
    if (maxAge && Date.now() - lastRefresh < maxAge) return Promise.resolve();
    refreshing = askHost().finally(() => {
      lastRefresh = Date.now();
      refreshing = null;
    });
    return refreshing;
  }

  async function askHost() {
    let reply;
    try {
      reply = await shioriHost.settings();
    } catch (_) {
      reply = null;
    }
    const next = { ...DEFAULTS, fetchedAt: Date.now() };
    const changes = { [SETTINGS_KEY]: next };
    if (reply && typeof reply === 'object') {
      for (const key of Object.keys(DEFAULTS)) if (key in reply) next[key] = reply[key];
      // The app's Hister server is the extension's too (its options page
      // shows and edits the same histerURL).
      if (typeof reply.serverURL === 'string' && /^https?:\/\//i.test(reply.serverURL)) {
        const url = reply.serverURL.endsWith('/') ? reply.serverURL : reply.serverURL + '/';
        const current = (await chrome.storage.local.get(['histerURL'])).histerURL;
        if (current !== url) changes.histerURL = url;
      }
    }
    await chrome.storage.local.set(changes);
    // Hister's token, asked afresh with the settings (kept in memory only).
    await shioriHisterToken.get({ fresh: true });
  }

  // Going Back from Shiori's page reloads DuckDuckGo as a fresh navigation
  // (not back_forward), and its sessionStorage is gone too (seen on iOS 27).
  // So the background remembers what each tab was handed:
  // the same tab asking again for the same search within a few minutes
  // is the user going Back, and DuckDuckGo stays, once.
  //
  // Back from a RESULT is different: on a device Safari can skip the
  // extension page and land on DuckDuckGo. The results
  // page reports when it's left for a result; if DuckDuckGo then comes back
  // with that search, the tab goes to the results page again, which redraws
  // from its saved copy at the same scroll position.
  const HANDED_KEY = 'shioriHandedOver';
  const LEFT_KEY = 'shioriLeftForResult';
  const BACK_WINDOW_MS = 5 * 60_000;
  const RESULT_WINDOW_MS = 30 * 60_000;

  function prune(map, windowMs, now) {
    for (const [id, entry] of Object.entries(map)) {
      if (!entry || now - entry.at > windowMs) delete map[id];
    }
    return map;
  }

  /** 'new' for a fresh search, 'results' (with the page to return to) or 'back'. */
  async function cameBack(tabId, q) {
    const now = Date.now();
    const stored = await chrome.storage.local.get([HANDED_KEY, LEFT_KEY]);
    const handed = prune(stored[HANDED_KEY] || {}, BACK_WINDOW_MS, now);
    const left = prune(stored[LEFT_KEY] || {}, RESULT_WINDOW_MS, now);
    const previous = handed[tabId];
    const leftFor = left[tabId];
    let outcome;
    if (leftFor && leftFor.q === q) {
      outcome = { kind: 'results', search: leftFor.search };
      delete left[tabId];
      handed[tabId] = { q, at: now };
    } else if (previous && previous.q === q) {
      outcome = { kind: 'back' };
      delete handed[tabId];
    } else {
      outcome = { kind: 'new' };
      handed[tabId] = { q, at: now };
    }
    await chrome.storage.local.set({ [HANDED_KEY]: handed, [LEFT_KEY]: left });
    return outcome;
  }

  async function leftForResult(tabId, q, search) {
    const left = (await chrome.storage.local.get([LEFT_KEY]))[LEFT_KEY] || {};
    left[tabId] = { q, search, at: Date.now() };
    await chrome.storage.local.set({ [LEFT_KEY]: left });
  }

  /** An extension page of this extension (the results page, its settings), never a content script. */
  const fromOwnPage = (sender) =>
    !!sender && typeof sender.url === 'string' && typeof chrome.runtime.getURL === 'function' &&
    sender.url.startsWith(chrome.runtime.getURL('')) && (!sender.id || sender.id === chrome.runtime.id);

  const onMessage = chrome.runtime.onMessage;
  const addListener = onMessage.addListener.bind(onMessage);
  onMessage.addListener = function withoutShioriMessages(listener) {
    return addListener((request, sender, sendResponse) => {
      if (request && request.shiori) return false;
      return listener(request, sender, sendResponse);
    });
  };

  addListener((request, sender, sendResponse) => {
    if (!request || !request.shiori) return false;
    if (request.shiori === 'left-for-result') {
      const tabId = (sender && sender.tab && sender.tab.id) ?? request.tabId;
      if (tabId != null && request.q && typeof request.search === 'string' && request.search.startsWith('?')) {
        leftForResult(tabId, request.q, request.search).then(() => sendResponse({ ok: true }));
        return true;
      }
      return false;
    }
    if (request.shiori === 'record-search') {
      // Into the app's list (shared with its Search), then back into the
      // settings copy the next page reads.
      if (typeof request.q !== 'string' || !request.q.trim()) return false;
      Promise.resolve()
        .then(() => shioriHost.recordSearch(request.q.trim().slice(0, 500)))
        .catch(() => {})
        .then(() => refreshSettings({ after: true }))
        .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    if (request.shiori === 'set-settings') {
      // The results page's own Settings: into the host (the app's App
      // Group, the one home for them), then a fresh copy back for the page.
      // Only the extension's own pages, never a content script: a web page
      // could otherwise move where the sign-ins go.
      if (!request.values || typeof request.values !== 'object' || !fromOwnPage(sender)) {
        sendResponse({ ok: false });
        return false;
      }
      Promise.resolve()
        .then(() => shioriHost.setSettings(request.values))
        .then(
          () => refreshSettings({ after: true }).then(readSettings),
          async () => {
            // No app to answer: keep the change here, until the app has a
            // say: only what the app's whitelist would keep, never an address.
            const judged = globalThis.ShioriSearch ? globalThis.ShioriSearch.pageSettings(request.values) : {};
            const next = { ...(await readSettings()), ...judged };
            await chrome.storage.local.set({ [SETTINGS_KEY]: next });
            return next;
          },
        )
        .then((settings) => sendResponse({ ok: true, settings }), () => sendResponse({ ok: false }));
      return true;
    }
    if (request.shiori === 'refresh-settings') {
      refreshSettings({ maxAge: PAGE_FRESH_MS }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
      return true;
    }
    if (request.shiori !== 'search') return false;
    (async () => {
      // Ask the host every time, so a switch just flipped in Settings counts
      // for the very next search. Native messaging is quick; if it isn't,
      // the cached settings answer after 400 ms (the page stays hidden
      // meanwhile, so nothing flashes). Whether the hosted page answers is
      // asked at the same time, not after: the two waits used to add up.
      const where = resultsBase();
      await Promise.race([refreshSettings(), new Promise((r) => setTimeout(r, 400))]);
      const settings = await readSettings();
      const tabId = sender && sender.tab && sender.tab.id;
      if (!settings.combinedSearch || tabId == null || !request.q) {
        sendResponse({ redirect: false });
        return;
      }
      // The hosted page: DuckDuckGo's own tab goes there (location.replace
      // in the content script). tabs.update left Safari's address bar
      // focused and selected on the Mac, as if typed, and a
      // replace takes DuckDuckGo out of Back, so there's no Back to
      // detect: the same search again in the tab is a search again (it
      // was taken for Back and left on DuckDuckGo).
      const base = await where;
      if (/^https?:/.test(base)) {
        sendResponse({ redirect: true, url: base + '?q=' + encodeURIComponent(request.q) });
        return;
      }
      // The extension page, which only tabs.update can reach (a page can't
      // load one): Back from it reloads DuckDuckGo, so that's detected.
      const back = await cameBack(tabId, request.q);
      if (back.kind === 'back') {
        sendResponse({ redirect: false });
        return;
      }
      const url = base + (back.kind === 'results' ? back.search : '?q=' + encodeURIComponent(request.q));
      try {
        await chrome.tabs.update(tabId, { url });
        sendResponse({ redirect: true });
      } catch (_) {
        sendResponse({ redirect: false });
      }
    })();
    return true;
  });

  void refreshSettings();
})();

// Where results open: the hosted search page when it answers, else the
// extension's own. A tab showing an extension page is closed when iOS
// restores a Safari it suspended (the results vanished on returning to
// Safari); a web page is restored like any other. The host is
// checked (a second at most, the answer kept a minute) so that with
// the server out of reach a search still gets results, from the extension page.
// One check at a time: a search arriving while one is under way shares it.
const SEARCH_PAGE_URL = '__SHIORI_SEARCH_PAGE_URL__';
let searchPageUp = { at: 0, ok: false };
let searchPageCheck = null;
async function resultsBase() {
  const local = chrome.runtime.getURL('search.html');
  if (!/^https?:\/\//.test(SEARCH_PAGE_URL)) return local;
  if (Date.now() - searchPageUp.at > 60_000) {
    searchPageCheck = searchPageCheck || checkSearchPage().finally(() => (searchPageCheck = null));
    await searchPageCheck;
  }
  return searchPageUp.ok ? SEARCH_PAGE_URL : local;
}

async function checkSearchPage() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  let ok = false;
  try {
    const reply = await fetch(SEARCH_PAGE_URL + '_shiori/opensearch.xml', { method: 'GET', cache: 'no-store', signal: controller.signal });
    ok = reply.ok;
  } catch (_) {}
  clearTimeout(timer);
  searchPageUp = { at: Date.now(), ok };
}

// A DuckDuckGo search starting to load: check the hosted page now, while
// DuckDuckGo answers, so the redirect doesn't wait for it afterwards.
(function prepareForSearches() {
  if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.tabs.onUpdated) return;
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    const url = changeInfo.url || (tab && tab.url) || '';
    if (changeInfo.status === 'loading' && /^https:\/\/(www\.)?duckduckgo\.com\/\?(.*&)?q=/.test(url)) void resultsBase();
  });
})();

// Shiori's own command: Open Shiori (on Safari its key is set in
// Safari → Settings → Extensions → Shiori). Opens the results page's start
// page in a new tab.
(function installShioriCommands() {
  if (typeof chrome === 'undefined' || !chrome.commands || !chrome.commands.onCommand) return;
  chrome.commands.onCommand.addListener((command) => {
    if (command !== 'open-shiori-search') return;
    resultsBase().then((url) => chrome.tabs.create({ url }));
  });
})();
