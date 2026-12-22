// Shiori's combined results page, laid out like SearXNG's: pages from
// Hister (in General, or on a tab of their own), then the web from
// SearXNG. The two engines' scores aren't comparable, so they stay in
// separate blocks. If SearXNG can't be reached on a first search, the page
// hands the search to plain DuckDuckGo, so searching never breaks.
//
// Everything from the network is added as text or attributes; no response
// HTML is ever inserted, except Hister's snippet <mark>s, rebuilt from text.
//
// Coming Back to a results page redraws it from what was fetched (kept in
// storage.local for 30 minutes) and returns to the same scroll position,
// with the same sections open. Reload fetches afresh.
(async function () {
  const S = globalThis.ShioriSearch;
  const $ = (id) => document.getElementById(id);
  // How long the web may take: SearXNG gives each engine 2.5 s, and a phone
  // on mobile data through the tailnet (an exit node especially) adds a
  // second or two. Out of reach fails at once anyway.
  const WEB_TIMEOUT_MS = 5000;
  const PAGE_CACHE_KEY = 'shioriPageCache';
  // The pictures an Images page held back from its last, unfilled row: they lead the next page.
  const CARRY_KEY = 'shioriImageCarry';
  const PAGE_CACHE_MS = 30 * 60_000;
  const PAGE_CACHE_MAX = 12;
  // Leaving the page (the sign-in, a new search, a link) cancels its
  // requests in flight: that's not a failure to report, nor a reason to go
  // to DuckDuckGo, which would take over the navigation that cancelled them.
  // beforeunload also fires for a link that never leaves (obsidian:,
  // mailto:, a download), so it counts for 3 s only; pagehide and the
  // sign-in hold until the page shows again.
  let pageLeft = false;
  let unloadingAt = 0;
  const leaving = () => pageLeft || Date.now() - unloadingAt < 3000;
  window.addEventListener('beforeunload', () => (unloadingAt = Date.now()));
  window.addEventListener('pagehide', () => (pageLeft = true));
  window.addEventListener('pageshow', () => ((pageLeft = false), (unloadingAt = 0)));

  // The results as the page arrives, before anything is drawn: a tab
  // switched in place (switchTo, below) starts from a fresh copy.
  const pristineMain = document.querySelector('main').cloneNode(true);
  // What the address says. The search (q) is the page's own; the rest
  // follow the tab, its page and its sort when a tab switches in place.
  let params = new URLSearchParams(location.search);
  const q = (params.get('q') || '').trim();
  const timeOf = (p) => (['day', 'week', 'month', 'year'].includes(p.get('time')) ? p.get('time') : '');
  const pageOf = (p) => Math.max(1, parseInt(p.get('page') || '1', 10) || 1);
  const sortOf = (p) => (p.get('hs') === 'new' ? 'new' : '');
  let time = timeOf(params);
  let page = pageOf(params);
  let histerKey = params.get('hk') || '';
  let histerSort = sortOf(params);
  // Images' Animated switch (wt=animated): a search of its own, Giphy and Bing's GIFs (S.animatedQuery).
  const animatedOf = (p) => p.get(S.ANIMATED_KEY) === 'animated';
  let animated = animatedOf(params);
  // The Notes tab's vaults (Kura's work vaults included: they're
  // searchable in Notes wherever Shiori runs): 'all', or one's name.
  let vaultParam = params.get('vault') || 'all';
  const terms = S.highlightTerms(q);
  // Your pages, notes or files: the full search of one, sorted rather than filtered by time.
  const isNoteTab = (cat) => cat === 'hister' || cat === 'vault' || cat === 'files' || cat === 'code';
  // The app's Text Size, one setting for the app and this page. Scales
  // as Dynamic Type steps body text (17 points at Large).
  const TEXT_SCALES = { xSmall: 14, small: 15, medium: 16, large: 17, xLarge: 19, xxLarge: 21, xxxLarge: 23 };
  // A Mac (not an iPad, which also says "Mac"): its system text is 13
  // points, so the page starts larger there, as the app does (TextSize.macBase).
  const IS_MAC = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
  // The hosted page (served over http(s)), not Safari's own extension page.
  const HOSTED = /^https?:$/.test(location.protocol);
  const MAC_BASE = 1.2;
  // How long All's results wait for the media services before showing without them (mixed in when they answer).
  const MEDIA_WAIT_MS = 1500;

  // The header as it was last drawn (theme and tabs), kept in localStorage
  // because that can be read before the first paint: a new search (or a
  // tab opened in a new window) loads a new page, and it should arrive with
  // its header already in place rather than blank for the half second the
  // settings can take.
  const HEADER_KEY = 'shioriHeader';
  // Whether Hister had files (the folders it watches) last time: the Files
  // tab is drawn from it at once, and asked again once the page is up.
  const FILES_KEY = 'shioriHasFiles';
  let hasFiles = false;
  try {
    hasFiles = localStorage.getItem(FILES_KEY) === '1';
  } catch (_) {}
  // The same for your repos (code-import's, metadata.source:code).
  const CODE_KEY = 'shioriHasCode';
  let hasCode = false;
  try {
    hasCode = localStorage.getItem(CODE_KEY) === '1';
  } catch (_) {}
  let header = null;
  // Counts on the Pages, Notes and Code pills (All's searches find them),
  // kept so the header's redraws (a settings change) keep them, and for
  // this browser tab's session, so the Pages, Notes and Code tabs of the
  // same search show them too (they don't run All's searches).
  const PILL_COUNTS_KEY = 'shioriPillCounts';
  const pillCountsFor = `${(params.get('q') || '').trim()}\n${params.get('time') || ''}`;
  const pillCounts = {};
  try {
    const kept = JSON.parse(sessionStorage.getItem(PILL_COUNTS_KEY) || 'null');
    if (kept && kept.for === pillCountsFor && kept.counts && typeof kept.counts === 'object') {
      for (const [cat, n] of Object.entries(kept.counts)) if (typeof n === 'string') pillCounts[cat] = n;
    }
  } catch (_) {}
  try {
    header = JSON.parse(localStorage.getItem(HEADER_KEY) || 'null');
  } catch (_) {}
  // Two arrangements: the cards with their tags up
  // on the date line, and a dense list (?layout=dense). Kept in this
  // browser, so switching tabs keeps it; ?layout=cards goes back.
  try {
    const asked = params.get('layout');
    if (asked === 'dense' || asked === 'cards') localStorage.setItem('shioriCardLayout', asked);
    document.body.classList.toggle('dense', localStorage.getItem('shioriCardLayout') === 'dense');
  } catch (_) {}
  // As the field's default too: Safari resets an autocomplete="off" field
  // to its default when the page comes back from its Back-Forward cache,
  // which left the web page's field empty after leaving for a result.
  $('q').defaultValue = q;
  $('q').value = q;
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && document.activeElement !== $('q')) $('q').value = q;
  });
  document.title = q ? `${q} – Shiori` : 'Shiori';
  if (header) drawHeader(header);
  // The background (Settings → Background, this browser's own): its signs name the pills on show.
  const BG = globalThis.ShioriBackgrounds;
  BG?.init({
    words: () => {
      const shown = [...document.querySelectorAll('#categories a')].map((a) => a.firstChild?.textContent || '');
      return shown.length ? shown : S.PILLS.map(([, name]) => name);
    },
  });
  // All's first page has the two columns (results, and the Info card
  // beside them) from the first paint: they came only when the card did,
  // so on a reload the search bar and tabs drew narrow, then snapped wide
  // a second later. The last header says whether the card is
  // on; the settings confirm it below.
  // Pages and Notes keep All's width, their right column empty, so moving
  // between them doesn't narrow the page.
  const twoColumns = (s) => !!q && s.infobox !== false && s.webResults !== false;
  // Every tab keeps All's width (Small Web, News and the rest shrank):
  // results in the first column, the second empty but for All's Info;
  // Images' tiles take both (search.css).
  const wideCat = (cat) => ['general', 'web', 'hister', 'vault', 'images', 'videos', 'news', 'smallweb', 'files', 'code', 'media'].includes(cat || 'general');
  document.body.classList.toggle('two-col', wideCat(params.get('cat')) && twoColumns(header || {}));
  document.body.dataset.cat = params.get('cat') || 'general';

  // Fresh settings from the app first (a switch just flipped should count
  // on this page), but never wait more than half a second for them.
  await Promise.race([
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ shiori: 'refresh-settings' }, () => {
          void chrome.runtime.lastError;
          resolve();
        });
      } catch (_) {
        resolve();
      }
    }),
    new Promise((resolve) => setTimeout(resolve, 500)),
  ]);
  const FOLDS_KEY = 'shioriFolds';
  // Your pages and notes in All: a page of each (as the Pages tab's), all
  // of them among the web results (mixIn).
  const ALL_COUNT = 30;
  // A page of Pages, Notes, Code or Files (as the apps and the web app load
  // them); the web's tabs keep SearXNG's own pages.
  const PAGE_SIZE = 30;
  const stored = await chrome.storage.local.get(['histerURL', PAGE_CACHE_KEY, FOLDS_KEY, 'shioriSettings']);
  // Hister's token where this device has one (the extension's background
  // hands it to its own pages; the hosted page has none: its host signs it
  // in), sent as X-Access-Token.
  const histerToken = await Promise.race([
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ shiori: 'hister-token' }, (reply) => {
          void chrome.runtime.lastError;
          resolve((reply && reply.ok && reply.token) || '');
        });
      } catch (_) {
        resolve('');
      }
    }),
    new Promise((resolve) => setTimeout(() => resolve(''), 500)),
  ]);
  const histerAuth = (headers = {}) => S.histerHeaders(histerToken, headers);
  const settings = {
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
    previewPane: true,
    previewImages: true,
    rememberOpened: true,
    // Save Web Results You Open (the hosted page only, through the gateway): off by default.
    saveOpenedWeb: false,
    // Pages you opened, shown (lifted into Your Pages): off by default,
    // they mostly cluttered things.
    showOpened: true,
    resultStyle: 'tint',
    foldRepeats: true,
    relatedByMeaning: true,
    labelSuggestions: true,
    // The build's SHIORI_OBSIDIAN_VAULT; none in a
    // public build, where notes link to Kura until the gear names one.
    obsidianVault: S.fromBuild('__SHIORI_OBSIDIAN_VAULT__'),
    niwaURL: '',
    konbiniURL: '',
    // Gemini and Gopher through the small-web gateway, and where a
    // result opens: its page, or the gemini:// link (docs/smallweb.md).
    smallwebURL: '',
    smallWebTab: true,
    smallWebOpen: 'gateway',
    safeSearch: 'off',
    pillRow: 'auto',
    ...(stored.shioriSettings || {}),
  };
  // An older build's "Hister Tab Only" choice.
  if (stored.shioriSettings && stored.shioriSettings.histerPlacement === 'tab' && !('histerInGeneral' in stored.shioriSettings)) {
    settings.histerInGeneral = false;
  }
  // How your pages, notes and opened pages stand apart: search.css keys
  // the cards' tint, bar or nothing off this.
  document.body.dataset.resultStyle = ['tint', 'solid', 'bar', 'none'].includes(settings.resultStyle) ? settings.resultStyle : 'tint';
  // Pill Row: the tabs wrap or scroll as chosen; Automatic leaves it to the width (search.css).
  document.body.dataset.pillRow = settings.pillRow === 'scroll' ? 'scroll' : 'auto';
  const histerBase = withSlash(stored.histerURL || '');
  // The gateway: on the page's own host for the hosted page (/smallweb/),
  // else its own address (the app's setting).
  const smallwebBase = withSlash(settings.smallwebAPIURL || '') || withSlash(settings.smallwebURL || '');
  const searxBase = withSlash(settings.searxngURL || '');
  // Save Web Results You Open: only on the hosted page (its /smallweb/), and only once the gateway says it never
  // replaces a page Hister holds (S.webSaveReady). Safari's own page has nothing to ask, and its extension saves what
  // you open anyway.
  let webSaveOffered = false;
  if (settings.smallwebAPIURL) {
    fetch(`${smallwebBase}api/status`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then((r) => r.json())
      .then((status) => { webSaveOffered = S.webSaveReady(status); })
      .catch(() => {});
  }
  // Media (docs/media.md): the hosted page's /jellyfin/, /plex/, /koito/ and /movary/, each adding its token there
  // (web/shim.js passes the build's list). Safari's own page has none, so no Media there.
  const mediaServices = S.mediaServicesFromBuild(settings.mediaBuild || '', location.origin + '/');
  const mediaOn = /^https?:$/.test(location.protocol) && S.mediaConfigured(mediaServices);
  // JSON asked for: Plex answers XML without it.
  const mediaGet = (service, url) => fetchJSON(url, { timeout: 15000, headers: { Accept: 'application/json' } });
  const niwaBase = withSlash(settings.niwaURL || '');
  const konbiniBase = withSlash(settings.konbiniURL || '');
  // Where the card list is fetched: Konbini itself, or (the web page,
  // which can't read another site's replies) a path on its own host.
  const konbiniAPIBase = withSlash(settings.konbiniAPIURL || '') || konbiniBase;
  // The AI endpoint: set only on the hosted page (web/shim.js), and only
  // when its build has one (SHIORI_AI=1).
  const aiBase = withSlash(settings.aiURL || '');
  // Notes come from Kura or from Hister (settings.notesSource; until the
  // person picks, Kura when one is set up). Kura: its API on the page's own
  // host for the hosted page (/kura/), else on the Kura reader's. Hister:
  // its label:vault documents, the default vault's alone (S.histerNoteDocuments).
  // Hister's other queries leave the notes out (S.histerText).
  const kuraBase = withSlash(settings.kuraAPIURL || '') || niwaBase;
  // Kura set up: the hosted page says so (web/shim.js: /kura/ is always routed); else its address.
  const kuraSetUp = 'kuraConfigured' in settings ? !!settings.kuraConfigured : !!kuraBase;
  const notesFromHister = S.notesSource(settings.notesSource || '', kuraSetUp) === 'hister';
  // Where notes can be asked at all.
  const notesBase = notesFromHister ? histerBase : kuraBase;
  // Machiya sign-in (docs/signing-in.md). In the extension: its token,
  // which the background hands to its own pages only, sent to Kura and
  // Konbini through search-core's host rule (never Hister or SearXNG,
  // never across a redirect; credentials stay 'omit'). The hosted page has
  // no token: its /kura/ and /konbini/ are on its own host, and the
  // browser's machiya_session cookie goes with them.
  const machiyaRooms = S.machiyaRooms([niwaBase, konbiniBase, kuraBase, konbiniAPIBase], [histerBase, searxBase]);
  const machiyaTokenAsked = new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ shiori: 'machiya' }, (reply) => {
        void chrome.runtime.lastError;
        resolve((reply && reply.ok && reply.token) || '');
      });
    } catch (_) {
      resolve('');
    }
  });
  const machiyaTokenReady = Promise.race([machiyaTokenAsked, new Promise((resolve) => setTimeout(() => resolve(''), 500))]);
  // The answer however late (the Mac's keychain may ask you first), for one
  // retry after a 401; at most 20 s.
  const machiyaTokenLate = Promise.race([machiyaTokenAsked, new Promise((resolve) => setTimeout(() => resolve(''), 20000))]);
  /** Whether url is on this page's own host (the hosted page's /kura/, /konbini/). */
  function sameOrigin(url) {
    try {
      return /^https?:$/.test(location.protocol) && new URL(url, location.href).origin === location.origin;
    } catch (_) {
      return false;
    }
  }
  /** A room's fetch options: the hosted page's cookie, or the extension's token where the rule allows. */
  async function roomInit(url, init, late = false) {
    if (sameOrigin(url)) return { ...init, credentials: 'same-origin' };
    // The app's id (mhs_) or the identity file's token: never Hister's token to a room.
    return S.machiyaFetchOptions(url, await (late ? machiyaTokenLate : machiyaTokenReady), machiyaRooms, init);
  }
  /**
   * What to say when a room answers 401: sign in (here, the sign-in that
   * renews this host's room cookie: S.roomSignInURL), or Settings in the extension.
   */
  function signInNote(room, error) {
    const where = sameOrigin(kuraBase) ? S.roomSignInURL(!!(error && error.helperSignIn), niwaBase, '__SHIORI_ROOMS__', location.origin, location.href) : '';
    if (where) return [`${room} asks you to sign in. `, el('a', { href: where }, 'Sign In')];
    // In the extension the app's sign-in is the one: sent and refused, it has ended.
    return error && error.sentSignIn
      ? [`${room} didn’t accept your sign-in: sign in again in the Shiori app (Settings → Account).`]
      : [`${room} asks you to sign in: Settings → Account in the Shiori app.`];
  }
  /** Notes from Kura, in Hister's shape ({documents, total}). */
  async function kuraNotes(text, options) {
    return S.kuraDocuments(await fetchJSON(S.kuraURL(kuraBase, text, options), { timeout: 8000, room: true }));
  }
  /**
   * Notes from Hister (notesSource 'hister'): its label:vault documents,
   * the default vault's alone, in the same shape; `page_key` for the next page.
   */
  async function histerNotes(text, { limit = 20, page_key = '', sort = '' } = {}) {
    const t = String(text || '').trim();
    const query = JSON.stringify({
      text: S.histerNotesText(text), limit, highlight: 'HTML',
      ...(page_key ? { page_key } : {}),
      ...(sort === 'date' || !t || t === '*' ? { sort: 'date' } : {}),
    });
    const reply = await fetchJSON(`${histerBase}search?format=json&query=${encodeURIComponent(query)}`, {
      headers: histerAuth({ Accept: 'application/json' }),
    });
    return { ...S.histerNoteDocuments(reply), page_key: (reply && reply.page_key) || '' };
  }
  // Kura's vaults (/api/vaults), for a work note's title and Obsidian vault,
  // the Notes tab's filter, and which vaults are shared (S.useVaults; until
  // it answers, every other vault is private). Asked once, only for the
  // Notes tab, where another vault's notes show.
  let kuraVaults = [];
  // Read afresh each time (no copy kept here); also before another vault's
  // note goes to Hister (S.isPrivateNoteNow). A failure throws: none shared.
  const readVaultsNow = () =>
    kuraBase ? fetchJSON(`${kuraBase}api/vaults`, { timeout: 4000, room: true }).then((r) => r && r.vaults) : Promise.resolve([]);
  const vaultsReady = () => S.loadVaults(readVaultsNow).then((list) => (list.length ? (kuraVaults = list) : list));

  // Every source can be switched off on its own (the app's Settings): Hister
  // and the vault each in General and as a tab, and the web results.
  // The pills in the order the person set, less the ones they hid
  // (settings.pills, S.orderPills); the conditions below still apply.
  const PILL_OF = { general: 'all', hister: 'pages', vault: 'notes' };
  const pillKey = (cat) => PILL_OF[cat] || cat;
  const inPillOrder = (cats) => {
    const order = S.orderPills(cats.map(([c]) => pillKey(c)), settings.pills);
    return order.map((key) => cats.find(([c]) => pillKey(c) === key));
  };
  const CATEGORIES = inPillOrder([
    // Shown as "All" (as in the app); still SearXNG's general category.
    ['general', 'All'],
    // Your pages are "Pages", as in the app; "Hister" is the server.
    ...(settings.histerTab ? [['hister', 'Pages']] : []),
    ...(settings.vaultTab && S.notesTabShown(kuraSetUp, settings.notesSource) ? [['vault', 'Notes']] : []),
    ...(settings.webResults
      ? [
          // The web alone: All without your pages and notes (no count).
          ['web', 'Web'],
          ['images', 'Images'],
          ['videos', 'Videos'],
          ['news', 'News'],
        ]
      : []),
    ...(settings.smallWebTab !== false && smallwebBase ? [['smallweb', 'Small Web']] : []),
    // The folders Hister watches and files other computers sent, once it has some.
    ...(hasFiles && histerBase ? [['files', 'Files']] : []),
    // Your repos (code-import's), once Hister has some.
    ...(hasCode && histerBase ? [['code', 'Code']] : []),
    // Your libraries and what you played (the hosted page only).
    ...(mediaOn ? [['media', 'Media']] : []),
  ]);
  // The tabs as drawn (Files and Code can join after the load: nextHeader).
  const categoryOf = (p, cats = CATEGORIES) => (cats.some(([c]) => c === p.get('cat')) ? p.get('cat') : 'general');
  let category = categoryOf(params);
  // All and Web are SearXNG's general results; Web without yours mixed in.
  let webLike = category === 'general' || category === 'web';
  const nextHeader = {
    theme: settings.theme || '',
    palette: settings.palette || '',
    categories: CATEGORIES,
    webResults: !!settings.webResults,
    textSize: settings.textSize,
    infobox: settings.showInfobox !== false,
  };
  document.body.classList.toggle('two-col', wideCat(category) && !!searxBase && twoColumns(nextHeader));
  if (JSON.stringify(nextHeader) !== JSON.stringify(header)) {
    drawHeader(nextHeader);
    try {
      localStorage.setItem(HEADER_KEY, JSON.stringify(nextHeader));
    } catch (_) {}
  }
  // Whether Hister has files, asked afresh: the Files tab comes or goes
  // with the answer, which the next page starts from.
  if (histerBase) {
    histerSearch(S.filesQuery(''), 1)
      .then((r) => {
        const found = !!(r && r.total);
        if (found === hasFiles) return;
        try {
          localStorage.setItem(FILES_KEY, found ? '1' : '0');
        } catch (_) {}
        nextHeader.categories = found ? inPillOrder([...CATEGORIES, ['files', 'Files']]) : CATEGORIES.filter(([c]) => c !== 'files');
        drawHeader(nextHeader);
        try {
          localStorage.setItem(HEADER_KEY, JSON.stringify(nextHeader));
        } catch (_) {}
      })
      .catch(() => {});
    histerSearch(S.codeQuery(''), 1)
      .then((r) => {
        const found = !!(r && r.total);
        if (found === hasCode) return;
        try {
          localStorage.setItem(CODE_KEY, found ? '1' : '0');
        } catch (_) {}
        nextHeader.categories = found ? inPillOrder([...nextHeader.categories.filter(([c]) => c !== 'code'), ['code', 'Code']]) : nextHeader.categories.filter(([c]) => c !== 'code');
        drawHeader(nextHeader);
        try {
          localStorage.setItem(HEADER_KEY, JSON.stringify(nextHeader));
        } catch (_) {}
      })
      .catch(() => {});
  }

  function link({ q: nq = q, cat = category, t = time, p = 1, hk = '', hs = histerSort, v = vaultParam, a = animated } = {}) {
    const next = new URLSearchParams({ q: nq });
    if (cat !== 'general') next.set('cat', cat);
    if (cat === 'images' && a) next.set(S.ANIMATED_KEY, 'animated');
    if (cat === 'vault' && v && v !== 'all') next.set('vault', v);
    if (t && !isNoteTab(cat) && cat !== 'media') next.set('time', t);
    if (hs && isNoteTab(cat)) next.set('hs', hs);
    if (p > 1) next.set('page', String(p));
    if (hk) next.set('hk', hk);
    return '?' + next.toString();
  }

  // --- what this page fetched, and where it was left ------------------------------

  const nav = performance.getEntriesByType('navigation')[0];
  const allCached = stored[PAGE_CACHE_KEY] || {};
  /**
   * One showing of a tab: its address, its main, what it fetched (pageState)
   * and the copy it was drawn from (cached). The page's first comes from the
   * load; each tab switched in place makes another (switchTo).
   */
  function newRun(search, main, all, reload) {
    const cached = reload ? null : fresh(all[search]) ? all[search] : null;
    const pageState = {
      hister: cached && cached.hister,
      vault: cached && cached.vault,
      web: cached && cached.web,
      meaning: cached && cached.meaning,
      answer: cached && cached.answer,
      carried: (cached && cached.carried) || null,
      y: 0,
      folds: {},
    };
    // Your pages were fetched with a count; a copy made under another count
    // (the setting changed since) is fetched again. Everything else in the
    // settings only affects how the page is drawn, so the copy still serves.
    if (cached && category === 'general' && cached.histerCount !== ALL_COUNT) pageState.hister = null;
    if (cached && category === 'general' && cached.vaultCount !== ALL_COUNT) pageState.vault = null;
    if (cached) Object.assign(pageState.folds, cached.folds || {});
    return { search, main, cached, pageState, category, webLike, page, histerKey, histerSort, vaultParam, time, landed: false, revealed: false, saveTimer: 0 };
  }
  // What's been saved for Back, as this page last wrote it (persist).
  let knownCache = allCached;
  let currentRun = newRun(location.search, document.querySelector('main'), allCached, nav && nav.type === 'reload');
  currentRun.landed = true;
  // The run on screen's: fold() and the header read them.
  let { cached, pageState } = currentRun;

  function fresh(entry) {
    return entry && Date.now() - entry.at < PAGE_CACHE_MS;
  }

  function saveState(run = currentRun) {
    clearTimeout(run.saveTimer);
    run.saveTimer = setTimeout(() => persist(run), 250);
  }
  async function persist(run = currentRun) {
    // Where it was left: only while it's the one on screen (read before the
    // wait, which a tab switching in place may outlast).
    const y = run === currentRun && run.landed ? Math.round(window.scrollY) : null;
    const all = (await chrome.storage.local.get([PAGE_CACHE_KEY]))[PAGE_CACHE_KEY] || {};
    const state = run.pageState;
    // Never a work vault's note on the device: its results
    // leave the Back copy.
    const vault = state.vault && (state.vault.documents || []).some((d) => S.isPrivateNote(d.url)) ? undefined : state.vault;
    const before = all[run.search];
    all[run.search] = {
      at: (before && before.at) || Date.now(),
      hister: state.hister,
      histerCount: ALL_COUNT,
      vault,
      vaultCount: ALL_COUNT,
      web: state.web,
      meaning: state.meaning,
      answer: state.answer,
      carried: state.carried,
      y: y ?? ((before && before.y) || 0),
      folds: state.folds,
    };
    const entries = Object.entries(all).filter(([, e]) => fresh(e));
    entries.sort(([, a], [, b]) => b.at - a.at);
    knownCache = Object.fromEntries(entries.slice(0, PAGE_CACHE_MAX));
    await chrome.storage.local.set({ [PAGE_CACHE_KEY]: knownCache });
  }
  window.addEventListener('scroll', () => saveState(), { passive: true });
  window.addEventListener('pagehide', () => persist());
  document.addEventListener('visibilitychange', () => document.hidden && persist());
  // Leaving through a link: record the position first. Leaving for a
  // result (not a tab, page or filter link on this page) is also told to
  // the background, so coming Back via DuckDuckGo returns here.
  let tabId = null;
  try {
    chrome.tabs.getCurrent((tab) => (tabId = tab ? tab.id : null));
  } catch (_) {}
  document.addEventListener(
    'click',
    (event) => {
      const a = event.target.closest('a[href]');
      if (!a) return;
      persist();
      const href = a.getAttribute('href') || '';
      if (/^https?:/i.test(href) && !href.includes('shiori=off')) {
        chrome.runtime.sendMessage(
          { shiori: 'left-for-result', q, search: location.search, tabId },
          () => void chrome.runtime.lastError,
        );
      }
    },
    true,
  );

  // --- header ------------------------------------------------------------------

  $('ddg').href = S.fallbackURL(q);
  $('search').addEventListener('submit', (event) => {
    event.preventDefault();
    hideSuggest();
    const next = $('q').value.trim();
    if (!next) return;
    if (S.hasBang(next)) location.href = S.fallbackURL(next);
    else location.href = link({ q: next, p: 1 });
  });
  $('clear').addEventListener('click', () => {
    $('q').value = '';
    $('q').focus();
    hideSuggest();
    drawRecent();
  });

  // Recent searches (the app's Settings → Results → History): one list with
  // the app's, kept in the App Group. Tapping the field shows them; typing
  // narrows them. This search joins the list, unless it's a page coming
  // Back from its saved copy.
  const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();
  let recent = settings.searchHistory
    ? (Array.isArray(settings.recentSearches) ? settings.recentSearches : [])
        .filter((s) => typeof s === 'string' && s.trim())
        .slice(0, 5)
    : [];
  if (q && settings.searchHistory && !cached && !(recent[0] && sameText(recent[0], q))) {
    recent = [q, ...recent.filter((s) => !sameText(s, q))].slice(0, 5);
    chrome.runtime.sendMessage({ shiori: 'record-search', q }, () => void chrome.runtime.lastError);
  }
  // Only while the field is empty, as in the apps: typing brings the
  // suggestions instead.
  function drawRecent() {
    const typed = $('q').value.trim();
    const shown = typed ? [] : recent.filter((s) => !sameText(s, q));
    $('recent-list').replaceChildren(
      ...shown.map((s, i) =>
        el('li', {}, el('a', { href: link({ q: s, cat: 'general', p: 1 }), role: 'option', id: `rc-${i}` }, s)),
      ),
    );
    $('recent').hidden = !shown.length || document.activeElement !== $('q') || document.body.classList.contains('home');
    if (!$('recent').hidden) $('suggest').hidden = true;
  }

  // --- Suggestions as you type (the apps and the web app have the same) --------
  // Your pages and notes whose titles fit what's typed, then searches from
  // SearXNG's autocompleter. A page or note opens; a search runs.
  let suggestToken = 0;
  let suggestTimer = 0;
  let suggestItems = [];
  let suggestActive = -1;

  function hideSuggest() {
    suggestToken++;
    $('suggest').hidden = true;
    suggestItems = [];
    suggestActive = -1;
    $('q').removeAttribute('aria-activedescendant');
  }

  // The server's aliases, for Labels in the suggestions: the labels they
  // name and the collections themselves (Hister has no call listing every
  // label). Kept an hour in this browser.
  const RULES_KEY = 'shioriRules';
  let rules = null;
  function cachedRules() {
    try {
      const stored = JSON.parse(localStorage.getItem(RULES_KEY) || 'null');
      if (stored && stored.base === histerBase && Date.now() - stored.at < 60 * 60_000) return stored.aliases;
    } catch (_) {}
    return null;
  }
  // One fetch at a time: each keystroke asks, and the first few came before
  // the first answer, each sending its own.
  let rulesLoading = null;
  function loadRules() {
    if (rules || !histerBase) return Promise.resolve(rules);
    const cached = cachedRules();
    if (cached) {
      const aliases = S.collectionAliases(cached);
      return Promise.resolve((rules = { aliases, labels: S.labelsFromAliases(aliases).labels }));
    }
    rulesLoading ??= (async () => {
      try {
        const reply = await fetchJSON(`${histerBase}api/rules`, { headers: histerAuth({ Accept: 'application/json' }) });
        const aliases = S.collectionAliases((reply && reply.aliases) || {});
        rules = { aliases, labels: S.labelsFromAliases(aliases).labels };
        try {
          localStorage.setItem(RULES_KEY, JSON.stringify({ base: histerBase, at: Date.now(), aliases }));
        } catch (_) {}
      } catch (_) {}
      return rules;
    })().finally(() => {
      rulesLoading = null;
    });
    return rulesLoading;
  }
  /** Labels and collections for what's typed, straight from the rules. */
  function labelItems(typed) {
    return rules && settings.labelSuggestions !== false ? S.labelSuggestions(typed, rules.labels, rules.aliases) : [];
  }

  function scheduleSuggest() {
    clearTimeout(suggestTimer);
    const typed = $('q').value.trim();
    if (!typed) return hideSuggest();
    // Labels are local: at once, before the Hister and web lookups.
    const now = () => {
      if ($('q').value.trim() !== typed) return;
      const labels = labelItems(typed);
      if (labels.length) drawSuggest({ labels, pages: [], notes: [], searches: [], cards: [] });
    };
    if (rules) now();
    else loadRules().then(now);
    suggestTimer = setTimeout(() => fetchSuggestions(typed), 200);
  }

  async function fetchSuggestions(typed) {
    const token = ++suggestToken;
    const queries = histerBase ? S.suggestionQueries(typed) : [];
    const webOn = settings.webResults !== false && !!searxBase && !S.hasBang(typed);
    const web = webOn
      ? fetchJSON(`${searxBase}autocompleter?q=${encodeURIComponent(typed)}`, { timeout: 3000 })
          .then((json) => S.parseAutocomplete(json, typed))
          .catch(() => [])
      : Promise.resolve([]);
    const replies = await Promise.all(queries.map((text) => histerSearch(text, 20).catch(() => null)));
    if (token !== suggestToken) return;
    const seen = new Set();
    const docs = [];
    for (const r of replies) {
      for (const d of [...((r && r.history) || []), ...((r && r.documents) || [])]) {
        if (!d || !d.url || seen.has(d.url) || !S.titleMatches(d.title, typed)) continue;
        seen.add(d.url);
        docs.push(d);
      }
    }
    const isNote = (d) => d.label === 'vault' || S.isNoteURL(d.url, niwaBase, konbiniBase);
    const notes = docs.filter(isNote).slice(0, 3);
    const pages = docs.filter((d) => !isNote(d)).slice(0, 4);
    let cards = [];
    if (notes.length) {
      try {
        cards = await konbiniCards();
      } catch (_) {}
    }
    const searches = await web;
    if (token !== suggestToken || $('q').value.trim() !== typed) return;
    await loadRules();
    drawSuggest({ labels: labelItems(typed), pages, notes, searches, cards });
  }

  function drawSuggest({ labels = [], pages, notes, searches, cards }) {
    const box = $('suggest');
    suggestItems = [];
    suggestActive = -1;
    $('q').removeAttribute('aria-activedescendant');
    const option = (content, pick, cls) => {
      const id = `sg-${suggestItems.length}`;
      const node = el('div', { class: `suggest-item ${cls}`, role: 'option', id, 'aria-selected': 'false' }, ...content);
      // mousedown, before the field's blur hides the list.
      node.addEventListener('mousedown', (e) => {
        e.preventDefault();
        pick();
      });
      suggestItems.push({ node, pick });
      return node;
    };
    const host = (url) => {
      try {
        return new URL(url).host;
      } catch (_) {
        return '';
      }
    };
    const sections = [];
    // Labels and collections first: with hundreds of labels, the quickest
    // way to one. Picking searches it (label:x, or the collection's @name).
    if (labels.length) {
      sections.push(el('p', { class: 'recent-head' }, 'Labels'));
      for (const item of labels) {
        const dot = el('span', { class: `suggest-icon dot ${item.kind}`, 'aria-hidden': 'true' });
        dot.style.setProperty('--chip', `var(--chip${S.labelChipIndex(item.query === `label:${item.name}` ? item.name : item.query)})`);
        sections.push(
          option(
            [dot, el('span', { class: 'suggest-title' }, item.name), el('span', { class: 'suggest-hint' }, item.kind)],
            () => {
              hideSuggest();
              $('q').value = item.query;
              $('search').requestSubmit();
            },
            'label',
          ),
        );
      }
    }
    if (pages.length) {
      sections.push(el('p', { class: 'recent-head' }, 'Your Pages'));
      for (const d of pages) {
        const icon = d.favicon_key
          ? el('img', { class: 'suggest-icon', src: `${histerBase}api/favicon?key=${encodeURIComponent(d.favicon_key)}`, alt: '' })
          : el('span', { class: 'suggest-icon globe', 'aria-hidden': 'true' });
        if (icon.tagName === 'IMG') icon.addEventListener('error', () => icon.replaceWith(el('span', { class: 'suggest-icon globe', 'aria-hidden': 'true' })));
        sections.push(
          option(
            [icon, el('span', { class: 'suggest-text' }, el('span', { class: 'suggest-title' }, d.title || d.url), el('span', { class: 'suggest-where' }, d.domain || host(d.url)))],
            () => {
              hideSuggest();
              const go = S.safeHref(d.url);
              if (go) location.href = go;
            },
            'page',
          ),
        );
      }
    }
    if (notes.length) {
      sections.push(el('p', { class: 'recent-head' }, 'Your Notes'));
      for (const d of notes) {
        const path = S.notePath(d.url, cards);
        const obsidian = S.obsidianURL(settings.obsidianVault, path);
        const niwa = S.niwaURL(niwaBase, path) || (/^niwa\./.test(host(d.url)) ? d.url : null);
        const place = [settings.obsidianVault || 'vault', ...(path ? path.replace(/\.md$/, '').split('/') : [])].join(' › ');
        sections.push(
          option(
            [el('span', { class: 'suggest-icon note', 'aria-hidden': 'true' }), el('span', { class: 'suggest-text' }, el('span', { class: 'suggest-title' }, d.title || path || d.url), el('span', { class: 'suggest-where' }, place))],
            () => {
              hideSuggest();
              const go = S.linkHref(obsidian || niwa || d.url, location.href);
              if (go) location.href = go;
            },
            'note',
          ),
        );
      }
    }
    if (searches.length) {
      sections.push(el('p', { class: 'recent-head' }, 'Suggestions'));
      for (const s of searches) {
        sections.push(
          option([el('span', { class: 'suggest-icon search', 'aria-hidden': 'true' }), el('span', { class: 'suggest-title' }, s)], () => {
            hideSuggest();
            $('q').value = s;
            $('search').requestSubmit();
          }, 'search'),
        );
      }
    }
    box.replaceChildren(...sections);
    box.hidden = !suggestItems.length || document.activeElement !== $('q');
    if (!box.hidden) $('recent').hidden = true;
  }

  function moveSuggest(step) {
    if (!suggestItems.length || $('suggest').hidden) return false;
    if (suggestActive >= 0) suggestItems[suggestActive].node.setAttribute('aria-selected', 'false');
    // Wraps through "none" (-1, the field itself) at either end.
    const n = suggestItems.length + 1;
    suggestActive = ((suggestActive + 1 + step + n) % n) - 1;
    if (suggestActive >= 0) {
      const { node } = suggestItems[suggestActive];
      node.setAttribute('aria-selected', 'true');
      node.scrollIntoView({ block: 'nearest' });
      $('q').setAttribute('aria-activedescendant', node.id);
    } else {
      $('q').removeAttribute('aria-activedescendant');
    }
    return true;
  }
  // --- The preview pane --------------------------------------------------------
  // In a wide window (and Settings → Preview Pane on), one of your pages or
  // notes previews beside the results, as on Hister's own page: a click on
  // its card (not its title) or its "preview" link. Hister's readable HTML
  // goes in a sandboxed frame: no scripts, no same-origin, links open in a
  // new tab. The pane is there only while it shows something: otherwise the
  // results have the whole width, as on any search page (it sat empty
  // beside them), and × closes it.
  const previewPane = (() => {
    const wide = matchMedia('(min-width: 1100px)');
    let current = null;
    const on = () => settings.previewPane !== false && wide.matches;
    function update() {
      const shown = on() && current !== null;
      document.body.classList.toggle('with-preview', shown);
      $('preview-pane').hidden = !shown;
      placeSide(); // the right column goes while the pane shows
    }
    wide.addEventListener('change', update);
    function escapeHTML(t) {
      return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    }
    // A wide table fits the pane, as in the apps (PreviewWebView): smaller
    // text, addresses and code may break anywhere, words stay whole.
    // Safari's font keywords mean nothing elsewhere: the family and the
    // footnote's size around them keep Chrome and Firefox off serif.
    // Text Size zooms the body, and WebKit lays a frame inside it out at the
    // zoomed width but draws it zoomed again (a sixth was cut off on the
    // right at 1.2). So the frame is held at zoom 1 (fitUnits) and its page
    // takes the zoom itself, which both engines lay out as they draw it.
    function pageCSS() {
      const css = getComputedStyle(document.documentElement);
      const v = (name) => css.getPropertyValue(name).trim();
      const z = parseFloat(document.body.style.zoom) || 1;
      return `:root{color-scheme:light dark${z === 1 ? '' : `;zoom:${z}`}}
        body{margin:0;padding:18px 22px 40px;font:-apple-system-body;font-family:-apple-system,system-ui,sans-serif;line-height:1.55;color:${v('--text')};background:${v('--bg')};overflow-wrap:anywhere}
        h1{font:-apple-system-title2;font-weight:700;margin:0 0 .3em}
        .meta{color:${v('--secondary')};font-size:.8125em;font:-apple-system-footnote;margin:0 0 1.2em;padding-bottom:.8em;border-bottom:1px solid ${v('--line')}}
        a{color:${v('--accent')}} img{max-width:100%;height:auto;border-radius:6px}
        svg,video,picture,figure,canvas,iframe,object,embed{max-width:100%;height:auto} figure{margin:1em 0}
        pre,code{white-space:pre-wrap}
        table{border-collapse:collapse;display:block;overflow-x:auto;font-size:.875em} td,th{border:1px solid ${v('--line')};padding:4px 6px;overflow-wrap:break-word}
        td a,td code,th a,th code{overflow-wrap:anywhere} @media (max-width:480px){table{font-size:.8em} td,th{padding:3px 4px}}`;
    }
    async function show(url, card) {
      if (current === url) return;
      current = url;
      update();
      // Previewing a page counts as opening it once it has stayed in the
      // pane a while, as in the apps: passing over a page doesn't.
      if (card) {
        const title = card.querySelector('.title')?.textContent || '';
        setTimeout(() => current === url && recordOpened(url, title), 2000);
      }
      document.querySelectorAll('.card.previewing').forEach((c) => c.classList.remove('previewing'));
      if (card) card.classList.add('previewing');
      const opens = S.safeHref(url);
      if (opens) $('preview-open').href = opens;
      else $('preview-open').removeAttribute('href');
      $('preview-open').hidden = !opens;
      $('preview-empty').hidden = true;
      const frame = $('preview-frame');
      frame.hidden = false;
      frame.srcdoc = `<!doctype html><meta charset="utf-8"><body style="background:transparent"></body>`;
      try {
        // A note from Kura, its sanitized HTML (a vault's note by its
        // vault); from Hister's readable copy when notes come from Hister.
        const other = S.noteVault(url);
        const note = other || (card && card.classList.contains('vault-card'));
        const path = note ? S.notePath(url, other ? [] : await konbiniCards()) : '';
        // Another vault's note is only ever asked of Kura.
        if (other && !(kuraBase && path && !notesFromHister)) throw new Error('A note from another vault stays in Kura.');
        const p = note && kuraBase && path && !notesFromHister
          ? { title: card?.querySelector('.title')?.textContent || url, content: ((await fetchJSON(`${kuraBase}api/note?${new URLSearchParams({ path, ...(other ? { vault: other } : {}) })}`, { timeout: 10000, room: true })) || {}).html }
          : await fetchJSON(`${histerBase}api/preview?url=${encodeURIComponent(url)}`, { timeout: 10000, headers: histerAuth() });
        if (current !== url) return;
        let host = url;
        try {
          host = new URL(url).host;
        } catch (_) {}
        const added = Number(p.added) ? S.shortDate(new Date(Number(p.added) * 1000).toISOString()) : '';
        frame.srcdoc =
          `<!doctype html><html><head><meta charset="utf-8">` +
          // No referrer: a page's images never learn which page is previewed;
          // Images in Previews off: they don't load at all.
          `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${settings.previewImages === false ? 'data:' : '* data:'}; style-src 'unsafe-inline'">` +
          `<meta name="referrer" content="no-referrer">` +
          `<base target="_blank"><style>${pageCSS()}</style></head><body>` +
          `<h1>${escapeHTML(p.title || url)}</h1><p class="meta">${escapeHTML(host)}${added ? ' · Added ' + escapeHTML(added) : ''}</p>` +
          `${p.content || ''}</body></html>`;
      } catch (_) {
        if (current !== url) return;
        frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>${pageCSS()}</style><p class="meta">Nogon couldn't show a preview of this page.</p>`;
      }
    }
    function clear() {
      current = null;
      document.querySelectorAll('.card.previewing').forEach((c) => c.classList.remove('previewing'));
      $('preview-frame').hidden = true;
      $('preview-open').hidden = true;
      $('preview-empty').hidden = false;
      update();
    }
    // Escape closes it too: the keyboard block below (vi keys) handles it.
    document.addEventListener(
      'click',
      (event) => {
        if (!on() || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        const card = event.target.closest('.card[data-preview]');
        if (!card) return;
        const a = event.target.closest('a[href]');
        // A note's title is its preview; other titles and links go where they go.
        if (a && !a.classList.contains('note-title')) return;
        event.preventDefault();
        event.stopPropagation();
        show(card.dataset.preview, card);
      },
      true,
    );
    $('preview-close').addEventListener('click', clear);
    update();
    return { update, clear, show, on, isOpen: () => current !== null };
  })();

  // A card opens from anywhere on it, as its title does (the preview pane,
  // when it's on, has taken its own clicks first). Its links, chips and
  // buttons keep theirs, and a drag that selects text opens nothing.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const card = event.target.closest && event.target.closest('.card');
    if (!card || event.target.closest('a[href], button, input, select, summary, label')) return;
    const title = card.querySelector('a.title[href]');
    if (!title) return;
    const selected = getSelection();
    if (selected && !selected.isCollapsed && card.contains(selected.anchorNode)) return;
    title.click();
  });

  // --- The AI endpoint (docs/ai.md), for the AI Answer ----------------------
  // On this page's own host: only the hosted page has one (web/shim.js sets
  // aiURL, when built with SHIORI_AI=1), so the extension page never offers
  // it, nor a build without it. The cards have no Summarize (the owner's
  // call): the web app's ✦ and the apps' Summarize stay.
  /** The AI endpoint's status, once per page: null when there's none (or it's down). */
  const aiStatus = aiBase ? fetchJSON(`${aiBase}status`, { timeout: 4000 }).catch(() => null) : Promise.resolve(null);

  /** POST to the AI endpoint; the reply, or throws `{message}` in the page's words. */
  async function aiPost(path, body, isReply) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let r;
    try {
      r = await fetch(`${aiBase}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
        signal: controller.signal,
      });
    } catch (_) {
      throw { message: S.summaryError(0, '', '') };
    } finally {
      clearTimeout(timer);
    }
    let reply = null;
    try {
      reply = await r.json();
    } catch (_) {}
    if (!r.ok || !reply || !isReply(reply)) throw { message: S.summaryError(r.status, reply && reply.error, reply && reply.message) };
    return reply;
  }

  // --- vi keys (the apps and the web app have the same set) ----------------------
  // j/k move through the results, h/l through the tabs, Enter/o opens, p
  // previews, gg/G top and bottom, / the search field, Esc backs out, y
  // copies the link, ? lists them. Never while typing in a field, a dialog
  // is open, or Meta/Ctrl/Alt is held (S.vimKey decides).
  const keyboard = (() => {
    let state = {};
    let current = null;
    let help = null;
    const inField = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const cards = () =>
      [...document.querySelectorAll('main:not(.tab-snapshot) .card')].filter((c) => c.offsetParent !== null && !c.closest('#skeleton'));
    function mark(card) {
      if (current) current.classList.remove('kbd-current');
      current = card || null;
      if (!current) return;
      current.classList.add('kbd-current');
      current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    function move(step) {
      const list = cards();
      if (!list.length) return;
      const at = list.indexOf(current);
      if (at < 0) return mark(step > 0 ? list[0] : list[list.length - 1]);
      mark(list[Math.max(0, Math.min(list.length - 1, at + step))]);
    }
    function tab(step) {
      const tabs = [...document.querySelectorAll('#categories a')];
      const at = tabs.findIndex((a) => a.getAttribute('aria-current') === 'page');
      const next = tabs[at + step];
      if (at >= 0 && next) goTo(next.href);
    }
    const urlOf = (card) => card.dataset.preview || card.querySelector('a.title')?.href || '';
    function open(card) {
      const title = card && card.querySelector('a.title');
      if (title) title.click();
    }
    function preview(card) {
      if (card.dataset.preview && previewPane.on()) previewPane.show(card.dataset.preview, card);
      else open(card);
    }
    function toast(text) {
      const t = el('div', { class: 'kbd-toast', role: 'status' }, text);
      document.body.append(t);
      setTimeout(() => t.remove(), 2000);
    }
    async function copy(card) {
      const url = urlOf(card);
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        toast('Link copied');
      } catch (_) {
        toast("Couldn't copy the link");
      }
    }
    const KEYS = [
      ['j / k', 'Next / previous result'], ['h / l', 'Previous / next tab'], ['Enter, o', 'Open the result'],
      ['p', 'Preview it'], ['gg / G', 'First / last result'], ['/, ⌘K', 'Search'], ['Esc', 'Leave the field, close the preview'],
      ['y', 'Copy the link'], ['?', 'These keys'],
    ];
    function toggleHelp() {
      if (help) {
        help.remove();
        help = null;
        return;
      }
      help = el(
        'div',
        { class: 'kbd-help', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Keyboard shortcuts' },
        el('h2', {}, 'Keyboard'),
        el('dl', {}, ...KEYS.flatMap(([k, what]) => [el('dt', {}, el('kbd', {}, k)), el('dd', {}, what)])),
      );
      document.body.append(help);
    }
    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      const typing = inField(event.target);
      const r = S.vimKey(state, {
        key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey,
        altKey: event.altKey, inField: typing, now: Date.now(),
      });
      state = r.state;
      if (!r.action) return;
      // Enter on a focused link or button is that link's or button's.
      if (event.key === 'Enter' && event.target.closest && event.target.closest('a[href], button, summary')) return;
      const card = current && current.isConnected ? current : null;
      switch (r.action) {
        case 'next': move(1); break;
        case 'prev': move(-1); break;
        case 'tabPrev': tab(-1); break;
        case 'tabNext': tab(1); break;
        case 'top': { const l = cards(); if (l.length) mark(l[0]); break; }
        case 'bottom': { const l = cards(); if (l.length) mark(l[l.length - 1]); break; }
        case 'open': if (!card) return; open(card); break;
        case 'preview': if (!card) return; preview(card); break;
        case 'copy': if (!card) return; copy(card); break;
        case 'focusSearch': caretToEnd($('q')); break;
        case 'help': toggleHelp(); break;
        case 'escape':
          if (help) toggleHelp();
          else if (typing) event.target.blur();
          else if (previewPane.isOpen()) previewPane.clear();
          else mark(null);
          break;
        default: return; // 'label', 'delete': not on this page
      }
      event.preventDefault();
    });
    return { mark };
  })();

  // The comparison's leftover choice (the wide layout won).
  try {
    localStorage.removeItem('shioriLayout');
  } catch (_) {}

  // Keeps the side Info card level with the first result (alignInfo, below).
  // Its sections too: a late change inside them (the web font arriving)
  // moves the first result without changing main's size.
  const aligner = new ResizeObserver(() => alignInfo());
  const watched = (main) => [main, ...['hister', 'vault', 'web', 'infobox-slot'].map((id) => main.querySelector(`#${id}`))];
  const watchMain = (main) => watched(main).forEach((el) => aligner.observe(el));
  const unwatchMain = (main) => watched(main).forEach((el) => aligner.unobserve(el));
  watchMain(currentRun.main);
  document.fonts?.ready.then(() => { alignInfo(); alignField(); });
  addEventListener('resize', () => { alignInfo(); alignField(); });
  // The field follows the column it's over: the layout classes (two-col,
  // with-preview, home) and the zoom both change it without a resize.
  let fieldFrame = 0;
  new MutationObserver(() => {
    if (!fieldFrame) fieldFrame = requestAnimationFrame(() => { fieldFrame = 0; alignField(); });
  }).observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
  new ResizeObserver(() => alignField()).observe($('brand'));

  // --- Settings (the gear): the app's options for this page ---------------------
  // The house's sheet (vaultkit v0.32): ✕ Cancel, the title, ✓ Save. A change
  // previews at once (theme, mode, text size); nothing is kept until Save,
  // which sends them once to the app's App Group through the background (so
  // the app and this page share one set) and to the account, then redraws
  // the page if one needs it. Cancel, Esc, the backdrop, a link in it or the
  // page going away put everything back.
  // The house's five sizes, as the account keeps them (HOUSE_STEPS.apple).
  const HOUSE_SIZE_CHOICES = [['xSmall', 'Extra Small'], ['small', 'Small'], ['system', 'Standard'], ['xLarge', 'Large'], ['xxLarge', 'Extra Large']];
  // The house's order, as the app's Settings: Appearance first (it follows
  // the person), then Shiori's own; Account and About close the sheet. A
  // row that `needs` another shows only while that one is on.
  const SETTINGS_ROWS = [
    // These follow the person (the hosted page's own contact; Safari's
    // page through the app), but this browser's own size.
    ['Appearance', [
      { key: 'palette', label: 'Theme', options: Object.entries(S.PALETTES).map(([key, p]) => [key, p.name]) },
      { key: 'theme', label: 'Mode', options: [['system', 'System'], ['day', 'Light'], ['night', 'Dark']] },
      { key: 'textSize', label: 'Text Size', options: HOUSE_SIZE_CHOICES },
      ...(HOSTED ? [{ action: 'device-size' }] : []),
    ], () => `Follows you when signed in${HOSTED ? ', except This Device’s Size' : ''}. ${prefsStateLine()}`],
    // Their order, and which show (S.pillEditor).
    ['Pills', [
      { key: 'pillRow', label: 'Pill Row', options: [['auto', 'Automatic'], ['scroll', 'One Row']] },
      { action: 'pills' },
    ], () => 'Automatic wraps to a second row; One Row scrolls sideways.'],
    ['Web', [
      { key: 'webResults', label: 'Web Results' },
      { key: 'showInfobox', label: 'Info Box', needs: 'webResults' },
      { key: 'showRelated', label: 'Related Searches', needs: 'webResults' },
      { key: 'showThumbnails', label: 'Thumbnails', needs: 'webResults' },
      { key: 'aiAnswer', label: 'AI Answer', needs: 'webResults' },
      { key: 'safeSearch', label: 'Safe Search', options: [['off', 'Off'], ['moderate', 'Moderate'], ['strict', 'Strict']], needs: 'webResults' },
    ]],
    ['Small Web', [
      { key: 'smallWebTab', label: 'Small Web' },
      { key: 'smallWebOpen', label: 'Open Results', options: [['gateway', 'Through the Gateway'], ['direct', 'In a Gemini App']], needs: 'smallWebTab' },
    ]],
    ['Your Pages and Notes', [
      { key: 'histerInGeneral', label: 'Your Pages in All' },
      { key: 'vaultInGeneral', label: 'Your Notes in All' },
      { key: 'histerTab', label: 'Pages Tab' },
      { key: 'vaultTab', label: 'Notes Tab' },
      // This device's own (never the account's), as Kura's address is.
      { key: 'notesSource', label: 'Notes From', options: [['kura', 'Kura'], ['hister', 'Nogon']] },
    ], () => 'From Nogon: your default vault’s notes only.'],
    ['Results', [
      { key: 'resultStyle', label: 'Result Style', options: [['tint', 'Tint'], ['solid', 'Solid'], ['bar', 'Left Bar'], ['none', 'None']] },
      { key: 'foldRepeats', label: 'Fold Repeated Sites' },
      { key: 'relatedByMeaning', label: 'Related by Meaning' },
    ], () => 'Related by Meaning lists more of your pages about your search, whatever their words, where Nogon has semantic search.'],
    ['Opening', [
      { key: 'previewPane', label: 'Preview Pane' },
      { key: 'previewImages', label: 'Images in Previews' },
    ], () => 'Preview Pane is this device’s own; the rest follow you when signed in.'],
    ['History', [
      { key: 'searchHistory', label: 'Recent Searches' },
      { action: 'clear-recent', label: 'Clear Recent Searches' },
      { key: 'labelSuggestions', label: 'Labels in Suggestions' },
      { key: 'rememberOpened', label: 'Remember What You Open' },
      { key: 'showOpened', label: 'Show Opened' },
      { key: 'saveOpenedWeb', label: 'Save Web Results You Open', when: () => webSaveOffered },
    ], () => (webSaveOffered ? 'Save Web Results You Open adds a web result you open to Nogon.' : '')],
  ];
  const LOOK_KEYS = ['theme', 'palette', 'textSize', 'previewPane', 'pillRow'];
  // Settings → Pills: whether the pills' editor is open.
  let pillsOpen = false;
  // What a choice shows while it was never set.
  // Notes From: until chosen, Kura when one is set up (S.notesSource).
  const CHOICE_DEFAULTS = { theme: 'system', palette: 'tokyo-night', notesSource: S.notesSource('', kuraSetUp) };
  const saving = [];
  let redraw = false;
  // While the Settings sheet is open: the settings as they were, and what changed.
  let sheetDraft = null;

  // Who Hister says is signed in (S.histerAccount from /api/profile), on
  // the hosted page only: its host signs Hister's calls in. Asked once per
  // page, when the sheet first opens; nothing while Hister has no users.
  let account = null;
  let accountAsked = false;
  function askAccount() {
    if (accountAsked || !histerBase || !sameOrigin(histerBase)) return;
    accountAsked = true;
    fetch(`${histerBase}api/profile`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(async (r) => {
        let json = null;
        try {
          json = JSON.parse((await r.text()) || 'null');
        } catch (_) {}
        return S.histerAccount(r.status, json);
      })
      .catch(() => ({ state: 'none' }))
      .then((a) => {
        account = a;
        if (a.state !== 'none') drawSettings();
      });
  }

  function accountGroup() {
    if (!account || account.state === 'none') return [];
    const sessions = S.histerSessionsURL('__SHIORI_ROOMS__', location.origin);
    const signIn = S.histerSignInURL('__SHIORI_ROOMS__', location.origin, location.href);
    // Sign Out posts to the helper on this host (it ends the session here
    // and in every room); Sessions… is its page for every device's.
    const signOut = el('form', { method: 'post', action: '/machiya/signout', class: 'sign-out' },
      el('button', { type: 'submit', class: 'link' }, 'Sign Out'));
    const rows = account.state === 'in'
      ? [el('div', { class: 'setting' }, el('span', {}, 'Signed in as ', el('strong', {}, account.name)), signOut),
        sessions ? el('div', { class: 'setting' }, el('span', {}, 'Other Devices'), el('a', { href: sessions }, 'Sessions…')) : null]
      : [el('div', { class: 'setting' }, el('span', {}, 'Not signed in'), signIn ? el('a', { href: signIn }, 'Sign In') : null)];
    return [el('h3', { class: 'group-title' }, 'Account'), el('div', { class: 'group' }, ...rows.filter(Boolean))];
  }

  /** Settings → Background: a scene, the rain, your picture or video (backgrounds.js; this browser's own). */
  function backgroundGroup() {
    if (!BG) return [];
    const rows = BG.rows({
      buttonClass: 'link',
      redraw: () => $('settings').open && drawSettings(),
      row: (label, control, id, extra) =>
        el('div', { class: `setting${extra ? ` ${extra}` : ''}` }, id ? el('label', { for: id }, label) : el('span', {}, label), control),
    });
    return [
      el('h3', { class: 'group-title' }, 'Background'),
      el('div', { class: 'group' }, ...rows.filter((r) => r.classList.contains('setting'))),
      ...rows.filter((r) => !r.classList.contains('setting')),
      el('p', { class: 'group-foot' }, 'Your picture or video stays in this browser. Frosted shows more of it, with softer text.'),
    ];
  }

  function drawSettings() {
    askAccount();
    const body = [];
    for (const [title, rows, foot] of SETTINGS_ROWS) {
      body.push(el('h3', { class: 'group-title' }, title));
      const group = el('div', { class: 'group' });
      for (const row of rows) {
        if (row.action === 'device-size') {
          // "Use This Device's Size": the rooms' cookie, this browser's own.
          const own = S.deviceTextSize(document.cookie);
          const use = el('input', { id: 'setting-device-size', type: 'checkbox', role: 'switch', class: 'switch' });
          use.checked = !!own;
          use.addEventListener('change', () => {
            setDeviceTextSize(use.checked ? S.houseValue('textSize', settings.textSize) || 'standard' : '');
            drawSettings();
          });
          group.append(el('div', { class: 'setting' }, el('label', { for: 'setting-device-size' }, 'Use This Device’s Size'), use));
          if (own) {
            const pick = el('select', { id: 'setting-device-pick' });
            for (const [value, text] of HOUSE_SIZE_CHOICES) {
              const option = el('option', { value: S.houseValue('textSize', value) }, text);
              if (value === own) option.selected = true;
              pick.append(option);
            }
            pick.addEventListener('change', () => setDeviceTextSize(pick.value));
            group.append(el('div', { class: 'setting' }, el('label', { for: 'setting-device-pick' }, 'This Device’s Size'), pick));
          }
          continue;
        }
        // A dependent row shows only while what it needs is on.
        if (row.needs && !settings[row.needs]) continue;
        // One the page can't offer here.
        if (row.when && !row.when()) continue;
        const id = `setting-${row.key || row.action}`;
        let control;
        if (row.action === 'pills') {
          const items = S.PILLS.filter(([key]) => key !== 'opened' && (key !== 'files' || hasFiles) && (key !== 'code' || hasCode) && (key !== 'media' || mediaOn));
          // The editor opens in place from one row ("10 of 12 Shown"): a dozen
          // rows of arrows and switches made Pills the longest group. Open or
          // shut stays so across the sheet's redraws.
          const shown = items.filter(([key]) => !(settings.pills || []).includes('-' + key)).length;
          const label = () => `${shown} of ${items.length} Shown ${pillsOpen ? '⌄' : '›'}`;
          const value = el('span', { class: 'value' }, label());
          const opener = el('button', { type: 'button', class: 'setting pills-open', 'aria-expanded': String(pillsOpen) }, el('span', {}, 'Pills'), value);
          group.append(opener);
          const editor = el('div', { hidden: !pillsOpen });
          opener.addEventListener('click', () => {
            pillsOpen = !pillsOpen;
            editor.hidden = !pillsOpen;
            opener.setAttribute('aria-expanded', String(pillsOpen));
            value.textContent = label();
          });
          group.append(editor);
          editor.append(
            S.pillEditor(items, settings.pills, (next, control) => {
              change({ pills: next });
              // The sheet was redrawn: the keyboard stays on what was used.
              const again = [...$('settings-body').querySelectorAll('.pill-editor [aria-label]')].find((n) => n.getAttribute('aria-label') === control);
              (again && !again.disabled ? again : $('settings-body').querySelector('.pill-editor .switch'))?.focus();
            }),
          );
          continue;
        }
        if (row.action === 'clear-recent') {
          control = el('button', { type: 'button', class: 'link', id, disabled: !recent.length || !settings.searchHistory }, row.label);
          control.addEventListener('click', () => {
            recent = [];
            change({ clearRecentSearches: true });
          });
          group.append(el('div', { class: 'setting' }, control));
          continue;
        }
        if (row.options) {
          control = el('select', { id });
          for (const [value, text] of row.options) {
            const option = el('option', { value: String(value) }, text);
            // '' is never a choice (Notes From until picked): its default shows.
            const current = settings[row.key] === '' && row.key in CHOICE_DEFAULTS ? CHOICE_DEFAULTS[row.key] : settings[row.key];
            if (String(current ?? CHOICE_DEFAULTS[row.key] ?? '') === String(value)) option.selected = true;
            control.append(option);
          }
          control.addEventListener('change', () => {
            const raw = control.value;
            change({ [row.key]: typeof row.options[0][0] === 'number' ? Number(raw) : raw });
          });
        } else {
          control = el('input', { id, type: 'checkbox', role: 'switch', class: 'switch' });
          control.checked = !!settings[row.key];
          control.addEventListener('change', () => change({ [row.key]: control.checked }));
        }
        group.append(el('div', { class: 'setting' }, el('label', { for: id }, row.label), control));
      }
      body.push(group);
      if (foot) body.push(el('p', { class: 'group-foot' }, foot()));
      // Background follows Appearance (the web app's Appearance page holds both).
      if (title === 'Appearance') body.push(...backgroundGroup());
    }
    // Account (the hosted page's) and About close the sheet, in the house's order.
    body.push(...accountGroup());
    // The source, as AGPL-3.0 section 13 asks of a page served over the
    // network: only when the build names it (SHIORI_SOURCE_URL).
    const source = S.sourceLink(S.fromBuild('__SHIORI_SOURCE_URL__'));
    if (source) {
      body.push(el('h3', { class: 'group-title' }, 'About'));
      body.push(
        el('div', { class: 'group' },
          el('div', { class: 'setting' }, el('span', {}, 'Source'), el('a', { href: source, target: '_blank', rel: 'noopener noreferrer' }, 'View the source')),
          el('div', { class: 'setting' }, el('span', {}, 'License'), el('span', {}, S.LICENSE))),
      );
    }
    $('settings-body').replaceChildren(...body);
  }

  // --- Settings that follow the person (machiya docs/contracts/prefs.md) ----------
  // The hosted page keeps them in step with the account itself, as the web
  // app does (the same rules, S.prefsSync); Safari's own page has them from
  // the app, which does it there.
  const PREFS_PENDING = 'machiyaPrefsPending';
  const PREFS_SEEN = 'machiyaPrefsSeen';
  const PREFS_LOCAL = 'shioriPrefsLocal';
  let prefsState = HOSTED ? 'checking' : 'app';
  let prefsRunning = null;
  let prefsTimer = 0;
  const readStore = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (_) {
      return null;
    }
  };
  const writeStore = (key, value) => {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {}
  };
  function prefsStateLine() {
    return {
      app: 'Shiori’s app keeps these in step with your account.',
      local: 'These stay in this browser.',
      synced: 'Signed in: these follow you.',
      signedOut: 'Sign in (Account, below) and these follow you; until then they stay in this browser.',
      unavailable: 'Sign-in is unavailable right now: these stay in this browser, and go once it answers.',
    }[prefsState] || 'Checking…';
  }
  /** The account's preferences on this host (the helper's /machiya/api/prefs): {status, snapshot}; never throws. */
  async function prefsCall(method, { rev, values } = {}) {
    try {
      const headers = { Accept: 'application/json' };
      if (rev != null) headers['If-None-Match'] = `"${rev}"`;
      if (values) headers['Content-Type'] = 'application/json';
      const r = await fetch(`${location.origin}/machiya/api/prefs`, {
        method, headers, credentials: 'same-origin', cache: 'no-store', body: values ? JSON.stringify({ prefs: values }) : undefined,
      });
      if (r.status !== 200) return { status: r.status };
      const reply = await r.json();
      return { status: 200, snapshot: { rev: reply.rev, prefs: reply.prefs || {}, updated: reply.updated || {} } };
    } catch (_) {
      return { status: 0 };
    }
  }
  const stateOf = (status) => (status === 200 || status === 304 ? 'synced' : status === 401 ? 'signedOut' : 'unavailable');
  function contactAccount() {
    if (!HOSTED) return Promise.resolve(prefsState);
    // Hister's own sign-in has no account store to ask: settings stay in this browser.
    if (!S.accountSync()) return Promise.resolve((prefsState = 'local'));
    prefsRunning ||= contactOnce().finally(() => (prefsRunning = null));
    return prefsRunning;
  }
  /** The settings this device keeps: not the sheet's preview, until Save. */
  const keptSettings = () => (sheetDraft ? sheetDraft.before : settings);
  async function contactOnce() {
    const now = S.accountValues(keptSettings());
    const pending = readStore(PREFS_PENDING) || {};
    const last = readStore(PREFS_LOCAL);
    if (last) {
      for (const key of new Set([...Object.keys(now), ...Object.keys(last)])) if (now[key] !== last[key]) pending[key] = now[key] ?? null;
    }
    const seen = readStore(PREFS_SEEN);
    let answer;
    if (Object.keys(pending).length) {
      const put = await prefsCall('PUT', { values: pending });
      if (put.status === 200) {
        answer = put.snapshot;
        writeStore(PREFS_PENDING, null);
      } else if (put.status === 400) {
        writeStore(PREFS_PENDING, null);
        const got = await prefsCall('GET');
        if (got.status !== 200) return (prefsState = stateOf(got.status));
        answer = got.snapshot;
      } else {
        writeStore(PREFS_PENDING, pending);
        writeStore(PREFS_LOCAL, now);
        return (prefsState = stateOf(put.status));
      }
    } else {
      const got = await prefsCall('GET', { rev: seen ? seen.rev : undefined });
      if (got.status === 304) {
        writeStore(PREFS_LOCAL, now);
        return (prefsState = 'synced');
      }
      if (got.status !== 200) return (prefsState = stateOf(got.status));
      answer = got.snapshot;
    }
    const { apply, send } = S.prefsSync({ mine: now, seen, answer });
    const values = {};
    for (const [key, value] of Object.entries(S.localValues(apply, { mine: keptSettings().textSize, defaults: { textSize: 'system' } }))) {
      if (value !== undefined && JSON.stringify(value) !== JSON.stringify(keptSettings()[key])) values[key] = value;
    }
    if (Object.keys(values).length) change(values, { fromAccount: true });
    if (Object.keys(send).length) {
      const put = await prefsCall('PUT', { values: send });
      if (put.status === 200) answer = put.snapshot;
      else writeStore(PREFS_PENDING, send);
    }
    writeStore(PREFS_SEEN, answer);
    writeStore(PREFS_LOCAL, S.accountValues(keptSettings()));
    return (prefsState = 'synced');
  }
  /** "Use This Device's Size": the rooms' cookie in this browser (the house's words); '' clears it. */
  function setDeviceTextSize(house) {
    const domain = S.houseDomain(location.hostname);
    const tail = `; path=/; samesite=lax${domain ? `; domain=${domain}` : ''}`;
    document.cookie = house ? `machiya_textSizeDevice=${encodeURIComponent(house)}; max-age=31536000${tail}` : `machiya_textSizeDevice=; max-age=0${tail}`;
    applyLook(settings.theme, settings.textSize, settings.palette);
  }

  function change(values, { fromAccount = false } = {}) {
    if (sheetDraft && !fromAccount) {
      // Previewed: kept only on Save.
      Object.assign(settings, values);
      Object.assign(sheetDraft.values, values);
      if (values.searchHistory === false) recent = [];
      if (Object.keys(values).some((k) => LOOK_KEYS.includes(k))) {
        applyLook(settings.theme, settings.textSize, settings.palette);
        previewPane.update();
      }
      return drawSettings();
    }
    // The account's answer is kept at once, sheet or not.
    if (sheetDraft) Object.assign(sheetDraft.before, values);
    keepSettings(values, { fromAccount });
  }
  function keepSettings(values, { fromAccount = false } = {}) {
    // A setting that follows the person goes to the account soon after (hosted page).
    if (HOSTED && !fromAccount && Object.keys(values).some((k) => ['theme', 'palette', 'textSize', 'pills'].includes(k) || Object.hasOwn(S.prefsShioriKeys(), k))) {
      clearTimeout(prefsTimer);
      prefsTimer = setTimeout(() => void contactAccount().then(() => $('settings').open && drawSettings()), 800);
    }
    Object.assign(settings, values);
    if (values.searchHistory === false) recent = [];
    if (Object.keys(values).some((k) => !LOOK_KEYS.includes(k) && k !== 'clearRecentSearches')) redraw = true;
    if (Object.keys(values).some((k) => LOOK_KEYS.includes(k))) {
      applyLook(settings.theme, settings.textSize, settings.palette);
      previewPane.update();
      try {
        const copy = JSON.parse(localStorage.getItem(HEADER_KEY) || 'null');
        if (copy) localStorage.setItem(HEADER_KEY, JSON.stringify({ ...copy, theme: settings.theme || '', palette: settings.palette || '', textSize: settings.textSize }));
      } catch (_) {}
    }
    saving.push(
      new Promise((resolve) =>
        chrome.runtime.sendMessage({ shiori: 'set-settings', values }, () => {
          void chrome.runtime.lastError;
          resolve();
        }),
      ),
    );
    drawSettings();
  }

  // The Machiya rooms: a switcher beside the gear, with
  // the addresses the build stamped in (scripts/rooms-stamp.py).
  // Rooms switched off in the house's settings (machiya_show_*) stay out.
  const hiddenRooms = S.houseSettings(document.cookie).hidden;
  // Its last row is the page's own Settings, as the rooms end theirs.
  // Shiori is this page ("here") where it's served over http(s): the
  // hosted page; Safari's own page has no such address and leaves it out.
  const switcher = S.roomsSwitcher(S.rooms('__SHIORI_ROOMS__', /^https?:$/.test(location.protocol) ? location.origin : '').filter((r) => r.key === 'shiori' || !hiddenRooms.includes(r.key)), 'shiori', {
    settings: { href: '#settings', open: () => $('settings-open').click() },
  });
  if (switcher) $('settings-open').before(switcher);

  $('settings-open').addEventListener('click', () => {
    if ($('settings').open) return;
    sheetDraft = { before: JSON.parse(JSON.stringify(settings)), values: {}, recent: [...recent], device: S.deviceTextSize(document.cookie), saved: false };
    BG?.begin();
    // Opening Settings asks the account afresh (the hosted page); the state line follows.
    void contactAccount().then(() => $('settings').open && drawSettings());
    drawSettings();
    $('recent').hidden = true;
    $('settings').showModal();
    document.documentElement.classList.add('dialog-open');
    // The title, not Cancel: a ring on Cancel looked like a pressed button.
    $('settings-title').focus();
  });
  $('settings-cancel').addEventListener('click', () => $('settings').close());
  // Save: what changed, sent once (Safari's page through the app's set-settings).
  $('settings-save').addEventListener('click', () => {
    if (!sheetDraft) return;
    sheetDraft.saved = true;
    const values = {};
    for (const [key, value] of Object.entries(sheetDraft.values)) {
      if (key === 'clearRecentSearches' || JSON.stringify(value) !== JSON.stringify(sheetDraft.before[key])) values[key] = value;
    }
    if (Object.keys(values).length) keepSettings(values);
    // The background is kept here before any reload below.
    if (BG) saving.push(BG.save());
    $('settings').close();
  });
  /** Closed without Save: the settings, recent searches and this device's size as they were. */
  function revertSettings(draft) {
    for (const key of Object.keys(settings)) if (!(key in draft.before)) delete settings[key];
    Object.assign(settings, draft.before);
    recent = draft.recent;
    if (S.deviceTextSize(document.cookie) !== draft.device) setDeviceTextSize(draft.device);
    else applyLook(settings.theme, settings.textSize, settings.palette);
    previewPane.update();
    void BG?.cancel();
  }
  // The page going away (a link in the sheet, the tab closing) is a Cancel.
  addEventListener('pagehide', () => $('settings').open && $('settings').close());
  // The account's settings on load (after the first draw: the cookies and
  // this browser's copy paint it) and on return after 30 s or more away.
  if (HOSTED) {
    let prefsAt = Date.now();
    setTimeout(() => void contactAccount(), 0);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - prefsAt < 30_000) return;
      prefsAt = Date.now();
      void contactAccount();
    });
  }
  $('settings').addEventListener('close', async () => {
    const draft = sheetDraft;
    sheetDraft = null;
    document.documentElement.classList.remove('dialog-open');
    if (draft && !draft.saved) return revertSettings(draft);
    await Promise.all(saving);
    if (redraw) location.replace(location.href);
  });
  // A tap on the dimmed backdrop closes the sheet too.
  $('settings').addEventListener('click', (event) => {
    if (event.target === $('settings')) $('settings').close();
  });

  $('q').addEventListener('focus', () => {
    drawRecent();
    if ($('q').value.trim() && $('q').value.trim() !== q) scheduleSuggest();
  });
  $('q').addEventListener('input', () => {
    drawRecent();
    scheduleSuggest();
  });
  // Leaving the field hides the lists, but not before a tap on them lands.
  $('q').addEventListener('blur', () =>
    setTimeout(() => {
      $('recent').hidden = true;
      hideSuggest();
    }, 150),
  );
  $('q').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // A list open: Escape closes it (and only that; the next one leaves the field).
      if (!$('recent').hidden || !$('suggest').hidden) event.preventDefault();
      $('recent').hidden = true;
      hideSuggest();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (moveSuggest(event.key === 'ArrowDown' ? 1 : -1)) event.preventDefault();
    } else if (event.key === 'Enter' && suggestActive >= 0 && suggestItems[suggestActive]) {
      event.preventDefault();
      suggestItems[suggestActive].pick();
    }
  });
  $('time').addEventListener('change', () => goTo(link({ t: $('time').value, p: 1 })));
  $('sort').addEventListener('change', () => goTo(link({ hs: $('sort').value, p: 1 })));
  if (!q) {
    // The start page: centred, the recent searches as chips (not the list
    // under the field, which would say the same twice).
    document.body.classList.add('home');
    $('home-brand').hidden = false;
    const chips = settings.searchHistory === false ? [] : recent.slice(0, 5);
    $('home-recent').replaceChildren(
      ...chips.map((s) => el('a', { href: link({ q: s, cat: 'general', p: 1 }), class: 'home-chip' }, s)),
    );
    $('home-recent').hidden = !chips.length;
    revealPage();
    $('q').focus();
    return;
  }

  // The results have no name row: the field is the header's top and the house and gear are the corner's, lower right
  // (search.css). Out of the header for that, whose glass would hold a fixed box inside it.
  document.body.append(document.querySelector('#brand-row .filters'));

  /** Theme, tabs and filters: from the copy before the first paint, then from settings. */
  // The header's height, for the section headings that stick under it
  // (search.css, --header-h).
  {
    const header = document.querySelector('header');
    const keep = () => document.documentElement.style.setProperty('--header-h', `${header ? header.offsetHeight : 0}px`);
    if (header && window.ResizeObserver) new ResizeObserver(keep).observe(header);
    keep();
  }
  // The header spans the visible window and keeps the rooms' pixel sizes
  // whatever Text Size zooms the page by (search.css, --z and --vw).
  fitUnits();
  if (window.ResizeObserver) new ResizeObserver(fitUnits).observe(document.documentElement);
  addEventListener('resize', fitUnits);

  function drawHeader({ theme, palette, categories, webResults, textSize }) {
    applyLook(theme, textSize, palette);
    const current = categories.some(([c]) => c === params.get('cat')) ? params.get('cat') : 'general';
    $('categories').replaceChildren(
      ...categories.map(([cat, name]) => {
        const a = el('a', { href: link({ cat, p: 1 }), 'data-cat': cat }, name);
        if (cat === current) a.setAttribute('aria-current', 'page');
        if (pillCounts[cat]) a.append(el('span', { class: 'pill-count' }, pillCounts[cat]));
        return a;
      }),
    );
    fadeEdges($('categories'), true);
    $('time').value = time;
    // The Hister and Vault tabs sort instead of filtering by time.
    $('time-label').hidden = isNoteTab(current) || current === 'media' || !webResults;
    $('sort-label').hidden = !isNoteTab(current);
    $('sort').value = histerSort;
  }

  /**
   * A sideways-scrolling row fades out at an end with more to scroll to
   * (`data-fade`, drawn by search.css), kept current as it scrolls or
   * resizes. `reveal` brings the chosen pill into view first, so a tab past
   * the edge (Small Web on a phone) isn't hidden when it's the one showing.
   */
  function fadeEdges(row, reveal = false) {
    if (reveal) {
      const chosen = row.querySelector('[aria-current="page"]');
      if (chosen) {
        const box = row.getBoundingClientRect();
        const pill = chosen.getBoundingClientRect();
        if (pill.right > box.right || pill.left < box.left) row.scrollLeft += pill.left - box.left - 24;
      }
    }
    if (!row.shioriFade) {
      row.shioriFade = () => {
        const fade = S.edgeFade(row);
        if (fade) row.dataset.fade = fade;
        else delete row.dataset.fade;
      };
      row.addEventListener('scroll', row.shioriFade, { passive: true });
      if (window.ResizeObserver) new ResizeObserver(row.shioriFade).observe(row);
    }
    row.shioriFade();
  }

  /** Appearance, theme and text size: the page's look, applied at once. */
  function applyLook(theme, textSize, palette) {
    // This device's own size (Use This Device's Size), over the shared one.
    textSize = S.deviceTextSize(document.cookie) || textSize;
    if (theme === 'day' || theme === 'night') document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    // The rooms' themes (palettes.css); Tokyo Night is search.css's own.
    if (Object.hasOwn(S.PALETTES, palette) && palette !== 'tokyo-night') document.documentElement.dataset.palette = palette;
    else delete document.documentElement.dataset.palette;
    syncBarColor();
    const zoom = pageZoom(textSize);
    document.body.style.zoom = Math.abs(zoom - 1) < 0.01 ? '' : String(zoom);
    // The Settings sheet sizes itself to the window, whose units the zoom scales (search.css).
    document.documentElement.style.setProperty('--page-zoom', String(Math.abs(zoom - 1) < 0.01 ? 1 : zoom));
    fitUnits();
  }

  /**
   * The browser's bar above the page (Safari's band behind the status bar on a phone) in the page's own colour, the
   * header's when nothing is under it: left to itself Safari guessed from the see-through header, a shade lighter,
   * and the header ended in a hard line. Again when the system's appearance flips (theme System).
   */
  function syncBarColor() {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = Object.assign(document.createElement('meta'), { name: 'theme-color' });
      document.head.append(meta);
    }
    if (color && meta.content !== color) meta.content = color;
    if (!syncBarColor.watching) {
      syncBarColor.watching = true;
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncBarColor);
    }
  }

  /** --z (the body's zoom), --vw and --vh (the visible size in the zoomed page's pixels): 100vw and 100vh are zoomed too. */
  function fitUnits() {
    const root = document.documentElement;
    const z = parseFloat(document.body.style.zoom) || 1;
    root.style.setProperty('--z', String(z));
    root.style.setProperty('--vw', `${root.clientWidth / z}px`);
    root.style.setProperty('--vh', `${window.innerHeight / z}px`);
    root.style.setProperty('--ls', String(layoutScale(root.clientWidth / z)));
    // The preview's frame stays at zoom 1; its page zooms itself (previewPane's pageCSS).
    const frame = document.getElementById('preview-frame');
    if (frame) frame.style.zoom = z === 1 ? '' : String(1 / z);
    alignField();
  }

  /**
   * How much a wide window widens the two columns (--ls, search.css): on a Mac
   * the page's zoom (MAC_BASE) already makes them 1.2 times as wide, text and
   * all. Elsewhere the text already reads at its size, so only the columns
   * grow, as far as the window has room (40px a side kept), up to the Mac's.
   */
  function layoutScale(width) {
    if (IS_MAC) return 1;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return S.layoutScale(width, rem, MAC_BASE);
  }

  function pageZoom(textSize) {
    const chosen = TEXT_SCALES[textSize];
    if (IS_MAC) return MAC_BASE * (chosen ? chosen / 17 : 1);
    if (!chosen) return 1; // System: the page's fonts already follow Dynamic Type
    // Relative to the system's size, which the page's fonts already use.
    const body = parseFloat(getComputedStyle(document.body).fontSize) || 17;
    return chosen / body;
  }

  /** The results are drawn: the footer (held back so it doesn't sit under the header meanwhile) can show. */
  function revealPage() {
    document.body.classList.remove('pending');
  }

  // --- helpers -------------------------------------------------------------------

  function withSlash(u) {
    u = (u || '').trim();
    return u && !u.endsWith('/') ? u + '/' : u;
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'href') {
        // Every link this page makes: the web, Shiori's own schemes or this
        // page's own pages, never javascript: or data: from a stored address.
        const href = S.linkHref(String(v), location.href);
        if (href) node.setAttribute('href', href);
      } else node.setAttribute(k, v === true ? '' : v);
    }
    for (const child of children) if (child != null && child !== '') node.append(child);
    return node;
  }

  // A shortcut's focus leaves the caret at the end, as a click does: the
  // field never selects its text by itself.
  function caretToEnd(input) {
    input.focus();
    const n = input.value.length;
    input.setSelectionRange(n, n);
  }

  // `room`: Kura or Konbini, which may want the Machiya sign-in (roomInit).
  async function fetchJSON(url, { timeout = 8000, headers = {}, room = false } = {}) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => ((timedOut = true), controller.abort()), timeout);
    try {
      // The hosted page's own host carries its sign-in (the cookie its
      // nginx asks the helper about); anywhere else, no cookies.
      const init = { headers, signal: controller.signal, credentials: sameOrigin(url) ? 'same-origin' : 'omit' };
      // Hister's token never follows a redirect (fetch would keep the header).
      if (headers['X-Access-Token']) init.redirect = 'error';
      const sent = room ? await roomInit(url, init) : init;
      let r = await fetch(url, sent);
      // The sign-in arrived too late for the first try (the keychain asked
      // first): once more with it, on a fresh clock.
      if (room && r.status === 401 && !sameOrigin(url) && !(await machiyaTokenReady) && (await machiyaTokenLate)) {
        clearTimeout(timer);
        r = await fetch(url, await roomInit(url, { ...init, signal: AbortSignal.timeout(timeout) }, true));
      }
      const sentSignIn = room && !sameOrigin(url) && !!(await (r.status === 401 ? machiyaTokenLate : machiyaTokenReady));
      if (!r.ok) {
        refused(r.status, url);
        // A room on Hister's sign-in names the helper's sign-in in its 401 (S.roomSignInURL).
        let helperSignIn = false;
        if (room && r.status === 401) {
          try {
            helperSignIn = typeof JSON.parse(await r.text()).signin === 'string';
          } catch (_) {}
        }
        throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, helperSignIn, sentSignIn });
      }
      // Hister can leave raw control characters in text; blank them.
      return JSON.parse((await r.text()).replace(/[\u0000-\u001f]/g, ' '));
    } catch (error) {
      // Our own wait ran out (an abort for any other reason is a cancel).
      if ((timedOut || (error && error.name === 'TimeoutError')) && error && typeof error === 'object') error.timedOut = true;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // Signing in (docs/signing-in.md), on the hosted page only: its nginx
  // asks the sign-in helper about every Hister call, so a 401 or 403 from
  // Hister's routes (not the rooms', which say so themselves) goes to the
  // helper's sign-in and back here, at most once in 30 s; a 500 says
  // sign-in is unavailable, in the status line. Inert while Hister has no
  // users. The extension's page has the token instead.
  // (A declaration, hoisted, with no outer state: fetchJSON may call it
  // before this line runs.)
  function refused(status, url) {
    if (!sameOrigin(url) || !histerBase || !sameOrigin(histerBase)) return;
    let path = '';
    try {
      path = new URL(url, location.href).pathname;
    } catch (_) {}
    if (/^\/(kura|konbini|searx|smallweb|jellyfin|plex|koito|movary)\//.test(path)) return;
    const asked = S.signInAsked(status);
    if (asked === 'signin') {
      const where = S.histerSignInURL('__SHIORI_ROOMS__', location.origin, location.href);
      if (!where) return;
      try {
        localStorage.setItem('shioriSignInSeen', '1');
      } catch (_) {}
      let storage = { getItem: () => null, setItem() {} };
      try {
        storage = sessionStorage;
      } catch (_) {}
      if (S.signInDue(storage)) {
        pageLeft = true;
        location.assign(where);
      }
    } else if (asked === 'unavailable' && !refused.said) {
      let seen = false;
      try {
        seen = localStorage.getItem('shioriSignInSeen') === '1';
      } catch (_) {}
      if (!seen) return;
      refused.said = true;
      showStatus("Sign-in is unavailable right now: Nogon or its sign-in helper isn't answering.");
    }
  }

  function histerSearch(text, limit, extra = {}, { plain = false } = {}) {
    // The last word a prefix, never the notes (those are Kura's); `plain`:
    // the words as typed (S.rankedText), for Hister's own order.
    const query = JSON.stringify({ text: plain ? text : S.histerText(text), limit, ...extra });
    return fetchJSON(`${histerBase}search?format=json&query=${encodeURIComponent(query)}`, {
      headers: histerAuth({ Accept: 'application/json' }),
    });
  }

  /**
   * A first page in Hister's own order (S.rankedPages): the filtered search
   * and, for plain words, the words alone beside it, since any filter turns
   * off Hister's phrase and home-page bonuses. The plain one failing leaves
   * the filtered page as it is.
   */
  async function histerRanked(text, limit, extra = {}) {
    const ranked = S.rankedText(text);
    const [filtered, plain] = await Promise.all([
      histerSearch(text, limit, extra),
      ranked ? histerSearch(ranked, limit, extra, { plain: true }).catch(() => null) : null,
    ]);
    return S.rankedPages(filtered, plain);
  }

  /**
   * Hister's results for `text` (wrapped, e.g. for the vault), or, when a
   * first page found nothing at all, for a respelling taken from the web's
   * autocomplete and related searches (`suggest`, a promise of them; S.respellings):
   * Hister matches words exactly, so "rasbperry pi" found nothing while
   * the web did. Hister has no fuzzy search (`word~2` finds the word "2").
   * "Nothing" counts `history` too: with a small limit, the pages you
   * opened before can fill it, leaving `documents` empty ("hister", limit
   * 3: 13 found, no documents). `closeMatches` is the spelling used.
   */
  async function histerOrClose(text, limit, extra = {}, wrap = (t) => t, suggest = null, { ranked = false } = {}) {
    const search = ranked ? histerRanked : histerSearch;
    const result = await search(wrap(text), limit, extra);
    const found = (r) => r.total || (r.documents || []).length || (r.history || []).length;
    if (found(result) || extra.page_key || !suggest) return result;
    // Did you mean's first, then the corrected words: Hister matches words exactly.
    for (const close of S.respellings(text, await suggest().catch(() => []))) {
      const again = await search(wrap(close), limit, extra);
      if (found(again)) return { ...again, closeMatches: close };
    }
    return result;
  }

  /**
   * SearXNG's autocompleter for `text`, for a respelling; [] without it.
   * Never a web search for this: each search counts (a paid search API
   * would charge it), and the autocompleter's respellings serve as well.
   */
  async function webSuggestions(text) {
    if (!searxBase || !settings.webResults) return [];
    const json = await fetchJSON(`${searxBase}autocompleter?q=${encodeURIComponent(text)}`, { timeout: 3000 });
    return Array.isArray(json) && Array.isArray(json[1]) ? json[1].filter((s) => typeof s === 'string') : [];
  }

  function isHTTP(u) {
    return typeof u === 'string' && /^https?:\/\//i.test(u);
  }

  function chip(text, kind) {
    return el('span', { class: `chip ${kind}` }, text);
  }

  /**
   * Where a label's tag goes: its pages, in this tab unless the tab is
   * Images, Videos or News (a label has none of those), then All.
   */
  function labelHref(label) {
    const cat = ['web', 'images', 'videos', 'news'].includes(category) ? 'general' : category;
    return link({ q: `label:${label}`, cat, p: 1, hk: '' });
  }

  /** A label in its own colour (the app's), linking to its pages. */
  function labelChip(label, href = labelHref(label)) {
    const node = href
      ? el('a', { class: 'chip label link-chip', href, title: `Pages labelled ${label}` }, label)
      : el('span', { class: 'chip label' }, label);
    // Through the CSSOM: the extension's CSP may refuse a style attribute.
    node.style.setProperty('--chip', `var(--chip${S.labelChipIndex(label)})`);
    return node;
  }

  // --- Remember What You Open ----------------------------------------------------
  // Hister ranks a result first for a query once you've opened it from that
  // query (its search replies carry them as `history`). Opening a Hister or
  // vault result tells it; the app does the same.

  function recordOpened(url, title) {
    // Gemini and Gopher too: Hister keeps a small-web page's canonical address.
    // Never a private vault's note to Hister, nor a file (it stays here).
    if (settings.rememberOpened === false || !histerBase || !q || !/^(https?|gemini|gopher):\/\//i.test(url) || S.isPrivateNote(url) || S.isLocalFile(url)) return;
    const query = S.histerText(q);
    const send = () =>
      fetch(`${histerBase}api/history`, {
        method: 'POST',
        headers: histerAuth({ 'Content-Type': 'application/json' }),
        ...(histerToken ? { redirect: 'error' } : {}),
        // As the search was sent: Hister matches the exact text.
        body: JSON.stringify({ url, title, query }),
        credentials: sameOrigin(histerBase) ? 'same-origin' : 'omit',
        // The page is being left: let the request finish anyway.
        keepalive: true,
      }).catch(() => {});
    // A shared vault's note: Kura is asked again first (it may be private
    // by now). If the page is gone before it answers, nothing is sent.
    if (S.noteVault(url) === null) return void send();
    void S.isPrivateNoteNow(url, readVaultsNow).then((isPrivate) => (isPrivate ? undefined : send()));
  }

  // Save Web Results You Open: a web result opened from a search goes to the gateway, which downloads it and saves it
  // unless Hister holds it. Not a video, an image, the Small Web's or your own pages among the results.
  function saveOpenedWeb(link) {
    if (!settings.saveOpenedWeb || !webSaveOffered || category === 'videos') return;
    const body = S.webSaveBody(link.href, link.textContent, S.webQuery(q));
    if (!body) return;
    fetch(`${smallwebBase}api/save`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
      credentials: 'same-origin', keepalive: true,
    })
      .then((r) => (r.ok ? '' : r.status === 429 ? 'Not saved to Nogon: too many saves are waiting.' : "Not saved to Nogon: the gateway wouldn't take it."))
      .catch(() => "Not saved to Nogon: the gateway didn't answer.")
      .then((problem) => {
        if (!problem) return;
        const t = el('div', { class: 'kbd-toast', role: 'status' }, problem);
        document.body.append(t);
        setTimeout(() => t.remove(), 2600);
      });
  }
  const webTitle = (event) => event.target.closest('#web-results > li.card:not(.hister-card, .vault-card, .smallweb-card, .media-card) > a.title');
  document.addEventListener('click', (event) => {
    const link = webTitle(event);
    if (link) saveOpenedWeb(link);
  });
  document.addEventListener('auxclick', (event) => {
    const link = event.button === 1 && webTitle(event);
    if (link) saveOpenedWeb(link);
  });

  document.addEventListener('click', (event) => {
    const link = event.target.closest('.hister-card a.title, .vault-card a.title');
    if (!link) return;
    const card = link.closest('.card');
    recordOpened(card?.dataset.preview || link.href, card?.querySelector('.title')?.textContent || '');
  });

  /**
   * Results you opened before, first; the rest without them. Hister sends
   * them apart (`history`, taken out of `documents`), so they're always
   * shown, marked as opened only with Show Opened on: dropped, a page you
   * opened went missing from its own search. `skipNotes`: Your Pages on
   * All, which leaves notes to Your Notes (`history` has no label, so a
   * note is known by its Niwa or Konbini address).
   */
  function withOpened(result, docs, { skipNotes = false } = {}) {
    const marked = settings.showOpened !== false;
    const opened = S.openedFirst(result.history, [], (u) => !(skipNotes && S.isNoteURL(u, niwaBase, konbiniBase)));
    const urls = new Set(opened.map((h) => h.url));
    const cards = opened.map((h) => {
      const card = histerCard({ url: h.url, title: h.title, domain: h.domain, updated: h.updated, added: h.added });
      if (marked) {
        card.classList.add('opened-card');
        card.querySelector('.meta')?.prepend(chip('you opened', 'hister'));
      }
      return card;
    });
    return { cards, docs: docs.filter((d) => !urls.has(d.url)) };
  }

  /** A collapsible section: the head toggles the body; the state is remembered. */
  // Sections start collapsed, and each one
  // stays as it was last left, on this device, for every later search: an
  // Info left open opens again. Not the AI answer: it always starts shut,
  // since open would ask the AI on every search (only on request). A page
  // reopened by Back keeps its own folds first.
  const remembered = stored[FOLDS_KEY] || {};
  function fold(section, openByDefault = false) {
    const head = section.querySelector('.fold-head');
    const name = section.dataset.fold;
    const keeps = name !== 'answer';
    const open = name in pageState.folds ? pageState.folds[name] : keeps && name in remembered ? remembered[name] : openByDefault;
    head.setAttribute('aria-expanded', String(open));
    head.addEventListener('click', () => {
      const next = head.getAttribute('aria-expanded') !== 'true';
      head.setAttribute('aria-expanded', String(next));
      pageState.folds[name] = next;
      saveState();
      if (keeps) {
        remembered[name] = next;
        chrome.storage.local.set({ [FOLDS_KEY]: remembered });
      }
    });
  }

  /** SearXNG's URL line: origin › crumb › crumb, with an optional favicon. */
  function urlLine(url, favicon) {
    const { origin, crumbs } = S.breadcrumb(url);
    return el(
      'div',
      { class: 'url' },
      favicon ? el('img', { src: favicon, alt: '', loading: 'lazy' }) : null,
      el('span', { class: 'origin' }, origin),
      crumbs.length ? el('span', { class: 'crumbs' }, ' › ' + crumbs.join(' › ')) : null,
    );
  }

  /** Plain text with the query's words in bold. */
  function boldSnippet(text) {
    if (!text) return null;
    const p = el('p', { class: 'snippet' });
    for (const run of S.splitHighlights(text, terms)) p.append(run.hit ? el('b', {}, run.text) : run.text);
    return p;
  }

  /** Hister's snippet HTML as text and <mark>s only; nothing else survives. */
  function markedSnippet(html) {
    const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
    const p = el('p', { class: 'snippet' });
    (function walk(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) p.append(child.textContent);
        else if (child.nodeName === 'MARK') p.append(el('mark', {}, child.textContent));
        else walk(child);
      }
    })(doc.body);
    return p.textContent.trim() ? p : null;
  }

  /**
   * An image URL the page may load: only ones served by our SearXNG (its
   * image proxy) or inline data:image. Raw
   * URLs from Google, Brave and the like are dropped, so if SearXNG ever
   * stops proxying its JSON, the phone still never contacts them.
   */
  function imageURL(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    if (raw.startsWith('data:image/')) return raw;
    if (!searxBase) return null;
    try {
      const u = new URL(raw, searxBase);
      if (u.origin === new URL(searxBase).origin) return u.href;
      // The web page reaches SearXNG through a path on its own host, while
      // SearXNG writes its image-proxy links for its own address: send
      // those the same way. Still only ever SearXNG's image proxy.
      if (S.isImageProxy(u.pathname)) return new URL(u.pathname.split('/').pop() + u.search, searxBase).href;
      return null;
    } catch (_) {
      return null;
    }
  }

  function firstImage(...candidates) {
    for (const c of candidates) {
      const u = imageURL(c);
      if (u) return u;
    }
    return null;
  }

  // Images that fail to load (a refused host, an expired link) are removed, not left as broken boxes.
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.closest('.image-view')) return img.replaceWith(el('p', { class: 'status' }, "The picture didn't load."));
      const tile = img.closest('.image-grid > a');
      (tile || img.closest('.video') || img).remove();
    },
    true,
  );

  // Images load when they come near the screen, at most six at a time, in
  // the order they're reached. Letting Safari start every one at once (an
  // Images page has ~280) queued the visible ones behind the rest over the
  // phone's link: fine on a fast network, slow on a phone.
  const IMAGE_SLOTS = 6;
  let imagesLoading = 0;
  const imageQueue = [];
  function pumpImages() {
    while (imagesLoading < IMAGE_SLOTS && imageQueue.length) {
      const img = imageQueue.shift();
      if (!img.isConnected) continue;
      imagesLoading++;
      const done = () => {
        imagesLoading--;
        pumpImages();
      };
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      img.src = img.dataset.src;
    }
  }
  const nearScreen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        nearScreen.unobserve(entry.target);
        imageQueue.push(entry.target);
      }
      pumpImages();
    },
    { rootMargin: '400px 0px' },
  );

  /** An <img> that loads through the queue above. */
  function lazyImage(attrs) {
    const { src, ...rest } = attrs;
    const img = el('img', { ...rest, 'data-src': src, decoding: 'async', referrerpolicy: 'no-referrer' });
    nearScreen.observe(img);
    return img;
  }

  function thumbnail(r) {
    if (!settings.showThumbnails) return null;
    const src = firstImage(r.thumbnail, r.thumbnail_src, r.img_src);
    return src ? lazyImage({ class: 'thumb', src, alt: '' }) : null;
  }

  // --- cards ---------------------------------------------------------------------

  /** A tag that opens something: Hister's page, Obsidian, Niwa, Konbini, a label's search. */
  function chipLink(text, kind, href, title) {
    return el('a', { class: `chip ${kind} link-chip`, href, title }, text);
  }

  /** "2 days ago", as the apps say it; the full date on hover. */
  function relativeDate(seconds) {
    const full = new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return el('div', { class: 'date', title: full }, S.relativeTime(seconds));
  }

  /**
   * Cards for `docs`, with runs of one site folded (Fold Repeated Sites, as
   * in the app): a run's first card, then "N more from site", which opens
   * the rest in place.
   */
  function appendFolded(list, docs, card) {
    if (settings.foldRepeats === false) {
      for (const d of docs) list.append(card(d));
      return;
    }
    for (const item of S.siteRuns(docs)) {
      if (item.page) {
        list.append(card(item.page));
        continue;
      }
      const hidden = item.pages.map((d) => {
        const c = card(d);
        c.hidden = true;
        return c;
      });
      const count = item.pages.length;
      const button = el('button', { type: 'button', class: 'fold-more', 'aria-expanded': 'false' }, `${count} more from ${item.folded}`);
      button.addEventListener('click', () => {
        const open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open));
        button.textContent = open ? `Hide ${count} more from ${item.folded}` : `${count} more from ${item.folded}`;
        for (const c of hidden) c.hidden = !open;
      });
      list.append(el('li', { class: 'fold-row' }, button), ...hidden);
    }
  }

  /** Hister's own page for a stored document. */
  const histerPage = (url) => `${histerBase}preview?id=${encodeURIComponent(url)}`;

  // Cards read as on other search engines: the title, then where it is, then when, then the text.
  function histerCard(d) {
    const favicon = d.favicon_key ? `${histerBase}api/favicon?key=${encodeURIComponent(d.favicon_key)}` : null;
    const saved = d.updated || d.added;
    // The card itself is the preview (in the pane); its label and where it
    // opens are the bottom row.
    return el(
      'li',
      { class: 'card hister-card', 'data-preview': d.url },
      el('a', { class: 'title', href: d.url }, d.title || d.url),
      urlLine(d.url, favicon),
      saved ? relativeDate(saved) : null,
      markedSnippet(d.text),
      places(d.label ? labelChip(d.label) : null, chipLink('nogon', 'hister', histerPage(d.url), 'Open in Nogon'), ...elsewhere(d.url)),
    );
  }

  /**
   * A file from the folders Hister watches: it opens from Hister's copy
   * (/api/file), shows where it lives, and has no label to edit.
   */
  function fileCard(d) {
    const saved = d.updated || d.added;
    return el(
      'li',
      { class: 'card hister-card file-card', 'data-preview': d.url },
      el('a', { class: 'title', href: S.localFileURL(histerBase, d.url) }, d.title || S.localFilePath(d.url)),
      el('div', { class: 'url' }, el('span', { class: 'crumbs' }, S.localFilePath(d.url))),
      saved ? relativeDate(saved) : null,
      markedSnippet(d.text),
      places(chipLink('nogon', 'hister', histerPage(d.url), 'Open in Nogon')),
    );
  }

  /**
   * A code document (your repos, code-import's): its kind's glyph,
   * the repo, its state and a lock when private on the address line; opens
   * at its forge. No label. The repo's note in Kura joins its places when
   * Kura has one.
   */
  const CODE_GLYPHS = { repo: ['▣', 'Repository'], readme: ['¶', 'README'], doc: ['¶', 'Document'], issue: ['◉', 'Issue'], pr: ['⇄', 'Pull request'], release: ['◆', 'Release'] };
  function codeCard(d) {
    const code = S.codeInfo(d) || {};
    const [glyph, kindName] = CODE_GLYPHS[code.kind] || ['‹›', 'Code'];
    const saved = d.updated || d.added;
    const where = places(chipLink('nogon', 'hister', histerPage(d.url), 'Open in Nogon'));
    const notePath = S.codeNotePath(code.repoName);
    if (notePath && kuraBase) {
      fetchJSON(`${kuraBase}api/note?path=${encodeURIComponent(notePath)}`, { timeout: 4000, room: true })
        .then(() => {
          const url = S.readerURL('', niwaBase, notePath);
          if (url) where.prepend(chipLink('kura', 'kura', url, 'The Repo’s Note in Kura'));
        })
        .catch(() => {});
    }
    return el(
      'li',
      { class: 'card hister-card code-card', 'data-preview': d.url },
      el('a', { class: 'title', href: d.url }, d.title || d.url),
      el('div', { class: 'url' },
        el('span', { class: 'code-glyph', role: 'img', 'aria-label': kindName }, glyph), ' ',
        // Which forge it's on: most are Forgejo, and the rows looked alike.
        code.host ? el('span', { class: 'code-host' }, S.codeHostName(code.host)) : null, code.host ? ' ' : null,
        code.private ? el('span', { class: 'code-private', role: 'img', title: 'Private', 'aria-label': 'Private' }) : null, code.private ? ' ' : null,
        el('span', { class: 'crumbs' }, code.repoName || d.domain || '',
          code.state ? el('span', { class: `code-state${code.state === 'open' ? ' open' : ''}` }, ` · ${code.state}`) : null)),
      saved ? relativeDate(saved) : null,
      markedSnippet(d.text),
      where,
    );
  }

  /** The Code tab's filters: kind, Open Only, Private, kept in the address (ck, co, cp). */
  function codeFiltersFromAddress() {
    return { kind: params.get('ck') || undefined, host: params.get('ch') || undefined, open: params.get('co') === '1', private: params.get('cp') === '1' };
  }
  /**
   * The Media tab's choices, from the address so Back and a reload keep
   * them: Sort `mo`, Group `mg`, and each Filter section (S.MEDIA_FILTERS)
   * as `m<key>`.
   */
  function mediaFiltersFromAddress() {
    const p = new URLSearchParams(location.search);
    const pick = (key, list) => (list.some(([v]) => v === p.get(key)) ? p.get(key) : undefined);
    const out = { order: pick('mo', S.MEDIA_ORDERS) || 'best', grouping: pick('mg', S.MEDIA_GROUPINGS) || '' };
    for (const [key, , choices] of S.MEDIA_FILTERS) out[key] = pick('m' + key, choices);
    return out;
  }

  /** Sort, Group and each Filter section as selects, each change kept in the address and drawn in place (the services aren't asked again). */
  function mediaFilterBar(draw, items) {
    const f = mediaFiltersFromAddress();
    const facets = S.mediaFacets(items, f, Math.floor(Date.now() / 1000));
    const set = (key, value) => {
      const next = new URLSearchParams(location.search);
      if (value) next.set(key, value);
      else next.delete(key);
      history.replaceState(history.state, '', '?' + next.toString());
      currentRun.search = location.search;
      draw();
    };
    const select = (key, choices, label, value) => {
      const sel = el('select', { 'aria-label': label }, ...choices.map(([v, name]) => el('option', { value: v }, name)));
      sel.value = value || '';
      sel.addEventListener('change', () => set(key, sel.value));
      return picker(sel);
    };
    return el('div', { class: 'code-filters media-filters', role: 'group', 'aria-label': 'Sort, group and filter' },
      select('mo', S.MEDIA_ORDERS.map(([k, name]) => [k === 'best' ? '' : k, name]), 'Sort', f.order === 'best' ? '' : f.order),
      select('mg', S.MEDIA_GROUPINGS, 'Group', f.grouping),
      ...S.MEDIA_FILTERS.map(([key, title, choices]) => select('m' + key,
        [['', key === 'date' ? 'Any Time' : `Any ${title}`], ...choices.map(([k, name]) => [k, `${name} · ${facets[key][k]}`])], title, f[key])));
  }

  /**
   * A media card: the title opening it in its service (S.mediaPlaces),
   * what it is, when you played it, your stars and the others' ratings, its
   * art (with Images in Previews on) and its other places as chips.
   */
  function mediaCard(item) {
    const { href, places: where } = S.mediaPlaces(item);
    const link = S.linkHref(href, location.href);
    const poster = ['film', 'show', 'episode', 'collection', 'other'].includes(item.kind);
    let art = null;
    if (settings.previewImages !== false && item.image) {
      art = el('img', { class: `thumb media-art${poster ? ' poster' : ''}`, src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      art.addEventListener('error', () => art.remove());
    }
    const played = S.mediaPlayedLine(item, -new Date().getTimezoneOffset());
    const stars = S.mediaStars(item.rating);
    const outside = S.mediaOutsideLine(item);
    const line = [played, stars ? el('span', { class: 'media-stars', 'aria-label': `Your rating: ${item.rating / 2} of 5` }, stars) : null, outside ? el('span', { class: 'media-outside' }, outside) : null]
      .filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]));
    const chips = where.filter((p) => p.url !== href).map((p) => {
      const to = S.linkHref(p.url, location.href);
      return to ? el('a', { class: `chip link-chip media-place ${p.key}`, href: to, title: `Open in ${p.name}`, target: '_blank', rel: 'noopener noreferrer' }, p.name) : null;
    });
    return el(
      'li',
      { class: `card media-card${item.elsewhere ? ' elsewhere' : ''}` },
      link ? el('a', { class: 'title', href: link, target: '_blank', rel: 'noopener noreferrer' }, item.title) : el('span', { class: 'title' }, item.title),
      el('div', { class: 'url' }, el('span', { class: 'crumbs' }, S.mediaSubtitle(item))),
      art,
      line.length ? el('p', { class: 'snippet media-played' }, ...line) : null,
      chips.some(Boolean) ? places(...chips) : null,
    );
  }

  /** A menu in the quiet row, in a label that draws its chevron (search.css): the same in every browser. */
  function picker(select) {
    return el('label', { class: 'picker' }, select);
  }

  function codeFilterBar() {
    const f = codeFiltersFromAddress();
    const go = (key, value) => {
      const next = new URLSearchParams(location.search);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete('page');
      next.delete('hk');
      goTo('?' + next.toString());
    };
    const kind = el('select', { 'aria-label': 'Kind' }, el('option', { value: '' }, 'Everything'),
      ...S.CODE_KINDS.map(([value, name]) => el('option', { value }, name)));
    kind.value = f.kind || '';
    kind.addEventListener('change', () => go('ck', kind.value));
    // Which forge: All Hosts, Forgejo or GitHub.
    const host = el('select', { 'aria-label': 'Host' }, el('option', { value: '' }, 'All Hosts'),
      ...S.CODE_HOSTS.map(([value, name]) => el('option', { value }, name)));
    host.value = f.host || '';
    host.addEventListener('change', () => go('ch', host.value));
    const toggle = (key, on, text) => {
      const b = el('button', { type: 'button', 'aria-pressed': on ? 'true' : 'false' }, text);
      b.addEventListener('click', () => go(key, on ? '' : '1'));
      return b;
    };
    return el('div', { class: 'code-filters', role: 'group', 'aria-label': 'Filters' }, picker(kind), picker(host), toggle('co', f.open, 'Open Only'), toggle('cp', f.private, 'Private'));
  }

  /**
   * The bottom row, left-aligned under the snippet: a page's label, then
   * where it opens (Obsidian, Kura, Konbini, Hister) and its copies
   * elsewhere. Nothing sits on the date line: the card is the preview.
   */
  function places(...chips) {
    return el('div', { class: 'places' }, ...chips);
  }

  // Konbini's cards (slug ↔ vault path), so notes can link their card and a
  // card's note its Niwa page. Kept for an hour.
  const CARDS_KEY = 'shioriKonbiniCards';
  let cardsPromise = null;
  function konbiniCards() {
    if (!konbiniBase) return Promise.resolve([]);
    cardsPromise ||= (async () => {
      const cachedCards = (await chrome.storage.local.get([CARDS_KEY]))[CARDS_KEY];
      if (cachedCards && Date.now() - cachedCards.at < 60 * 60_000) return cachedCards.cards;
      try {
        const data = await fetchJSON(`${konbiniAPIBase}api/cards`, { timeout: 5000, room: true });
        const cards = (Array.isArray(data) ? data : data.cards || [])
          .filter((c) => c && c.slug && c.path)
          .map((c) => ({ slug: c.slug, path: c.path }));
        await chrome.storage.local.set({ [CARDS_KEY]: { at: Date.now(), cards } });
        return cards;
      } catch (_) {
        return (cachedCards && cachedCards.cards) || [];
      }
    })();
    return cardsPromise;
  }

  /**
   * A vault note: a tap on it opens its preview (the pane beside the
   * results, else Kura's reader page), as a page's does; Obsidian, Kura,
   * Konbini and Hister are chips below.
   */
  function vaultCard(d, cards) {
    // From the address; else the path Kura or Hister (metadata.vault_path) gave.
    const path = S.notePath(d.url, cards) || d.path || '';
    // A work vault's note: its own vault's name and Obsidian vault, read in
    // Kura, never a Konbini card or Hister.
    const other = S.noteVault(d.url);
    const vault = other && kuraVaults.find((v) => v.name === other);
    const obsidian = S.obsidianURL(other ? (vault && vault.obsidian) || other : settings.obsidianVault, path);
    let host = '';
    try {
      host = new URL(d.url).host;
    } catch (_) {}
    const niwa = S.readerURL(d.url, niwaBase, path);
    const konbini = other ? null : S.konbiniURL(konbiniBase, path, cards) || (/^konbini\./.test(host) ? d.url : null);
    const saved = d.updated || d.added;
    const crumbs = path ? path.replace(/\.md$/, '').split('/') : [];
    const where = el(
      'div',
      { class: 'url' },
      el('span', { class: 'origin' }, other ? (vault && vault.title) || other : settings.obsidianVault || 'vault'),
      crumbs.length ? el('span', { class: 'crumbs' }, ' › ' + crumbs.join(' › ')) : null,
    );
    return el(
      'li',
      { class: 'card vault-card', 'data-preview': d.url },
      // No small "preview" link: the title is the preview.
      el('a', { class: 'title note-title', href: niwa || d.url }, d.title || path || d.url),
      where,
      saved ? relativeDate(saved) : null,
      markedSnippet(d.text),
      places(
        obsidian ? chipLink('obsidian', 'obsidian', obsidian, 'Edit in Obsidian') : null,
        niwa ? chipLink('kura', 'niwa', niwa, 'View in Kura') : null,
        konbini ? chipLink('konbini', 'konbini', konbini, 'View Card in Konbini') : null,
      ),
    );
  }

  // The build's privacy front ends (SHIORI_FRONTENDS: Redlib, Invidious…).
  const FRONTENDS = S.frontendInstances(S.fromBuild('__SHIORI_FRONTENDS__'));

  /**
   * A web page elsewhere: the Wayback Machine, archive.is and the build's
   * front ends (links only), as one group at the end of the card's bottom
   * row, apart from its tags: they're where to open it, not what it is.
   */
  function elsewhere(url) {
    const links = S.elsewhereLinks(url, FRONTENDS).map((link) => {
      const archive = link.name.startsWith('Archive.');
      const title = link.name === 'Original' ? `Open Original on ${link.site}` : archive ? `Open on ${link.name}` : `Open in ${link.name}`;
      return el('a', { class: `away ${archive ? 'archive' : 'out'}`, href: link.url, title }, link.name === 'Original' ? link.site : link.name);
    });
    return links.length ? [el('span', { class: 'elsewhere' }, ...links)] : [];
  }

  function webCard(r) {
    // Not which engines found it (Google CSE, Bing…): where it is and when
    // is what a result needs. Its copies and front ends go in the bottom
    // row, as your pages' places do: on the date line, with no date there,
    // they sat alone between the address and the text on a phone.
    const where = places(...elsewhere(r.url));
    const li = el(
      'li',
      { class: 'card' },
      el('a', { class: 'title', href: r.url }, S.decodeEntities(r.title) || r.url),
      urlLine(r.url),
      S.shortDate(r.publishedDate) ? el('div', { class: 'date' }, S.shortDate(r.publishedDate)) : null,
    );
    if (r.template === 'videos.html' || category === 'videos') {
      const src = settings.showThumbnails ? firstImage(r.thumbnail, r.thumbnail_src, r.img_src) : null;
      const length = S.duration(r.length);
      if (src) {
        li.append(
          el(
            'a',
            { class: 'video', href: r.url, 'aria-label': r.title ? `Play video: ${r.title}` : 'Play video' },
            lazyImage({ src, alt: '' }),
            length ? el('span', { class: 'length' }, length) : null,
          ),
        );
      } else if (length) {
        li.append(el('div', { class: 'date' }, length));
      }
    } else {
      const thumb = thumbnail(r);
      if (thumb) li.append(thumb);
    }
    const snippet = boldSnippet(S.decodeEntities(r.content));
    if (snippet) li.append(snippet);
    li.append(where);
    return li;
  }

  /** Each image tile's result, for the viewer. */
  const imageResults = new WeakMap();
  function imageTile(r) {
    const src = firstImage(r.thumbnail_src, r.thumbnail, r.img_src);
    if (!src) return null;
    const tile = el(
      'a',
      { href: isHTTP(r.url) ? r.url : r.img_src, title: r.title || '' },
      // The picture is the result: never an empty alt (the site, at least).
      lazyImage({ src, alt: r.title || S.breadcrumb(r.url).origin }),
      el('span', {}, r.title || S.breadcrumb(r.url).origin),
    );
    imageResults.set(tile, r);
    return tile;
  }

  // A click on an image shows it large over the page, with links to the
  // picture and its page below (never in the preview pane: a picture wants
  // the room). The tile's own link (to the page) still works with a modifier
  // key. ‹ ›, ← → and a swipe step through the tiles.
  /** The picture large (the thumbnail until the full one arrives), what it is, its two links and ‹ n of N ›. */
  function imageView(r, at, of) {
    const thumb = firstImage(r.thumbnail_src, r.thumbnail, r.img_src);
    const full = imageURL(r.img_src);
    const name = r.title || S.breadcrumb(r.url).origin;
    const img = el('img', { src: thumb || full, alt: name, referrerpolicy: 'no-referrer' });
    // The picture fills the frame (search.css) up to its own size, so the thumbnail is drawn as large as the full
    // one will be, which then takes its place without a jump: the size SearXNG gives, else the picture's own.
    const fit = (size) => size && ((img.style.maxWidth = `${size.w}px`), (img.style.maxHeight = `${size.h}px`));
    fit(S.imageSize(r));
    if (full && full !== img.getAttribute('src')) {
      const big = new Image();
      big.onload = () => {
        if (!img.isConnected) return;
        fit(S.imageSize({ resolution: `${big.naturalWidth}x${big.naturalHeight}` }));
        img.src = full;
      };
      big.src = full;
    } else if (!S.imageSize(r)) {
      img.addEventListener('load', () => fit(S.imageSize({ resolution: `${img.naturalWidth}x${img.naturalHeight}` })), { once: true });
    }
    let site = r.source || '';
    try {
      site = site || new URL(r.url).host.replace(/^www\./, '');
    } catch (_) {}
    const format = String(r.img_format || '').replace(/^image\//i, '').toUpperCase();
    const facts = [site, r.resolution && String(r.resolution).replace(/\s*[x×]\s*/, ' × '), format].filter(Boolean).join(' · ');
    const original = S.originalImage(r.img_src);
    const page = isHTTP(r.url) ? r.url : '';
    return el(
      'figure',
      { class: 'image-view' },
      el('div', { class: 'image-frame' }, img),
      el(
        'figcaption',
        {},
        r.title ? el('p', { class: 'image-title' }, S.decodeEntities(r.title)) : null,
        facts ? el('p', { class: 'image-facts' }, facts) : null,
        el(
          'p',
          { class: 'image-links' },
          full ? downloadButton(full, S.downloadName(r)) : null,
          original ? el('a', { href: original }, 'Open Image ›') : null,
          page ? el('a', { href: page }, 'Visit Page ›') : null,
          el(
            'span',
            { class: 'image-step' },
            stepButton('‹', 'Previous image', -1, at <= 1),
            el('span', { class: 'image-count' }, `${at} of ${of}`),
            stepButton('›', 'Next image', 1, at >= of),
          ),
        ),
      ),
    );
  }
  /**
   * Download: the picture itself through SearXNG's image proxy (the real .gif, not Giphy's page or a video), saved
   * under its title (S.downloadName).
   */
  function downloadButton(url, name) {
    const b = el('button', { type: 'button', class: 'link-button' }, 'Download');
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = 'Downloading…';
      try {
        const r = await fetch(url, { credentials: sameOrigin(url) ? 'same-origin' : 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok) throw new Error(String(r.status));
        const href = URL.createObjectURL(await r.blob());
        // Not through the element builder: its hrefs are the web's and the page's own, never blob:.
        const a = document.createElement('a');
        a.href = href;
        a.download = name;
        a.hidden = true;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 60_000);
        b.textContent = 'Download';
      } catch (_) {
        b.textContent = "Didn't Download · Try Again";
      }
      b.disabled = false;
    });
    return b;
  }
  function stepButton(text, label, step, disabled) {
    const b = el('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, disabled }, text);
    b.addEventListener('click', () => stepImage(step));
    return b;
  }
  let shownTile = null;
  const imageTiles = () => [...$('images').children].filter((t) => imageResults.has(t));
  const moreImages = () => $('images').parentElement.querySelector('.show-more:not([hidden])');
  function showImage(tile) {
    const r = imageResults.get(tile);
    if (!r) return false;
    shownTile = tile;
    const tiles = imageTiles();
    // Counted against every image, the ones Show More hasn't added yet too.
    const view = imageView(r, tiles.indexOf(tile) + 1, Math.max(tiles.length, Number($('images').dataset.total) || 0));
    const dialog = $('image-viewer');
    $('image-viewer-body').replaceChildren(view);
    if (!dialog.open) {
      dialog.showModal();
      // A phone needs no scroll lock: the viewer takes every touch (search.css, touch-action), and toggling the
      // lock made Safari drop the sticky header for a frame on closing. A mouse's wheel still needs one.
      if (!matchMedia('(pointer: coarse)').matches) document.documentElement.classList.add('dialog-open');
      // The picture, not ×: a ring on × looked like a pressed button.
      $('image-viewer-body').focus();
    }
    return true;
  }
  // On the document: each tab switched in place brings a fresh grid.
  document.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const tile = event.target.closest('#images > a');
    if (tile && showImage(tile)) event.preventDefault();
  });
  /** The next or previous tile's picture; past the last one shown, the next 60 first. */
  function stepImage(step) {
    let tiles = imageTiles();
    const at = tiles.indexOf(shownTile);
    if (at < 0) return;
    if (at + step >= tiles.length && moreImages()) {
      moreImages().click();
      tiles = imageTiles();
    }
    const next = tiles[at + step];
    if (!next) return;
    showImage(next);
    next.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  const imageShown = () => $('image-viewer').open;
  // ← and → while a picture is shown (the vi keys' h and l stay the tabs).
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !imageShown()) return;
      const t = event.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      event.preventDefault();
      event.stopPropagation();
      stepImage(event.key === 'ArrowRight' ? 1 : -1);
    },
    true,
  );
  // A sideways swipe on a phone.
  let swipeFrom = null;
  $('image-viewer-body').addEventListener('touchstart', (event) => {
    const t = event.touches[0];
    swipeFrom = event.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  $('image-viewer-body').addEventListener('touchend', (event) => {
    const t = event.changedTouches[0];
    if (!swipeFrom || !t) return;
    const dx = t.clientX - swipeFrom.x;
    const dy = t.clientY - swipeFrom.y;
    swipeFrom = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) stepImage(dx < 0 ? 1 : -1);
  });
  $('image-viewer-close').addEventListener('click', () => $('image-viewer').close());
  // A click on the dimmed page around it closes it too.
  $('image-viewer').addEventListener('click', (event) => event.target === $('image-viewer') && $('image-viewer').close());
  $('image-viewer').addEventListener('close', () => {
    document.documentElement.classList.remove('dialog-open');
    $('image-viewer-body').replaceChildren();
  });

  function infobox(ib) {
    const img =
      settings.showThumbnails && imageURL(ib.img_src)
        ? lazyImage({ class: 'figure', src: imageURL(ib.img_src), alt: '' })
        : null;
    const dl = el('dl');
    for (const a of (ib.attributes || []).slice(0, 8)) {
      if (a && a.label && a.value) dl.append(el('dt', {}, a.label), el('dd', {}, String(a.value)));
    }
    const links = el('ul');
    for (const u of (ib.urls || []).slice(0, 10)) {
      if (u && isHTTP(u.url)) links.append(el('li', {}, el('a', { href: u.url }, u.title || u.url)));
    }
    const section = el(
      'section',
      { class: 'fold panel infobox', 'data-fold': 'info' },
      el(
        'button',
        { class: 'fold-head', type: 'button', 'aria-expanded': 'true' },
        el('span', { class: 'chevron', 'aria-hidden': 'true' }),
        el('span', {}, 'Info'),
      ),
      el(
        'div',
        { class: 'fold-body' },
        el(
          'div',
          {},
          el('h3', {}, ib.infobox || ib.title || ''),
          img,
          ib.content ? el('p', {}, ib.content) : null,
          dl.childNodes.length ? dl : null,
          links.childNodes.length ? links : null,
        ),
      ),
    );
    // Open where it has its own column beside the results (the wide
    // two-column layout, search.css's 1100px): it takes nothing from them
    // there. Shut on a phone, where it pushed the results down. A choice
    // made in this browser still wins.
    fold(section, document.body.classList.contains('two-col') && matchMedia('(min-width: 1100px)').matches);
    return section;
  }

  function showStatus(...parts) {
    revealPage();
    $('web').hidden = false;
    $('web-status').replaceChildren(...parts.filter((p) => p != null));
  }

  // --- Did you mean …? ---------------------------------------------------------------
  // A respelling from the web's autocomplete (and, on All, its related
  // searches), shown even when the search found something: "george
  // orewell" finds pages, and the web engines quietly fix it. SearXNG's
  // own `corrections`, when it sends one, comes first.
  // SearXNG's autocomplete for the search, fetched once: "Did you mean"
  // reads it, and Related Searches falls back on it.
  function webAutocomplete() {
    const wq = S.webQuery(q);
    if (!webAutocomplete.reply) {
      webAutocomplete.reply = !searxBase || !wq || S.hasBang(q)
        ? Promise.resolve([])
        : fetchJSON(`${searxBase}autocompleter?q=${encodeURIComponent(wq)}`, { timeout: 3000 })
          .then((json) => (Array.isArray(json) && Array.isArray(json[1]) ? json[1].filter((s) => typeof s === 'string') : []))
          .catch(() => []);
    }
    return webAutocomplete.reply;
  }

  // --- One tab's results ----------------------------------------------------------
  // Drawn by show(run) into the run's own main: on the page's load, and for
  // each tab switched in place (switchTo, below). A run left behind (another
  // tab chosen before it was done) carries on into its main, now off the
  // page, and touches nothing else: what's outside its main is a stand-in
  // for it ($), and it never reveals, settles, scrolls or leaves the page.
  async function show(run) {
    const live = () => run === currentRun;
    const away = new Map();
    const $ = (id) => {
      const inMain = run.main.querySelector(`#${id}`);
      if (inMain || live()) return inMain || document.getElementById(id);
      if (!away.has(id)) away.set(id, document.createElement('div'));
      return away.get(id);
    };
    const { category, webLike, page, histerKey, histerSort, vaultParam, time, cached, pageState } = run;
    /** The tab's results are drawn: in place of the last tab's, then shown. */
    const reveal = () => {
      if (!live()) return;
      land(run);
      run.revealed = true;
      revealPage();
    };
    function showStatus(...parts) {
      reveal();
      $('web').hidden = false;
      $('web-status').replaceChildren(...parts.filter((p) => p != null));
    }
    /**
     * Related by Meaning: pages of yours about `text` without its words,
     * under the results once they come (a request of their own: a slow
     * embedder never holds the results up; a page reopened by Back has them
     * at once). Failing, or on a server without semantic search, there's
     * nothing to say. `meaningUnder` lists what's drawn, once it is.
     */
    let meaning = pageState.meaning || null;
    let meaningUnder = null;
    function askMeaning(text) {
      const query = settings.relatedByMeaning === false || !histerBase ? null : S.meaningQuery(text);
      if (!query) meaning = [];
      if (meaning) return;
      fetchJSON(`${histerBase}search?format=json&query=${encodeURIComponent(JSON.stringify(query))}`, { headers: histerAuth({ Accept: 'application/json' }) })
        .then((reply) => {
          meaning = S.meaningPages(reply).filter((d) => !S.mayBeNote(d.url, [niwaBase, konbiniBase]));
          pageState.meaning = meaning;
          saveState(run);
          drawMeaning();
        })
        .catch(() => {});
    }
    function drawMeaning() {
      if (!meaning || !meaningUnder || !live()) return;
      const docs = S.meaningShown(meaning, meaningUnder());
      $('meaning-results').replaceChildren(...docs.map(histerCard));
      $('meaning').hidden = !docs.length;
    }
    /** Every address drawn above: a card's page, or where its title goes. */
    const drawnAbove = () => [...$('web-results').querySelectorAll('.card')]
      .map((card) => card.dataset.preview || (card.querySelector('a.title') || {}).href).filter(Boolean);

    /** Back to where this page was left, once now and again when images settle. */
    function restoreScroll() {
      if (!live()) return;
      if (category === 'general' && page === 1) meaningUnder = drawnAbove;
      drawMeaning();
      settle(); // everything's drawn: show it
      reveal();
      alignInfo(); // once more, as finally drawn
      alignField();
      if (!cached || !cached.y) return;
      const y = cached.y;
      window.scrollTo(0, y);
      if (run.initial) window.addEventListener('load', () => window.scrollTo(0, y), { once: true });
    }
    /** A group of this tab's own choices in the quiet row under the pills (the startRun of the next tab takes it away). */
    function toolGroup(label) {
      const group = el('div', { class: 'list-controls', role: 'group', 'aria-label': label });
      $('tools-row').append(group);
      return group;
    }
    /**
     * Images, Videos and News: their order and filters (S.webChoiceRow) in the
     * row, drawn from the results already here; a choice is kept in the address
     * and draws them again in place, the web never asked again. Elsewhere `draw`
     * just draws them all.
     */
    function webChoiceBar(list, draw) {
      if (!['images', 'videos', 'news'].includes(category)) return draw(list);
      const group = toolGroup('Order and filter');
      const redraw = () => {
        const choices = S.webChoices(category, new URLSearchParams(location.search));
        draw(S.webNarrow(category, list, choices));
        group.replaceChildren(...(category === 'images' ? [animatedPicker()] : []), ...S.webChoiceRow(category, list, choices).map(({ key, name, choices: options }) => {
          const select = el('select', { 'aria-label': name }, ...options.map(([value, label]) => el('option', { value }, label)));
          select.value = choices[key] || '';
          select.addEventListener('change', () => {
            const next = new URLSearchParams(location.search);
            if (select.value) next.set(S.webChoiceKey(key), select.value);
            else next.delete(S.webChoiceKey(key));
            history.replaceState(history.state, '', '?' + next.toString());
            run.search = location.search;
            redraw();
          });
          return picker(select);
        }));
        fadeEdges($('tools-row'));
      };
      redraw();
    }

    /** Images' Animated switch: All Images or Animated, a search of its own (each counts), so a new address. */
    function animatedPicker() {
      const select = el('select', { 'aria-label': 'Type' }, el('option', { value: '' }, 'All Images'), el('option', { value: 'animated' }, 'Animated'));
      select.value = animated ? 'animated' : '';
      select.addEventListener('change', () => goTo(link({ a: select.value === 'animated', p: 1 })));
      return picker(select);
    }

    async function didYouMeanLine(related) {
      const wq = S.webQuery(q);
      if (page !== 1 || !searxBase || !settings.webResults || !wq || S.hasBang(q)) return;
      const auto = await webAutocomplete();
      const fix = S.didYouMean(wq, [...auto, ...(await related)]);
      const line = $('correction');
      if (!fix || !line.hidden) return;
      line.replaceChildren('Did you mean ', el('a', { href: link({ q: fix, p: 1 }) }, fix), '?');
      line.hidden = false;
    }

    // --- the Small Web tab: Gemini and Gopher (docs/smallweb.md) --------------
    // Through the small-web gateway, only for a submitted search (this
    // page runs one per load). A result opens where Settings says: the
    // gateway's page, or the gemini:// / gopher:// link for an app such as
    // Lagrange (then the gateway is asked to save it to Hister, since it
    // never passes through); the other is the chip beside it.

    if (category === 'smallweb') {
      $('web').hidden = false;
      $('web-title').textContent = 'Small Web';
      const direct = settings.smallWebOpen === 'direct';
      let reply;
      try {
        const url = S.smallwebSearchURL(smallwebBase, q, page);
        reply = S.smallwebResults(await fetchJSON(url, { timeout: 25000 }));
      } catch (_) {
        return showStatus("The Small Web didn't answer.");
      }
      // Nothing found because the engines didn't answer: say so, with Try Again
      // (a reload runs the search afresh).
      if (!reply.results.length && reply.failures.length) {
        const again = el('button', { type: 'button', class: 'page-button' }, 'Try Again');
        again.addEventListener('click', () => location.reload());
        return showStatus(`The Small Web didn't answer. ${reply.failures.join(' · ')} `, again);
      }
      if (!reply.results.length) return showStatus('Nothing on the Small Web matches.');
      // Safari's own page (not the hosted one) can't ask the gateway to save a
      // direct open: its origin isn't one the gateway accepts.
      const unsaved = direct && !settings.smallwebAPIURL ? ["Pages opened in a Gemini app from here aren't saved to Nogon."] : [];
      if (reply.failures.length || unsaved.length) $('timing').textContent = [...reply.failures, ...unsaved].join(' · ');
      const opened = (r, isDirect) => {
        recordOpened(r.url, r.title);
        if (!isDirect) return;
        fetch(`${smallwebBase}api/save`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: r.url }), keepalive: true,
        }).catch(() => {});
      };
      const anchor = (r, isDirect, attrs, ...children) => {
        const a = el('a', { href: isDirect ? r.url : r.proxy_url, ...attrs }, ...children);
        a.addEventListener('click', () => opened(r, isDirect));
        return a;
      };
      for (const r of reply.results) {
        const snippet = el('p', { class: 'snippet' });
        for (const run of S.markRuns(r.snippet, r.marks)) snippet.append(run.marked ? el('mark', {}, run.text) : run.text);
        $('web-results').append(
          el(
            'li',
            { class: 'card smallweb-card' },
            anchor(r, direct, { class: 'title' }, r.title),
            el('div', { class: 'url' }, el('span', { class: 'origin' }, r.scheme === 'gopher' ? 'Gopher' : 'Gemini'), el('span', { class: 'crumbs' }, ' ' + r.place)),
            r.snippet ? snippet : null,
            // The other way to open it, then the engines that found it.
            places(
              anchor(r, !direct, { class: `chip link-chip ${direct ? 'gateway' : 'gemini'}`, title: direct ? 'Open Through the Gateway' : 'Open in a Gemini App' }, direct ? 'gateway' : r.scheme),
              el('span', { class: 'engines' }, r.engines),
            ),
          ),
        );
      }
      $('pages').hidden = false;
      if (reply.more) $('next').href = link({ p: page + 1 });
      else $('next').hidden = true;
      if (page > 1) {
        $('prev').hidden = false;
        $('prev').addEventListener('click', (e) => (e.preventDefault(), history.back()));
      }
      return restoreScroll();
    }

    // --- the Media tab (docs/media.md) -----------------------------------------------
    // Your libraries and what you played, one card per item; Kind, Never Played
    // and Rating filter it in place. Private: never in the Back copy, never
    // recorded as opened, never previewed.

    if (category === 'media') {
      $('web').hidden = false;
      $('web-title').textContent = 'Your Media';
      let res;
      try {
        res = await S.mediaSearch(mediaServices, q, mediaGet);
      } catch (_) {
        return showStatus("Your media didn't answer.");
      }
      if (res.failures.length) $('timing').textContent = res.failures.join(' · ');
      if (!res.items.length) return showStatus('Nothing in your media matches.');
      setPillCount('media', res.items.length);
      const draw = () => {
        const f = mediaFiltersFromAddress();
        const items = S.mediaSort(S.mediaFilter(res.items, f, Math.floor(Date.now() / 1000)), f.order);
        const groups = S.mediaGroups(items, f.grouping, -new Date().getTimezoneOffset());
        $('web-results').replaceChildren(...groups.flatMap((g) => [g.title ? el('li', { class: 'media-group' }, g.title) : null, ...g.items.map(mediaCard)]).filter(Boolean));
        $('web-status').replaceChildren(items.length ? '' : 'Nothing matches these filters.');
        // Its counts follow the other choices.
        group.replaceChildren(mediaFilterBar(draw, res.items));
        fadeEdges($('tools-row'));
      };
      // In the quiet row under the pills, where the other tabs have theirs.
      const group = toolGroup('Sort, group and filter');
      draw();
      return restoreScroll();
    }

    // --- the Hister and Vault tabs: the full search of your pages or notes --------

    if (isNoteTab(category)) {
      didYouMeanLine([]);
      const vault = category === 'vault';
      // Files: Hister's watched folders, the same search asking for them alone.
      const files = category === 'files';
      // Code: your repos, with their filters.
      const code = category === 'code';
      $('web').hidden = false;
      $('web-title').textContent = vault ? 'Your Notes' : files ? 'Your Files' : code ? 'Your Code' : 'Your Pages';
      // The list's own choices (Best Match or Newest, the vault) in the quiet
      // row under the pills, where the web's tabs have their time range.
      const controls = el('div', { class: 'list-controls', role: 'group', 'aria-label': 'Sort and vault' });
      $('tools-row').append(controls);
      controls.append($('sort-label'));
      if (code) controls.append(codeFilterBar());
      // Hister's own search of the same words, at the row's end where it's seen (it sat under the last result):
      // the rooms' Hister address on a hosted page (this host's `/` is this page), the extension's server otherwise.
      // For Hister's own results, not Kura's.
      const histerUI = S.histerUIBase('__SHIORI_ROOMS__', histerBase, /^https?:$/.test(location.protocol) ? location.origin : '');
      if (!vault && histerUI) {
        const words = files ? S.filesQuery(q) : code ? S.codeQuery(q, codeFiltersFromAddress()) : q;
        controls.append(el('a', { class: 'tools-link', href: S.linkHref(`${histerUI}?q=${encodeURIComponent(words)}`, location.href) }, 'Open in Nogon ›'));
      }
      fadeEdges($('tools-row'));
      if (vault && !notesBase) return showStatus(notesFromHister ? 'No Nogon server is set up.' : 'No Kura address is set up (Settings → Search → Notes).');
      if (!vault && !histerBase) return showStatus('No Nogon server is set up.');
      let result = pageState[category];
      // From Hister: the default vault's notes alone, so no vault menu.
      if (vault && !notesFromHister) {
        await vaultsReady();
        // Which vaults: All, or one (work vaults are searchable in Notes).
        if (kuraVaults.length > 1) {
          const select = el(
            'select',
            { id: 'vault-select', 'aria-label': 'Vault' },
            el('option', { value: 'all' }, 'All Vaults'),
            ...kuraVaults.map((v) => el('option', { value: v.name }, v.title || v.name)),
          );
          select.value = kuraVaults.some((v) => v.name === vaultParam) ? vaultParam : 'all';
          select.addEventListener('change', () => goTo(link({ v: select.value, p: 1 })));
          controls.prepend(picker(select));
        }
      }
      if (!result && vault && notesFromHister) {
        // Hister pages by its page key, as for your pages.
        try {
          result = await histerNotes(q, { limit: PAGE_SIZE, page_key: histerKey, sort: histerSort === 'new' ? 'date' : '' });
          pageState[category] = result;
          saveState(run);
        } catch (_) {
          return showStatus('Nogon could not be reached.');
        }
      }
      if (!result && vault) {
        // Kura pages by offset; a marker page key keeps the Next link below.
        try {
          const offset = (page - 1) * PAGE_SIZE;
          result = await kuraNotes(q, { limit: PAGE_SIZE, offset, sort: histerSort === 'new' ? 'date' : 'relevance', vault: vaultParam });
          result.page_key = offset + result.documents.length < result.total ? 'kura' : '';
          pageState[category] = result;
          saveState(run);
        } catch (error) {
          if (error && error.status === 401) return showStatus(...signInNote('Kura', error));
          return showStatus('Kura could not be reached.');
        }
      }
      if (!result) {
        try {
          const extra = { highlight: 'HTML' };
          if (histerKey) extra.page_key = histerKey;
          if (histerSort === 'new') extra.sort = 'date';
          result = files
            ? await histerSearch(S.filesQuery(q), PAGE_SIZE, extra)
            : code
              ? await histerSearch(S.codeQuery(q, codeFiltersFromAddress()), PAGE_SIZE, extra)
              : await histerOrClose(q, PAGE_SIZE, extra, undefined, () => webSuggestions(q));
          pageState[category] = result;
          saveState(run);
        } catch (_) {
          return showStatus('Nogon could not be reached.');
        }
      }
      // Pages is your web pages: Hister sends no notes, but an opened one
      // (Hister's `history` carries no label) is known by its address.
      const pageOf = (d) => d.label !== 'vault' && !S.isNoteURL(d.url, niwaBase, konbiniBase);
      // One video once, under whichever address Hister holds it (S.uniqueItems).
      let docs = (result.documents || []).filter((d) => vault || pageOf(d));
      if (!vault) docs = S.uniqueItems(docs);
      // Under the last of your pages, once they're all here; best match first
      // only (Nogon's vector search reads no filter, and no date order).
      const relates = !vault && !files && !code && page === 1 && histerSort !== 'new';
      const relate = () => {
        if (!relates) return;
        meaningUnder = drawnAbove;
        askMeaning(result.closeMatches || q);
        drawMeaning();
      };
      if (!docs.length && !(!vault && (result.history || []).some((h) => pageOf(h)))) {
        relate();
        return showStatus(vault ? 'No notes in the vault match.' : files ? 'None of your files match.' : code ? 'None of your code matches.' : 'None of your pages match.');
      }
      // The heading shows only here, to say the list is for another spelling.
      if (result.closeMatches) {
        $('web-title').textContent += ` · for “${result.closeMatches}”`;
        $('web-title').hidden = false;
      }
      const cards = vault ? await konbiniCards() : [];
      let lifted = 0;
      if (!vault && !files && !code && page === 1) {
        const first = withOpened(result, docs, { skipNotes: true });
        for (const card of first.cards) $('web-results').append(card);
        lifted = first.cards.length;
        docs = first.docs;
      }
      const card = (d) => (vault ? vaultCard(d, cards) : files ? fileCard(d) : code ? codeCard(d) : histerCard(d));
      appendFolded($('web-results'), docs, card);
      const from = (page - 1) * PAGE_SIZE + 1;
      const noun = vault ? 'notes' : files ? 'files' : code ? 'results' : 'pages';
      let shown = lifted + docs.length;
      const seen = new Set(docs.map((d) => d.url));
      // Hister's total is your pages alone (notes are Kura's), so both can say "of".
      const count = () => ($('timing').textContent = `${from}–${from + shown - 1} of ${Math.max(result.total || 0, from + shown - 1).toLocaleString()} ${noun}`);
      count();
      // The paging row only for an older link's Previous page; Show More sits in the list's own panel.
      $('pages').hidden = page <= 1;
      $('next').hidden = true;
      // The rest of the list, 30 more at a time, added in place until the end (Next page wanted a full page, so a
      // duplicate dropped from one hid it). A close-match page key belongs to the other spelling: no more then.
      const nextPage = async (n, key) => {
        const sort = histerSort === 'new' ? 'date' : '';
        if (vault && notesFromHister) return histerNotes(q, { limit: PAGE_SIZE, page_key: key, sort });
        if (vault) {
          const offset = (n - 1) * PAGE_SIZE;
          const r = await kuraNotes(q, { limit: PAGE_SIZE, offset, sort: sort ? 'date' : 'relevance', vault: vaultParam });
          r.page_key = offset + r.documents.length < r.total ? 'kura' : '';
          return r;
        }
        const extra = { highlight: 'HTML', page_key: key, ...(sort ? { sort } : {}) };
        return histerSearch(files ? S.filesQuery(q) : code ? S.codeQuery(q, codeFiltersFromAddress()) : q, PAGE_SIZE, extra);
      };
      let key = result.closeMatches ? '' : result.page_key || '';
      let n = page;
      if (key) {
        const more = el('button', { type: 'button', class: 'page-button primary' }, 'Show More');
        const row = el('p', { class: 'list-more' }, more);
        more.addEventListener('click', async () => {
          more.disabled = true;
          more.textContent = 'Loading…';
          try {
            const next = await nextPage(n + 1, key);
            n += 1;
            let batch = (next.documents || []).filter((d) => (vault || pageOf(d)) && !seen.has(d.url));
            if (!vault) batch = S.uniqueItems(batch);
            for (const d of batch) seen.add(d.url);
            appendFolded($('web-results'), batch, card);
            shown += batch.length;
            count();
            key = next.page_key || '';
            if (!key || !(next.documents || []).length) {
              row.remove();
              relate();
            } else {
              more.disabled = false;
              more.textContent = 'Show More';
            }
          } catch (_) {
            more.disabled = false;
            more.textContent = 'Try Again';
          }
        });
        // Centred under the last result, inside the results' panel (beside the paging row it sat on a long strip of glass).
        $('web').append(row);
      } else relate();
      if (page > 1) {
        $('prev').hidden = false;
        $('prev').addEventListener('click', (e) => (e.preventDefault(), history.back()));
      }
      return restoreScroll();
    }

    // --- The AI answer (All, first page) ------------------------------------------------
    // The AI endpoint answers the search from the web results' snippets
    // (/shiori/ai/answer; it runs the search on SearXNG itself and fetches
    // no pages). Only when opened: a collapsed section costs nothing, and a
    // page reopened on Back redraws its answer from the page's own copy.
    (async () => {
      const section = $('answer');
      const text = S.webQuery(q);
      if (!aiBase || !webLike || page !== 1 || !settings.webResults || settings.aiAnswer === false || !text || S.hasBang(q)) return;
      const status = await aiStatus;
      if (!status || !status.enabled || !status.answer) return;
      const body = $('answer-body');
      const head = section.querySelector('.fold-head');
      const button = (label, title, onclick) => {
        const b = el('button', { type: 'button', class: 'summary-button', title, 'aria-label': title }, label);
        b.addEventListener('click', onclick);
        return b;
      };
      function draw(state) {
        if (state.working) {
          return body.replaceChildren(el('p', { class: 'summary-working' }, el('span', { class: 'summary-spinner', 'aria-hidden': 'true' }), 'Answering…'));
        }
        if (state.error) {
          return body.replaceChildren(el('p', {}, state.error), button('Try Again', 'Answer again', () => load(false)));
        }
        const reply = state.reply;
        const sources = S.citedSources(reply.answer, reply.sources);
        const byNumber = new Map(sources.map((src) => [Number(src.n), src]));
        const paragraph = (line) => {
          const node = el('span');
          for (const run of S.answerRuns(line)) {
            const src = run.cite && byNumber.get(run.cite);
            if (run.text) node.append(run.text);
            else if (src) node.append(el('sup', { class: 'cite' }, el('a', { href: src.url, title: src.title || src.url }, String(run.cite))));
          }
          return node;
        };
        const parts = S.summaryParts(reply.answer);
        body.replaceChildren(
          parts.opening ? el('p', {}, paragraph(parts.opening)) : null,
          parts.points.length ? el('ul', {}, ...parts.points.map((p) => el('li', {}, paragraph(p)))) : null,
          sources.length
            ? el('ol', { class: 'answer-sources' }, ...sources.map((src) => el('li', { value: String(src.n) }, el('a', { href: src.url }, S.decodeEntities(src.title) || src.url), ' ', el('span', { class: 'origin' }, S.breadcrumb(src.url).origin))))
            : null,
          el(
            'p',
            { class: 'summary-byline' },
            S.summaryByline(reply) + ' · from the web results\u2019 snippets ',
            button('Copy', 'Copy the answer', () => navigator.clipboard.writeText(reply.answer).catch(() => {})),
            ' ',
            button('Regenerate', 'Answer again', () => load(true)),
          ),
        );
      }
      let loading = false;
      async function load(refresh) {
        if (loading) return;
        if (!refresh && pageState.answer) return draw({ reply: pageState.answer });
        loading = true;
        draw({ working: true });
        try {
          pageState.answer = await aiPost('answer', { q: text, refresh: !!refresh }, (b) => typeof b.answer === 'string');
          saveState(run);
          draw({ reply: pageState.answer });
        } catch (error) {
          draw({ error: error.message });
        } finally {
          loading = false;
        }
      }
      fold(section, false);
      head.addEventListener('click', () => {
        if (head.getAttribute('aria-expanded') === 'true') load(false);
      });
      section.hidden = false;
      if (head.getAttribute('aria-expanded') === 'true') load(false);
    })();

    // --- Hold the page until the web is in (All, first page) -------------------------
    // The Info card comes with the web results, a second after your pages:
    // drawing those first made the page jump when it arrived. So the results
    // wait, unseen under the shimmering placeholders, until the web is in or
    // has failed (restoreScroll() settles every path). Not a fixed time: on
    // All your pages and notes are drawn among the web's results, so a page
    // shown before the web was in was empty but for the AI answer.
    const holding = webLike && page === 1 && settings.webResults && settings.showInfobox !== false && !!searxBase;
    // var: restoreScroll() calls settle() on paths that return before here.
    var settled = false;
    function settle() {
      if (settled || !live()) return;
      settled = true;
      document.body.classList.remove('settling');
    }
    if (holding) {
      document.body.classList.add('settling');
      // Only a stop for a path that never settles (an error): the web gives
      // up after WEB_TIMEOUT_MS, and the Wikipedia lookup waits 3 s more.
      setTimeout(settle, WEB_TIMEOUT_MS + 5000);
    }

    // The right column (a wide window) takes the AI answer and Related
    // Searches from the start: two-col is settled by now. Waiting for the
    // web's results drew the answer in the left column, then moved it.
    placeSide.ready = true;
    placeSide();

    // --- Hister in General (first page) -----------------------------------------------

    // The web's reply, once it's in (null without one): a search of yours
    // that found nothing borrows a respelling from its related searches.
    let webArrived;
    const webReply = new Promise((resolve) => (webArrived = resolve));
    const suggest = () => webReply.then((d) => (d && d.suggestions) || []);
    // A respelling for your pages and notes: the autocomplete's, then the related searches'.
    const respellFrom = () => Promise.all([webAutocomplete(), suggest()]).then(([auto, related]) => [...auto, ...related]);
    if (webLike) didYouMeanLine(suggest());

    let histerDocs = [];
    // On All your pages and notes have no sections: a page of each goes
    // among the web results (mixIn, below), each card saying whose it is,
    // and their totals go on the Pages and Notes pills.
    let myPages = [];
    let myNotes = [];
    const showHister = category === 'general' && settings.histerInGeneral && page === 1 && !!histerBase;
    // The Code pill's count (Hister's own index, nothing spent); code is never listed on All.
    if (category === 'general' && page === 1 && hasCode && histerBase && q) {
      histerSearch(S.codeQuery(q), 1).then((r) => setPillCount('code', (r && r.total) || 0)).catch(() => {});
    }
    const showVault = category === 'general' && settings.vaultInGeneral && page === 1 && !!notesBase;
    // Your notes, from Kura or Hister (Hister's page searches leave them out).
    const vaultResult = !showVault
      ? Promise.resolve(null)
      : pageState.vault
        ? Promise.resolve(pageState.vault)
        : (notesFromHister ? histerNotes(q, { limit: ALL_COUNT }) : kuraNotes(q, { limit: ALL_COUNT })).then((r) => {
            pageState.vault = r;
            saveState(run);
            return r;
          });
    /** A count on a pill (Pages, Notes), kept for the header's redraws. */
    function setPillCount(cat, n) {
      if (!n) return;
      pillCounts[cat] = n.toLocaleString();
      try {
        sessionStorage.setItem(PILL_COUNTS_KEY, JSON.stringify({ for: pillCountsFor, counts: pillCounts }));
      } catch (_) {}
      const pill = document.querySelector(`#categories a[data-cat="${cat}"]`);
      if (!pill) return;
      pill.querySelector('.pill-count')?.remove();
      pill.append(el('span', { class: 'pill-count' }, pillCounts[cat]));
    }

    /**
     * Your pages, notes and media among the web results: taking turns
     * (S.alternate), spread evenly from the first web result to the last
     * (S.mixCounts), each card saying whose it is. With no web results,
     * the list is theirs. Again when media answers late: the cards are
     * placed afresh.
     */
    let mixedOnce = false;
    function mixIn() {
      mixedOnce = true;
      const mine = S.alternate(myPages, myNotes, myMedia).filter(Boolean);
      if (!mine.length) return;
      const list = $('web-results');
      for (const card of mine) card.remove();
      const web = [...list.children];
      for (const card of mine) {
        card.classList.add('mixed');
        const title = card.querySelector('.title');
        if (title) title.dataset.label = card.classList.contains('vault-card') ? 'Your note' : card.classList.contains('media-card') ? 'Your media' : 'Your page';
      }
      const counts = S.mixCounts(web.length, mine.length);
      let next = 0;
      if (!web.length) list.append(...mine);
      web.forEach((card, i) => {
        card.after(...mine.slice(next, next + counts[i]));
        next += counts[i];
      });
      $('web').hidden = false;
    }

    /** A section with nothing to show: its heading, faded, and why. */
    function emptySection(section, count, why) {
      section.classList.add('empty');
      count.textContent = why;
      section.querySelector('.fold-head')?.setAttribute('aria-expanded', 'false');
      section.hidden = false;
    }

    // Whether Hister or Kura answered at all (found nothing, or asked for the
    // sign-in): then the server is in reach, and a slow web doesn't send the
    // page away to DuckDuckGo.
    let answered = false;
    // Your Media on All (first page): like your pages and notes, no section of its own; its top items go among the
    // web results (mixIn), and its total on the Media pill. Never in the Back copy, the AI Answer (that sends only the
    // words) or Remember What You Open (pages and notes only).
    let myMedia = [];
    const mediaDone = category === 'general' && page === 1 && mediaOn && q
      ? S.mediaSearch(mediaServices, q, mediaGet).then((res) => {
          if (!res.items.length) return;
          answered = true;
          setPillCount('media', res.items.length);
          myMedia = res.items.slice(0, ALL_COUNT).map((item) => mediaCard(item));
        }).catch(() => {})
      : Promise.resolve();
    // The media services can be slow: the results wait for them a moment, then a late answer is mixed in after.
    const mediaWait = () => Promise.race([mediaDone, new Promise((r) => setTimeout(r, MEDIA_WAIT_MS))]);
    mediaDone.then(() => { if (mixedOnce && myMedia.length && !myMedia[0].isConnected) mixIn(); });
    // Yours that failed while the rest shows: said under the results, with
    // Try Again, rather than read as "none of yours".
    const yoursFailed = [];
    const sayYoursFailed = () => {
      if (!yoursFailed.length) return;
      const again = el('a', { href: location.href }, 'Try Again');
      again.addEventListener('click', (e) => (e.preventDefault(), location.reload()));
      $('web').hidden = false;
      $('web-status').append(`${yoursFailed.join(' and ')} didn't load. `, again);
    };
    const histerDone = (async () => {
      if (!showHister) return;
      try {
        let result = pageState.hister;
        if (!result) {
          // Hister sends no notes (S.histerText), so five is five; in Hister's own order.
          result = await histerOrClose(q, ALL_COUNT, { highlight: 'HTML' }, undefined, respellFrom, { ranked: true });
          pageState.hister = result;
          saveState(run);
        }
        answered = true;
        askMeaning(result.closeMatches || q);
        histerDocs = S.uniqueItems(result.documents || []).slice(0, ALL_COUNT);
        if (result.closeMatches) $('hister-title').textContent = `Your Pages · for “${result.closeMatches}”`;
        if (!histerDocs.length && !(result.history || []).length) return;
        const first = withOpened(result, histerDocs, { skipNotes: true });
        // At most "How Many": the pages you opened (lifted to the top) count
        // toward it (it showed 6 with 5 chosen).
        first.cards = first.cards.slice(0, ALL_COUNT);
        first.docs = first.docs.slice(0, Math.max(0, ALL_COUNT - first.cards.length));
        if (!first.cards.length && !first.docs.length) return;
        // The pages you opened (lifted to the top) first, then the rest.
        myPages = [...first.cards, ...first.docs.map(histerCard)];
        const shown = first.cards.length + first.docs.length;
        // Hister counts the pages you opened in its total, and they're shown.
        setPillCount('hister', Math.max(result.total || 0, shown));
      } catch (error) {
        // Hister unreachable: the web block (or the fallback) carries on.
        if (error && error.status) answered = true;
        yoursFailed.push('Your Pages');
      }
    })();

    // --- the vault in General (first page) ----------------------------------------------

    let vaultDocs = [];
    const vaultDone = (async () => {
      if (!showVault) return;
      try {
        const result = await vaultResult;
        if (!result) return;
        answered = true;
        vaultDocs = result.documents || [];
        if (result.closeMatches) $('vault-title').textContent = `Your Notes · for “${result.closeMatches}”`;
        if (!vaultDocs.length) return;
        const cards = await konbiniCards();
        myNotes = vaultDocs.slice(0, ALL_COUNT).map((d) => vaultCard(d, cards));
        setPillCount('vault', Math.max(result.total || 0, vaultDocs.length));
      } catch (error) {
        if (error && error.status) answered = true;
        if (!(error && error.status === 401)) yoursFailed.push('Your Notes');
        // Kura wants the sign-in: said where the notes would be. Not inside
        // the heading's button, whose link Safari would never follow: the
        // heading becomes a plain row (nothing to fold).
        if (error && error.status === 401) {
          const head = $('vault').querySelector('.fold-head');
          const row = el('div', { class: 'fold-head' }, ...head.childNodes);
          head.replaceWith(row);
          emptySection($('vault'), $('vault-count'), '');
          $('vault').classList.add('signin');
          $('vault-count').replaceChildren(...signInNote('Kura', error));
        }
      }
    })();

    // --- web block -------------------------------------------------------------------

    const wq = S.webQuery(q);
    if (!wq || !settings.webResults || !searxBase) webArrived(null);
    if (!wq || !settings.webResults) {
      await histerDone;
      await vaultDone;
      await mediaWait();
      mixIn();
      if (yoursFailed.length) sayYoursFailed();
      else if (!histerDocs.length && !vaultDocs.length) {
        showStatus(settings.webResults ? 'No pages in Nogon match.' : 'Nothing in your pages or notes matches.');
      }
      return restoreScroll();
    }
    if (!searxBase) {
      await histerDone;
      await vaultDone;
      await mediaWait();
      mixIn();
      $('web').hidden = false;
      $('web-status').replaceChildren('No web search is set up. ', el('a', { href: S.fallbackURL(q) }, 'Search DuckDuckGo'));
      sayYoursFailed();
      return restoreScroll();
    }

    const started = performance.now();
    let data = pageState.web;
    // "wiki" as a word: Wikipedia's article first, with its Info card. The
    // search without the word runs only if the typed one finds no article in
    // the reader's language (every web search counts: frugal, as AI is).
    const wikiWords = page === 1 && webLike ? S.wikiQuery(wq) : null;
    const wikiAlt = wikiWords && !(data && data.shioriWiki) ? () => searx(wikiWords).catch(() => null) : () => Promise.resolve(null);
    if (!data) {
      const url = new URL(`${searxBase}search`);
      url.search = new URLSearchParams(
        category === 'images' && animated
          ? { q: S.animatedQuery(wq), format: 'json', pageno: String(page), engines: S.ANIMATED_ENGINES }
          : { q: wq, format: 'json', pageno: String(page), categories: webLike ? 'general' : category },
      ).toString();
      if (time) url.searchParams.set('time_range', time);
      if (S.safeSearchLevel(settings.safeSearch)) url.searchParams.set('safesearch', S.safeSearchLevel(settings.safeSearch));
      try {
        data = await fetchJSON(url.href, { timeout: page === 1 && webLike ? WEB_TIMEOUT_MS : 10000 });
        pageState.web = data;
        saveState(run);
      } catch (err) {
        webArrived(null);
        // Cancelled (the page being left, or an abort other than our wait):
        // not the web failing. Nothing to say, and nowhere to go.
        if (leaving() || (err && err.name === 'AbortError' && !err.timedOut)) return;
        // A stock SearXNG answers 403 to format=json: say so, rather than empty results or a jump to DuckDuckGo.
        if (err && err.status === 403) {
          await histerDone;
          await vaultDone;
          await mediaWait();
          reveal();
          $('web').hidden = false;
          $('web-status').replaceChildren(
            "SearXNG doesn't allow JSON results: turn on formats: json under search: in its settings.yml. ",
            el('a', { href: S.fallbackURL(q) }, 'Search DuckDuckGo'),
          );
          if (yoursFailed.length) {
            $('web-status').append(el('br'));
            sayYoursFailed();
          }
          mixIn();
          return restoreScroll();
        }
        if (page === 1 && webLike) {
          await histerDone;
          await vaultDone;
          await mediaWait();
          // Nothing answered at all (VPN off): plain DuckDuckGo, without a
          // trace here. With your pages or notes on screen, or Hister or Kura
          // answering (nothing found, a sign-in asked), stay and say so: a
          // slow web alone sent the page away (the jump away was jarring).
          if (leaving() || !live()) return;
          if (!histerDocs.length && !vaultDocs.length && !answered) {
            location.replace(S.fallbackURL(q));
            return;
          }
          reveal();
          $('web').hidden = false;
          // Try Again asks afresh (Reload never redraws from the saved copy).
          const again = el('a', { href: location.href }, 'Try Again');
          again.addEventListener('click', (e) => (e.preventDefault(), location.reload()));
          $('web-status').replaceChildren(
            "Web results didn't answer. ",
            again,
            ' · ',
            el('a', { href: S.fallbackURL(q) }, 'Search DuckDuckGo'),
          );
          if (yoursFailed.length) {
            $('web-status').append(el('br'));
            sayYoursFailed();
          }
          mixIn();
          return restoreScroll();
        }
        await histerDone;
        showStatus('SearXNG could not be reached.');
        return;
      }
    }
    if (wikiWords && !data.shioriWiki) {
      data.shioriWiki = (await Promise.race([findWikipedia(data, wikiAlt), new Promise((r) => setTimeout(r, 3000))])) || {};
      pageState.web = data;
      saveState(run);
    }
    const wiki = data.shioriWiki || {};
    webArrived(data);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    await histerDone;
    await vaultDone;
    await mediaWait();
    sayYoursFailed();

    const corrections = (data.corrections || []).filter((c) => typeof c === 'string' && c !== wq);
    if (corrections.length) {
      $('correction').replaceChildren(
        'Did you mean ',
        el('a', { href: link({ q: corrections[0], p: 1 }) }, corrections[0]),
        '?',
      );
      $('correction').hidden = false;
    }
    const box = wiki.infobox || (data.infoboxes && data.infoboxes[0]);
    if (settings.showInfobox && webLike && page === 1 && box) {
      $('infobox-slot').querySelector('.infobox')?.remove();
      $('infobox-slot').append(infobox(box)); // last, under the AI answer and Related Searches
    }
    const suggestions = (data.suggestions || []).filter((s) => typeof s === 'string' && s !== wq).slice(0, 8);
    function drawRelated(list) {
      for (const s of list) {
        $('suggestion-list').append(el('li', {}, el('a', { href: link({ q: s, p: 1 }) }, s)));
      }
      // A compact row, shut until opened (then remembered, as fold() does).
      fold($('suggestions'));
      $('suggestions').hidden = false;
    }
    if (settings.showRelated && page === 1 && webLike) {
      if (suggestions.length) drawRelated(suggestions);
      // The engines that send related searches drop out now and then (a
      // CAPTCHA, a rate limit): the autocomplete's completions stand in.
      else {
        webAutocomplete().then((auto) => {
          const typed = wq.toLowerCase();
          const list = auto.filter((s) => s.toLowerCase() !== typed).slice(0, 8);
          if (list.length && $('suggestions').hidden) drawRelated(list);
        });
      }
    }

    // All's web results in score order, the same page once; on the first page the site the
    // search (or its respelling, if the autocomplete has answered by now) names first.
    let ordered = data.results;
    if (category === 'general') {
      const auto = page === 1 ? await Promise.race([webAutocomplete(), new Promise((r) => setTimeout(() => r([]), 300))]) : [];
      ordered = page === 1 ? S.webOrder(data.results, [wq, S.didYouMean(wq, auto)]) : S.webByScore(data.results);
    }
    let results = S.wikiFirst(ordered, wiki.article, wiki.found).filter((r) => r && isHTTP(r.url));
    if (category === 'images' && animated) results = results.filter(S.isAnimated);
    // Images: the last page's held-back pictures first (those this page already has, once).
    const carryKey = (p) => JSON.stringify([q, category, time, p, animated]);
    if (category === 'images') {
      if (!pageState.carried) {
        const carry = (await chrome.storage.local.get([CARRY_KEY]))[CARRY_KEY];
        pageState.carried = carry && carry.key === carryKey(page) && Array.isArray(carry.results) ? carry.results : [];
        if (pageState.carried.length) saveState(run);
      }
      const here = new Set(pageState.carried.map((r) => r.url));
      results = [...pageState.carried, ...results.filter((r) => !here.has(r.url))];
    }
    $('web').hidden = false;
    placeSide(); // lined up again with the results drawn
    $('web-title').textContent = webLike ? 'Web' : CATEGORIES.find(([c]) => c === category)[1];
    const count = data.number_of_results > 0 ? `${data.number_of_results.toLocaleString()} results · ` : '';
    $('timing').textContent = cached ? count.replace(/ · $/, '') : `${count}${seconds} s`;
    $('engines').textContent = S.engineHealthLine(S.unansweredEngines(data));

    if (!results.length) {
      showStatus(category === 'images' && animated ? 'No animated images.' : 'No web results.');
      if (category === 'images') webChoiceBar([], () => {});
    } else if (category === 'images') {
      // 60 tiles at a time; the rest on request. Drawn again for each choice in the row (size, shape…).
      $('images').hidden = false;
      const tileOf = new Map(results.map((r) => [r, imageTile(r)]));
      const resultOf = new Map([...tileOf].map(([r, tile]) => [tile, r]));
      let tiles = [];
      let shown = 0;
      const more = el('button', { type: 'button', class: 'page-button show-more' }, 'Show more images');
      // Only full rows while there's more: the last row's leftovers wait for Show more images, or lead the next
      // page (held, never dropped). Again as the window narrows or widens, or a picture that won't load leaves.
      const hold = () => {
        if (!run.landed || !$('images').isConnected) return;
        const shownTiles = [...$('images').children];
        for (const tile of shownTiles) tile.classList.remove('held');
        const columns = getComputedStyle($('images')).gridTemplateColumns.split(' ').filter(Boolean).length;
        const extra = columns > 1 && shownTiles.length > columns ? shownTiles.length % columns : 0;
        const held = extra ? shownTiles.slice(-extra) : [];
        for (const tile of held) tile.classList.add('held');
        const carry = more.hidden ? held.map((tile) => resultOf.get(tile)).filter(Boolean) : [];
        chrome.storage.local.set({ [CARRY_KEY]: { key: carryKey(page + 1), results: carry } });
      };
      let holdFrame = 0;
      const holdSoon = () => {
        cancelAnimationFrame(holdFrame);
        holdFrame = requestAnimationFrame(hold);
      };
      new MutationObserver(holdSoon).observe($('images'), { childList: true });
      new ResizeObserver(holdSoon).observe($('images'));
      const showMore = () => {
        for (const tile of tiles.slice(shown, shown + 60)) $('images').append(tile);
        shown += 60;
        more.hidden = shown >= tiles.length;
        holdSoon();
      };
      more.addEventListener('click', showMore);
      $('images').after(el('p', { class: 'more' }, more));
      // Pictures naming the search's "quoted phrases" lead: image engines treat quotes loosely.
      webChoiceBar(S.phrasesFirst(q, results), (kept) => {
        tiles = kept.map((r) => tileOf.get(r)).filter(Boolean);
        $('images').replaceChildren();
        $('images').dataset.total = String(tiles.length);
        shown = 0;
        showMore();
        $('web-status').replaceChildren(tiles.length ? '' : 'Nothing matches these filters.');
      });
    } else if (category === 'general' && page === 1) {
      // A web result that's one of your pages is one entry: your page, in the
      // web's place (a "wiki" search's article stays first), its title opening
      // the website. The rest of yours are mixed in after (mixIn).
      const fold = S.foldMine(results.map((r) => r.url), myPages.map((card) => card.dataset.preview));
      const cards = [];
      for (const row of fold.rows) {
        if (row.mine >= 0) {
          const card = myPages[row.mine];
          card.classList.add('mixed');
          const title = card.querySelector('.title');
          if (title) title.dataset.label = 'Your page';
          $('web-results').append(card);
          continue;
        }
        const r = results[row.web];
        const card = webCard(r);
        $('web-results').append(card);
        cards.push([r, card]);
      }
      myPages = fold.rest.map((i) => myPages[i]);
      markSaved(cards);
    } else {
      // Web leaves out what Your Pages showed.
      const shown = category === 'general' ? S.annotateWeb(results, histerDocs, []) : results;
      const cards = shown.map((r) => [r, webCard(r)]);
      markSaved(cards);
      // Videos and News: drawn again for each choice in the row (order, length, source).
      const cardOf = new Map(cards);
      webChoiceBar(shown, (kept) => {
        $('web-results').replaceChildren(...kept.map((r) => cardOf.get(r)));
        $('web-status').replaceChildren(kept.length ? '' : 'Nothing matches these filters.');
      });
    }
    if (category === 'general' && page === 1) mixIn();

    // Paging, as SearXNG does it.
    if (results.length) {
      $('pages').hidden = false;
      $('next').href = link({ p: page + 1 });
      if (page > 1) {
        $('prev').hidden = false;
        $('prev').href = link({ p: page - 1 });
      }
    }
    restoreScroll();
  }
  currentRun.initial = true;
  show(currentRun);

  // --- Tabs switch in place --------------------------------------------------------
  // Another tab, page, sort or time range of the same search is drawn into a
  // fresh main beside the one on screen, which stays where it was until the
  // new results are in (dimmed if they take a moment), then gives way at
  // once: no blank page between them, no flash. The address follows, and
  // Back and Forward switch the same way. A new search loads a new page.
  const SLOW_SWITCH_MS = 3000;
  /** Goes to `href`: in place when it's this search's, else as a link would. */
  function goTo(href) {
    if (!switchTo(href)) location.href = href;
  }
  function switchTo(href, push = true) {
    let url;
    try {
      url = new URL(href, location.href);
    } catch (_) {
      return false;
    }
    if (url.origin !== location.origin || url.pathname !== location.pathname || url.hash) return false;
    const next = new URLSearchParams(url.search);
    if ((next.get('q') || '').trim() !== q || next.has('layout')) return false;
    // The tab already showing (or coming in): nothing to do.
    if (push && url.search === location.search) return true;
    if (push) {
      // The page puts each tab back where it was left (persist's y) itself.
      history.scrollRestoration = 'manual';
      history.pushState(null, '', url.search);
    }
    startRun(url.search);
    return true;
  }
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const a = event.target.closest && event.target.closest('a[href]');
    if (!a || a.target || a.hasAttribute('download')) return;
    if (switchTo(a.getAttribute('href'))) event.preventDefault();
  });
  addEventListener('popstate', () => {
    if (location.search === currentRun.search) return;
    if ((new URLSearchParams(location.search).get('q') || '').trim() !== q) return location.reload();
    startRun(location.search);
  });

  function startRun(search) {
    const prev = currentRun;
    persist(prev);
    params = new URLSearchParams(search);
    time = timeOf(params);
    animated = animatedOf(params);
    page = pageOf(params);
    histerKey = params.get('hk') || '';
    histerSort = sortOf(params);
    vaultParam = params.get('vault') || 'all';
    category = categoryOf(params, nextHeader.categories);
    webLike = category === 'general' || category === 'web';
    // The last tab's results stay up while this one's come in (or the ones
    // before it, when it hadn't shown any yet); one that never showed any goes.
    if (prev.revealed) holdOld(prev.main);
    const held = document.querySelector('main.tab-snapshot');
    const main = pristineMain.cloneNode(true);
    (held || prev.main).before(main);
    if (prev.main !== held) dropMain(prev.main);
    currentRun = newRun(search, main, knownCache, false);
    ({ cached, pageState } = currentRun);
    watchMain(main);
    // The header is the new tab's at once: its pill, its time range or sort.
    $('time-label').after($('sort-label'));
    for (const group of $('tools-row').querySelectorAll('.list-controls')) group.remove();
    drawHeader(nextHeader);
    $('timing').textContent = '';
    $('engines').textContent = '';
    hideSuggest();
    $('recent').hidden = true;
    document.body.classList.add('pending');
    document.body.classList.remove('settling');
    if (held) {
      main.classList.add('tab-incoming');
      // As tall as what it replaces meanwhile, so nothing beside it or under it moves (the preview pane, the page's height).
      main.style.minHeight = `${held.getBoundingClientRect().height / (parseFloat(document.body.style.zoom) || 1)}px`;
      // Taking long (the Small Web can): its placeholders rather than the last tab's results.
      currentRun.slowTimer = setTimeout(() => land(currentRun), SLOW_SWITCH_MS);
    } else {
      land(currentRun);
    }
    show(currentRun);
  }

  /** A tab's main, done with: off the page, and no longer watched. */
  function dropMain(main) {
    unwatchMain(main);
    for (const img of main.querySelectorAll('img[data-src]')) nearScreen.unobserve(img);
    main.remove();
  }

  /** The tab on screen stays, laid over where it was, out of the way of the one coming in. */
  function holdOld(old) {
    const z = parseFloat(document.body.style.zoom) || 1;
    const box = old.getBoundingClientRect();
    const body = document.body.getBoundingClientRect();
    old.querySelector('#skeleton')?.remove();
    old.classList.add('tab-snapshot');
    old.inert = true;
    old.setAttribute('aria-hidden', 'true');
    Object.assign(old.style, { top: `${(box.top - body.top) / z}px`, left: `${(box.left - body.left) / z}px`, width: `${box.width / z}px` });
    document.body.classList.add('switching');
  }

  /** The new tab takes the old one's place: shown, laid out as its tab, at the top. */
  function land(run) {
    if (run.landed || run !== currentRun) return;
    run.landed = true;
    clearTimeout(run.slowTimer);
    document.querySelectorAll('main.tab-snapshot').forEach(dropMain);
    document.body.classList.remove('switching');
    run.main.classList.remove('tab-incoming');
    run.main.style.minHeight = '';
    document.body.dataset.cat = params.get('cat') || 'general';
    document.body.classList.toggle('two-col', wideCat(category) && !!searxBase && twoColumns(nextHeader));
    if (previewPane.isOpen()) previewPane.clear();
    window.scrollTo(0, 0);
    placeSide();
  }

  /** SearXNG's first page of general results for `text`. */
  function searx(text, params = {}) {
    const url = new URL(`${searxBase}search`);
    url.search = new URLSearchParams({ q: text, format: 'json', pageno: '1', categories: 'general', ...params }).toString();
    if (S.safeSearchLevel(settings.safeSearch)) url.searchParams.set('safesearch', S.safeSearchLevel(settings.safeSearch));
    return fetchJSON(url.href, { timeout: WEB_TIMEOUT_MS });
  }

  /**
   * For a "wiki" search: the Wikipedia article to put first ({ article,
   * found, infobox }, or {}). The article is the first in the typed
   * search's results, else in the search without "wiki" (`alt`, already
   * under way). Its Info card is SearXNG's wikipedia engine's, which only
   * answers an exact title (`!wp Gemini (astrology)`; `!wp gemini zodiac`
   * finds nothing), so it's asked for by the article's title. All through
   * SearXNG: Shiori never calls Wikipedia itself.
   */
  async function findWikipedia(main, alt) {
    const langs = navigator.languages || [];
    const readers = (a) => langs.some((l) => l.toLowerCase().split('-')[0] === a.lang);
    let article = S.wikipediaArticle(main.results, langs);
    let found = null;
    // None, or only one in another language: try the search without "wiki".
    if (!article || !readers(article)) {
      const other = await alt();
      const better = other && S.wikipediaArticle(other.results, langs);
      if (better && (!article || readers(better))) {
        article = better;
        found = other.results[better.index];
      }
    }
    if (!article) return {};
    let box = (main.infoboxes || []).find((ib) => ib && ib.engine === 'wikipedia') || null;
    if (!box && settings.showInfobox) {
      const wp = await searx(`!wp ${article.title}`, { language: article.lang }).catch(() => null);
      box = ((wp && wp.infoboxes) || []).find((ib) => ib && ib.engine === 'wikipedia') || null;
    }
    return { article, found, infobox: box };
  }

  // The Info card beside the results (wide windows, see search.css): its
  // top level with the first result's box, whatever heading is above it.
  // A wide window's right column holds the AI answer, Related Searches and
  // Info, as a sidebar (it often had no Info card and sat empty). They
  // go back to their places on a narrow window or beside the preview pane,
  // which hide the column.
  function sideColumn() {
    // Images' tiles take both columns: anything for the side stays in the results' column.
    return document.body.classList.contains('two-col') && document.body.dataset.cat !== 'images'
      && !document.body.classList.contains('with-preview') && matchMedia('(min-width: 1100px)').matches;
  }
  function placeSide() {
    // Only once the page's layout is settled (the preview pane calls this
    // from the start).
    if (!placeSide.ready) return;
    const slot = $('infobox-slot');
    const side = sideColumn();
    // The AI answer first (folded: it asks the AI only when opened), Related
    // Searches under it, then Info.
    if (side && $('answer').parentElement !== slot) slot.prepend($('answer'), $('suggestions'));
    if (!side && $('answer').parentElement === slot) {
      slot.parentElement.insertBefore($('answer'), slot);
      // After Info, so the three compact rows sit together, alike (not inside the web's panel, which inset it).
      slot.after($('suggestions'));
    }
    slot.classList.toggle('side', side);
    alignInfo();
    alignField();
    // And again once the move and the results around it have been laid out:
    // measured in the same turn, the column landed a few pixels low.
    requestAnimationFrame(() => alignInfo());
    setTimeout(() => alignInfo(), 600);
  }
  matchMedia('(min-width: 1100px)').addEventListener('change', () => placeSide());

  /**
   * From 1100px up the field is in the top row over the results' column: as
   * wide as it, and level with its left edge. It's measured from the column as drawn, not
   * worked out from the page's own sums, so a browser that sizes the grid's
   * tracks or the zoomed units a little differently still lines up. Below
   * 1100px, and on the start page, the stylesheet places it.
   */
  function alignField() {
    const field = $('search');
    const props = ['grid-column', 'grid-row', 'justify-self', 'margin-left', 'margin-right', 'width', 'max-width', 'padding'];
    for (const p of props) field.style.removeProperty(p);
    if (document.body.classList.contains('home') || !matchMedia('(min-width: 1100px)').matches) return;
    const main = document.querySelector('main');
    const header = document.querySelector('header');
    if (!main || !header) return;
    // The zoomed page's own pixels (what a CSS length is) against the
    // screen's (what a rect is).
    const z = parseFloat(document.body.style.zoom) || 1;
    const column = main.getBoundingClientRect();
    let left = column.left;
    let right = column.right;
    // Two columns: main is a grid of the results and the Info card, and its
    // first track is the results' (a computed track is in the zoomed px).
    const style = getComputedStyle(main);
    if (style.display === 'grid') {
      const first = parseFloat(style.gridTemplateColumns.split(' ')[0]);
      if (first > 0) right = column.left + first * z;
    }
    if (!(right - left > 160)) return;
    const box = header.getBoundingClientRect();
    const inner = box.left + (parseFloat(getComputedStyle(header).paddingLeft) || 0) * z;
    field.style.setProperty('grid-column', '1 / -1');
    field.style.setProperty('grid-row', '1');
    field.style.setProperty('justify-self', 'start');
    field.style.setProperty('margin-left', `${(left - inner) / z}px`);
    field.style.setProperty('margin-right', '0');
    field.style.setProperty('width', `${(right - left) / z}px`);
    field.style.setProperty('max-width', 'none');
    field.style.setProperty('padding', '0');
  }

  function alignInfo() {
    const slot = $('infobox-slot');
    const main = slot.parentElement;
    slot.style.marginTop = '';
    // Its first box that's drawn (a hidden AI answer has none).
    const top = [...slot.children].find((c) => !c.hidden && c.offsetHeight);
    if (!top || getComputedStyle(main).display !== 'grid') return;
    // The first box drawn in the results' column: Did you mean, a panel (AI
    // Answer), a section's heading row, or the first web card. Not the first .card:
    // inside a collapsed section cards are clipped, not hidden, and Info
    // lined up with an unseen one, well below the top.
    // Over a background too: what's on the glass lines up, not the glass's edge.
    const first = (() => {
      for (const el of main.children) {
        if (el === slot || el.hidden || el.id === 'skeleton' || !el.offsetHeight) continue;
        if (el.id === 'web') return el.querySelector('.panel:not([hidden]), .card') || el;
        return el.matches('.fold:not(.panel)') ? el.querySelector('.fold-head') : el;
      }
      return null;
    })();
    if (!first) return;
    // The card's own box against the first result's, as drawn; then once
    // more for what's left (the pinned column's layout shifts it a little).
    // Measured unpinned: scrolled down (a section opened there), the
    // sticky column and an open section's sticky heading sit where they're
    // stuck, and the card kept that offset once scrolled back up.
    const pinned = [slot, first];
    for (const el of pinned) Object.assign(el.style, { position: 'relative', top: '0' });
    let margin = 0;
    for (let i = 0; i < 3; i++) {
      const gap = first.getBoundingClientRect().top - top.getBoundingClientRect().top;
      if (Math.abs(gap) < 1) break;
      margin = Math.max(0, margin + gap);
      slot.style.marginTop = `${Math.round(margin)}px`;
    }
    for (const el of pinned) Object.assign(el.style, { position: '', top: '' });
  }


  /** A few Hister searches (S.urlLookupQueries) mark the web results already saved (visited) or kept. */
  async function markSaved(cards) {
    const lookups = S.urlLookupQueries(cards.map(([r]) => r.url));
    if (!lookups.length || !histerBase) return;
    try {
      const replies = await Promise.all(lookups.map((q) => histerSearch(q, 100).catch(() => null)));
      const labels = S.savedLabels(replies.flatMap((r) => (r && r.documents) || []));
      for (const [r, card] of cards) {
        const key = S.normalizeURL(r.url);
        if (!labels.has(key)) continue;
        const meta = card.querySelector('.meta');
        const label = labels.get(key);
        meta.prepend(label ? labelChip(label) : chip('visited', 'visited'));
      }
    } catch (_) {}
  }
})();
