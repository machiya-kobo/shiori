// Shiori as a web app: the native app's Library (All · Pages · Notes ·
// Opened) with its search field on top (All · Pages · Notes · Web, live as
// you type), Sort · Group · Filter, Labels and collections, the preview,
// label and delete, Export & Feed, and Settings (this browser's own). It looks and works as the apps do; the apps are the reference.
// No build step: modules and the DOM. `window.ShioriSearch` (search-core.js,
// shared with the search page) has the note and link rules.

import * as api from './api.js';

const S = window.ShioriSearch;
const $ = (id) => document.getElementById(id);
const wide = () => matchMedia('(min-width: 1100px)').matches;
const sidebarShown = () => matchMedia('(min-width: 760px)').matches;

// --- Small things ----------------------------------------------------------------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'href') {
      // Every link the app makes: the web, Shiori's own schemes or its own
      // pages, never javascript: or data: from a stored address.
      const href = S.linkHref(String(v), location.href);
      if (href) el.setAttribute('href', href);
    } else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.setAttribute('style', v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const ICONS = {
  back: '<path d="M15 18l-6-6 6-6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  library: '<path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l4 1-3 14-4-1z"/>',
  tag: '<path d="M20.6 13.4L13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>',
  open: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2.2 5-5 2.2 2.2-5z"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  stack: '<path d="M4 7h16M6 4h12M4 7v12a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  // Collections (S.collectionIcon), matching the app's SF Symbols.
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.9 1.2-1.8-.6-1-.1-2.2 1.1-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  controller: '<path d="M6 8h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.4 1.8L15 13H9l-1.6 1.8A3 3 0 0 1 2 13v-1a4 4 0 0 1 4-4z"/><path d="M7 11v3M5.5 12.5h3"/><circle cx="16" cy="11" r=".6"/><circle cx="18" cy="12.8" r=".6"/>',
  helm: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  food: '<path d="M7 2v8M5 2v5a2 2 0 0 0 4 0V2M7 10v12M17 2c-2 2-2 6 0 8v12"/>',
  travel: '<path d="M2 16l20-8-3-2-8 3-5-3-2 1 4 4-4 2z"/><path d="M4 21h16"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  heart: '<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>',
  server: '<rect x="4" y="3" width="16" height="7" rx="1.5"/><rect x="4" y="14" width="16" height="7" rx="1.5"/><path d="M8 6.5h.01M8 17.5h.01"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><rect x="9.5" y="10" width="5" height="4" rx="1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2 2 0 0 1-3-3l7.5-7.5a4 4 0 0 0-2-2z"/><path d="M4 20l3-3"/>',
  masks: '<path d="M4 5h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M11 12h9v5a4.5 4.5 0 0 1-9 0"/><path d="M6.5 8h.01M10.5 8h.01M14 15h.01M17.5 15h.01"/>',
  leaf: '<path d="M5 19c0-8 5-13 15-14-1 10-6 15-14 15"/><path d="M5 19l8-8"/>',
  // Kura (read a note on the web): an open book, not an archive box, which
  // reads as "archive this" elsewhere.
  openbook: '<path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5C17 4 14 4.5 12 6z"/><path d="M12 6v14.5"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  sort: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>',
  group: '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="16" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/>',
  filter: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9h9M9.5 12.5h5M11 16h2"/>',
  photo: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  // Settings' pages, as the apps' symbols.
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  feed: '<path d="M5 11a8 8 0 0 1 8 8M5 4a15 15 0 0 1 15 15"/><circle cx="6" cy="18" r="1.5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  // AI Answer and Summarize: what they give you (an answer, a few lines), never a sparkle.
  answer: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  summary: '<path d="M4 6h16M4 10h16M4 14h10M4 18h7"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || '';
  return svg;
}
/** replaceChildren, leaving out null and false (it would print "null"). */
function fill(el, ...children) {
  el.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

function iconButton(name, label, onclick) {
  return h('button', { class: 'icon-button', type: 'button', 'aria-label': label, title: label, onclick }, icon(name));
}

/** The app's colour for a label (search-core's hash, one of eight). */
const chipVar = (label) => `var(--chip${S.labelChipIndex(label)})`;
const chip = (label) => h('span', { class: 'chip', style: `--chip: ${chipVar(label)}` }, label);
/** A result's label tag: opens that label's pages (not the row it sits on). */
const labelTag = (label) =>
  h('button', {
    type: 'button', class: 'chip link-chip', style: `--chip: ${chipVar(label)}`, title: `Pages labelled ${label}`,
    onclick: (e) => (e.stopPropagation(), go('list', { q: `label:${label}`, t: label })),
    onkeydown: (e) => e.stopPropagation(),
  }, label);

/**
 * A note's chip names its vault ("Work vault"), since Notes mix vaults.
 * A click shows
 * Notes from that vault.
 */
const vaultTag = (url) => {
  const { name, text } = S.vaultChip(url, kuraVaults);
  return h('button', {
    type: 'button', class: 'chip link-chip', style: `--chip: ${chipVar(text)}`, title: name ? `Notes in ${text}` : 'A note',
    onclick: (e) => {
      e.stopPropagation();
      if (!name) return;
      changeSetting('notesVault', name);
      const { view, params } = route();
      if (view === 'search') go('search', { q: params.get('q') || '', s: 'notes' });
      else go('library', { s: 'notes' });
    },
    onkeydown: (e) => e.stopPropagation(),
  }, text);
};

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(seconds) {
  if (!seconds) return '';
  const diff = seconds - Date.now() / 1000;
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, size] of units) if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit);
  return 'just now';
}

/** Hister's snippet HTML, keeping only <mark>: text everywhere else. */
function snippet(html) {
  const out = h('div', { class: 'snippet' });
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  (function walk(node, into) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) into.append(child.textContent);
      else if (child.nodeName === 'MARK') into.append(h('mark', {}, child.textContent));
      else walk(child, into);
    }
  })(doc.body.firstChild, out);
  return out;
}

function toast(text) {
  const t = h('div', { class: 'status', role: 'status', style: 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 16px;z-index:30' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied');
  } catch (_) {
    prompt('Copy the link:', text);
  }
}

// --- Settings: this browser's own (nothing is shared between devices) --------

const DEFAULTS = {
  theme: 'system', palette: 'tokyo-night', textSize: 'system', previewImages: true, rememberOpened: true, saveOpenedWeb: false, searchHistory: true,
  histerCount: 5, vaultCount: 3, webResults: true,
  // The build's SHIORI_OBSIDIAN_VAULT, else none.
  obsidianVault: fromBuild('__SHIORI_OBSIDIAN_VAULT__'),
  // The notes' homes, from the build (the server passes them in).
  niwaURL: fromBuild('__SHIORI_KURA_URL__'), konbiniURL: fromBuild('__SHIORI_KONBINI_URL__'),
  foldRepeats: true, searchFilters: true, relatedByMeaning: true, labelSuggestions: true, newsBlurURL: '', aiAnswer: true,
  showOpened: true, resultStyle: 'tint', clickOpens: 'auto', smallWebTab: true, smallWebOpen: 'gateway', safeSearch: 'off',
  // How the pills sit when they don't fit: 'auto' (wrap) or 'scroll'. This browser's own.
  pillRow: 'auto',
  // Which of Kura's vaults the Notes lists search: 'all', or one's name.
  notesVault: 'all',
  // Where notes come from: '' until chosen (Kura when one is set up), 'kura' or 'hister'.
  notesSource: '',
};
// Result Style back to Tint, once, whatever was saved before (the user's
// call, 0.5.0); a style chosen after that is kept.
if (!readLocal('shioriResultStyleReset')) {
  const saved = readLocal('shioriAppSettings');
  if (saved && saved.resultStyle) writeLocal('shioriAppSettings', { ...saved, resultStyle: 'tint' });
  writeLocal('shioriResultStyleReset', true);
}
let settings = { ...DEFAULTS, ...readLocal('shioriAppSettings') };
// The house's shared choices: theme and text size set in
// any Machiya room on this device count here too, and ours count there.
const HOUSE = S.houseSettings(document.cookie, { mine: settings.textSize, steps: 'rooms' });
if (HOUSE.theme) settings.theme = HOUSE.theme;
if (HOUSE.palette) settings.palette = HOUSE.palette;
if (HOUSE.textSize) settings.textSize = HOUSE.textSize;
let recents = readLocal('shioriAppRecents') || [];

/** A value the build stamps in, or '' when it wasn't. */
/** Where this build's source is (SHIORI_SOURCE_URL), if it says. */
const SOURCE_URL = S.sourceLink(fromBuild('__SHIORI_SOURCE_URL__'));

/**
 * Whether the build has the small-web gateway (SHIORI_SMALLWEB_URL; the
 * hosted pages reach it at /smallweb/): Add Page and the share target save
 * through it, so without it neither is offered.
 */
const SMALLWEB = fromBuild('__SHIORI_SMALLWEB_URL__') !== '';
/** Save Web Results You Open is offered once the gateway says it can (api.webSaveReady). */
let webSaveOffered = false;
if (SMALLWEB) void api.webSaveReady().then((ready) => { webSaveOffered = ready; });
/**
 * The media services this host routes (SHIORI_MEDIA, "jellyfin=https://…/,…"; docs/media.md): each reached at its
 * /<name>/ here, which adds its token, the address after "=" only for links. None: no Media pill.
 */
const MEDIA_STAMP = fromBuild('__SHIORI_MEDIA__');
const MEDIA = S.mediaServicesFromBuild(MEDIA_STAMP, '/');
/** The build's privacy front ends (SHIORI_FRONTENDS: Redlib, Invidious…), for a page's menu. */
const FRONTENDS = S.frontendInstances(fromBuild('__SHIORI_FRONTENDS__'));
// A host with no feed service (the shiori-web image without SHIORI_FEED_URL) says so; unstamped builds keep the feeds.
const FEED_SERVICE = fromBuild('__SHIORI_FEED__') !== 'off';

/** A new tab on a link the app may open (S.linkHref): never javascript: or data:. */
function openTab(url) {
  const href = S.linkHref(String(url || ''), location.href);
  if (href) window.open(href, '_blank', 'noopener');
}

function fromBuild(value) {
  return value.startsWith('__') ? '' : value;
}

function readLocal(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch (_) {
    return null;
  }
}
function writeLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {}
}

function changeSetting(key, value, { fromAccount = false } = {}) {
  settings = { ...settings, [key]: value };
  // With the Settings sheet open a change is previewed, and kept only on
  // Save (saveSettings); the account's own answer is kept at once.
  if (settingsDraft && !fromAccount) {
    settingsDraft.keys.add(key);
    if (key === 'searchHistory' && value === false) recents = [];
    applyLook();
    return;
  }
  if (settingsDraft) settingsDraft.before[key] = value;
  writeLocal('shioriAppSettings', settingsDraft ? settingsDraft.before : settings);
  // Theme and text size are the house's too (the other rooms read them).
  const shared = S.houseCookie(key, value, location.hostname, { steps: 'rooms' });
  if (shared) document.cookie = shared;
  applyLook();
  // A setting that follows the person goes to the account soon after.
  if (!fromAccount && (['theme', 'palette', 'textSize', 'pills'].includes(key) || Object.hasOwn(S.prefsShioriKeys(), key))) soonContact();
  if (key === 'searchHistory' && value === false) {
    recents = [];
    writeLocal('shioriAppRecents', recents);
  }
}

// The rooms' steps (machiya.css: 12, 13, 14, 15 and 16 px for Extra Small to
// Extra Large), so a size chosen here or in Kura looks the same in both and
// reads back as itself (S.houseSettings' `rooms` steps); Medium and the two
// largest are Shiori's own, between and beyond them.
const TEXT_SCALE = { xSmall: 12 / 14, small: 13 / 14, medium: 0.96, large: 15 / 14, xLarge: 16 / 14, xxLarge: 1.24, xxxLarge: 1.36 };
/**
 * Standard's scale: 1, or in Safari the system's text size (Dynamic Type)
 * over its default body size (17 px), read from the system body font. The
 * app's sizes are rem, so the root's size scales them all. A Mac's system
 * text is 13 points, which read small: Standard starts 1.2 times larger
 * there, as the Mac app (TextSize.macBase) and the search page (MAC_BASE).
 * An iPad also says "Mac", with a touch screen.
 */
const MAC_BASE = 1.2;
const IS_MAC = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
function systemTextScale() {
  if (!(window.CSS && CSS.supports && CSS.supports('font', '-apple-system-body'))) return 1;
  const probe = h('span', { style: 'font: -apple-system-body; position: absolute; visibility: hidden' }, 'x');
  document.body.append(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize) || 17;
  probe.remove();
  return (px / 17) * (IS_MAC ? MAC_BASE : 1);
}
function applyLook() {
  const theme = settings.theme === 'day' || settings.theme === 'night' ? settings.theme : '';
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  // The rooms' themes (palettes.css): Tokyo Night is the page's own colours.
  const palette = Object.hasOwn(S.PALETTES, settings.palette) ? settings.palette : 'tokyo-night';
  if (palette !== 'tokyo-night') document.documentElement.dataset.palette = palette;
  else delete document.documentElement.dataset.palette;
  // The browser's (and the installed app's) bar follows the chosen theme:
  // one colour for Night or Day, the system's pair for System.
  const metas = S.themeColorMetas(theme, palette);
  const shown = [...document.querySelectorAll('meta[name="theme-color"]')];
  if (shown.length !== metas.length || metas.some((m, i) => shown[i].content !== m.content || (shown[i].media || '') !== m.media)) {
    shown.forEach((m) => m.remove());
    const at = document.querySelector('meta[name="color-scheme"]');
    for (const m of metas.slice().reverse()) at.after(h('meta', { name: 'theme-color', content: m.content, media: m.media || undefined }));
  }
  // How your pages, notes and opened pages stand apart: app.css keys off it.
  document.body.dataset.resultStyle = ['tint', 'solid', 'bar', 'none'].includes(settings.resultStyle) ? settings.resultStyle : 'tint';
  document.body.dataset.pillRow = settings.pillRow === 'scroll' ? 'scroll' : 'auto';
  // What a click on a row opens (rows read clickOpensOriginal); app.css shows the › for Shiori's page when it doesn't.
  document.body.dataset.clickOpens = ['auto', 'original', 'preview'].includes(settings.clickOpens) ? settings.clickOpens : 'auto';
  // This device's own size (Use This Device's Size), else the shared one.
  const size = deviceTextSize() || settings.textSize;
  document.documentElement.style.fontSize = `${Math.round(100 * (TEXT_SCALE[size] || systemTextScale()))}%`;
  // A Mac's text styles are its own sizes (app.css: html.mac).
  document.documentElement.classList.toggle('mac', IS_MAC);
}

// --- Settings that follow the person (machiya docs/contracts/prefs.md) ------------
// Signed in, the account keeps the Shared settings (theme, appearance, text
// size, pills) and Shiori's own options (`shiori.*`), and every app and
// device follows them. One contact: what changed here since the last one
// goes first (with anything a failed send left pending), then the account's
// answer is merged by the contract's rules (S.prefsSync) and what it lacks is
// sent. On load, on return after 30 s or more away, and soon after a change
// here. Failures are silent: this browser's copy and the cookies stay.

const PREFS_PENDING = 'machiyaPrefsPending';
const PREFS_SEEN = 'machiyaPrefsSeen';
const PREFS_LOCAL = 'shioriPrefsLocal';
/** 'checking', 'synced', 'signedOut' or 'unavailable': Settings' state line. */
let prefsState = 'checking';
let prefsAt = 0;
let prefsTimer = 0;
const prefsStateOf = (status) => (status === 200 || status === 304 ? 'synced' : status === 401 ? 'signedOut' : 'unavailable');

/** One contact at a time: a second ask while one runs shares it. */
let prefsRunning = null;
function contactAccount() {
  // Hister's own sign-in has no account store to ask: settings stay in this browser.
  if (!S.accountSync()) return Promise.resolve((prefsState = 'local'));
  prefsRunning ||= contactOnce().finally(() => (prefsRunning = null));
  return prefsRunning;
}
/** The settings this browser keeps: not the Settings sheet's preview, until Save. */
const keptSettings = () => (settingsDraft ? settingsDraft.before : settings);
async function contactOnce() {
  prefsAt = Date.now();
  const now = S.accountValues(keptSettings(), { steps: 'rooms' });
  const pending = readLocal(PREFS_PENDING) || {};
  const last = readLocal(PREFS_LOCAL);
  if (last) {
    for (const key of new Set([...Object.keys(now), ...Object.keys(last)])) if (now[key] !== last[key]) pending[key] = now[key] ?? null;
  }
  const seen = readLocal(PREFS_SEEN);
  let answer;
  if (Object.keys(pending).length) {
    const put = await api.putAccountPrefs(pending);
    if (put.status === 200) {
      answer = put.snapshot;
      writeLocal(PREFS_PENDING, null);
    } else if (put.status === 400) {
      // The store will never take it.
      writeLocal(PREFS_PENDING, null);
      const got = await api.accountPrefs();
      if (got.status !== 200) return (prefsState = prefsStateOf(got.status));
      answer = got.snapshot;
    } else {
      writeLocal(PREFS_PENDING, pending);
      writeLocal(PREFS_LOCAL, now);
      return (prefsState = prefsStateOf(put.status));
    }
  } else {
    const got = await api.accountPrefs(seen ? seen.rev : undefined);
    if (got.status === 304) {
      writeLocal(PREFS_LOCAL, now);
      return (prefsState = 'synced');
    }
    if (got.status !== 200) return (prefsState = prefsStateOf(got.status));
    answer = got.snapshot;
  }
  const { apply, send } = S.prefsSync({ mine: now, seen, answer });
  for (const [key, value] of Object.entries(S.localValues(apply, { steps: 'rooms', mine: keptSettings().textSize, defaults: DEFAULTS }))) {
    if (value !== undefined && JSON.stringify(value) !== JSON.stringify(keptSettings()[key])) changeSetting(key, value, { fromAccount: true });
  }
  if (Object.keys(send).length) {
    const put = await api.putAccountPrefs(send);
    if (put.status === 200) answer = put.snapshot;
    else writeLocal(PREFS_PENDING, send);
  }
  writeLocal(PREFS_SEEN, answer);
  writeLocal(PREFS_LOCAL, S.accountValues(keptSettings(), { steps: 'rooms' }));
  return (prefsState = 'synced');
}
function soonContact() {
  clearTimeout(prefsTimer);
  prefsTimer = setTimeout(() => void contactAccount(), 800);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - prefsAt >= 30_000) void contactAccount();
});

// "Use This Device's Size": this browser's own text size over the shared
// one (the contract: the cookie machiya_textSizeDevice, which the rooms in
// this browser share; never sent). The house's words, read in the app's.
function deviceTextSize() {
  return S.deviceTextSize(document.cookie, 'rooms');
}
function setDeviceTextSize(house) {
  const domain = S.houseDomain(location.hostname);
  const tail = `; path=/; samesite=lax${domain ? `; domain=${domain}` : ''}`;
  document.cookie = house ? `machiya_textSizeDevice=${encodeURIComponent(house)}; max-age=31536000${tail}` : `machiya_textSizeDevice=; max-age=0${tail}`;
  applyLook();
}

/** Where you stand with Kura's own sign-in (the Machiya row): {status} from api.kuraPrefs (-1: not asked yet). */
let kuraAccount = { status: -1 };
async function loadKuraStatus() {
  const { status, helperSignIn } = await api.kuraPrefs();
  kuraAccount = { status, helperSignIn };
}

function recordSearch(q) {
  const query = q.trim();
  if (!settings.searchHistory || !query || query.length > 500) return;
  recents = [query, ...recents.filter((r) => r.toLowerCase() !== query.toLowerCase())].slice(0, 5);
  writeLocal('shioriAppRecents', recents);
}

// --- Rules (collections and labels) ----------------------------------------

let aliases = {};
let labels = [];
let collections = [];

/** Why the last try failed, or null: Labels says so, not that there are none. */
let rulesFailure = null;

async function loadRules() {
  try {
    aliases = await api.rules();
    rulesFailure = null;
  } catch (error) {
    // What was read before stays.
    rulesFailure = error;
  }
  const found = new Set();
  const byAlias = {};
  for (const [alias, expansion] of Object.entries(aliases)) {
    for (const m of String(expansion).matchAll(/label:\(([^)]*)\)|label:([A-Za-z0-9_-]+)/g)) {
      for (const name of (m[1] || m[2] || '').split('|').filter(Boolean)) {
        found.add(name);
        (byAlias[alias] ||= new Set()).add(name);
      }
    }
  }
  labels = [...found].sort();
  // Collections are "@" aliases only (S.isCollectionKeyword), and not one
  // that names every label: it'd group nothing.
  const all = Object.entries(byAlias).filter(([alias]) => S.isCollectionKeyword(alias));
  collections = all
    .filter(([, set]) => all.length === 1 || set.size < found.size)
    .map(([name, set]) => ({ name, labels: [...set].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// --- Notes -----------------------------------------------------------------------

let konbiniCards = [];
/** Kura's vaults (/api/vaults), for the Notes filter and a work note's place. */
let kuraVaults = [];

/**
 * Notes From (S.notesSource): Kura, or Hister's label:vault notes, the
 * default vault's alone. Until the person picks, Kura when one is set up
 * (a Kura home: the build's, or Settings → Notes).
 */
const notesFromHister = () => S.notesSource(settings.notesSource || '', !!settings.niwaURL) === 'hister';
/** One page of notes from either, in api.kura's shape (Hister has no vaults to filter: the default alone). */
function notesList(text, options = {}) {
  return notesFromHister() ? api.histerNotes(text, options) : api.kura(text, options);
}

function note(doc) {
  if (doc.label !== 'vault') return null;
  // From the address; else the path Kura or Hister (metadata.vault_path) gave.
  const path = S.notePath(doc.url, konbiniCards) || doc.path || '';
  // A work vault's note: its own vault's name and Obsidian vault, read in
  // Kura, never a Konbini card.
  const other = S.noteVault(doc.url);
  if (other) {
    const v = kuraVaults.find((x) => x.name === other);
    return {
      path,
      vault: other,
      place: path ? [v ? v.title : other, ...path.replace(/\.md$/, '').split('/')].join(' › ') : '',
      obsidian: S.obsidianURL(v ? v.obsidian || other : other, path),
      niwa: doc.url,
      konbini: null,
    };
  }
  const niwaBase = settings.niwaURL ? settings.niwaURL.replace(/\/?$/, '/') : '';
  const konbiniBase = settings.konbiniURL ? settings.konbiniURL.replace(/\/?$/, '/') : '';
  return {
    path,
    place: path ? [settings.obsidianVault || 'vault', ...path.replace(/\.md$/, '').split('/')].join(' › ') : '',
    obsidian: S.obsidianURL(settings.obsidianVault, path),
    niwa: S.readerURL(doc.url, niwaBase, path),
    konbini: S.konbiniURL(konbiniBase, path, konbiniCards) || (/^https?:\/\/konbini\./.test(doc.url) ? doc.url : null),
  };
}

/**
 * Whether a page is a note (Kura's, by label or by address): for the
 * phone's page view, which may know only the address, and for what must
 * never ask Hister about a note.
 */
function isNoteDoc(doc, n = note(doc)) {
  return !!n || doc.label === 'vault' || S.noteVault(doc.url) !== null || S.isNoteURL(doc.url, settings.niwaURL, settings.konbiniURL);
}

// --- Routing: #/view?params, so Back works in the installed app ----------------

function route() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  return { view: path || 'library', params: new URLSearchParams(qs || '') };
}
function go(view, params = {}, { replace = false } = {}) {
  const qs = new URLSearchParams(params).toString();
  const hash = `#/${view}${qs ? `?${qs}` : ''}`;
  if (replace) history.replaceState(null, '', hash);
  else if (location.hash !== hash) location.hash = hash;
  render();
}
addEventListener('hashchange', render);

// --- Lists -----------------------------------------------------------------------

let selected = null; // the page shown in the preview pane
let listSearch = ''; // the query the list came from, for Remember What You Open
let lastPage = null;

/**
 * The Code pill: your repos in Hister (code-import's), searched as
 * you type (Hister's own index: nothing spent), never in All or any other
 * list. Above it, the kind, Open Only and Private, as metadata terms
 * (S.codeQuery), kept for this visit.
 */
let codeFilters = {};
function codeList(container, q, { sort = '' } = {}) {
  shownList = { title: q || 'Code' };
  const box = h('div', {});
  const draw = () => resultsList(box, { query: S.codeQuery(q, codeFilters), sort, group: '', source: 'pages', empty: q ? `No code matches “${q}”.` : 'Your repos show up here once code-import has indexed them.', opened: false });
  // One quiet menu in Sort · Group · Filter's row (the spacer's place when a search has none): the kind, the forge,
  // Open Only and Private, so the row stays one line in the list's column. Named after what's chosen.
  const name = () => {
    const parts = [
      (S.CODE_KINDS.find(([v]) => v === codeFilters.kind) || [])[1],
      (S.CODE_HOSTS.find(([v]) => v === codeFilters.host) || [])[1],
      codeFilters.open ? 'Open' : '',
      codeFilters.private ? 'Private' : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Code';
  };
  const button = h('button', { type: 'button', class: 'quiet', 'aria-haspopup': 'menu', title: 'Kind, Host, Open Only, Private' });
  const label = () => {
    const on = !!(codeFilters.kind || codeFilters.host || codeFilters.open || codeFilters.private);
    button.classList.toggle('active', on);
    button.replaceChildren(icon('filter'), name());
  };
  const set = (change) => {
    codeFilters = { ...codeFilters, ...change };
    label();
    draw();
  };
  const filters = dropMenu(button, () => [
    { text: 'Everything', checked: !codeFilters.kind, pick: () => set({ kind: undefined }) },
    ...S.CODE_KINDS.map(([value, text]) => ({ text, checked: codeFilters.kind === value, pick: () => set({ kind: value }) })),
    '-',
    { text: 'All Hosts', checked: !codeFilters.host, pick: () => set({ host: undefined }) },
    ...S.CODE_HOSTS.map(([value, text]) => ({ text, checked: codeFilters.host === value, pick: () => set({ host: value }) })),
    '-',
    { text: 'Open Only', checked: !!codeFilters.open, pick: () => set({ open: !codeFilters.open }) },
    { text: 'Private', checked: !!codeFilters.private, pick: () => set({ private: !codeFilters.private }) },
  ]);
  label();
  const row = $('list-top').querySelector('.controls');
  if (row) {
    row.classList.remove('spacer');
    row.removeAttribute('aria-hidden');
    row.querySelector('.spacer-slot')?.remove();
    row.append(filters);
  } else container.before(h('div', { class: 'controls' }, filters));
  container.replaceChildren(box);
  draw();
}

/** The web's time range from the address (`t`): day, week, month, year, or '' for any time. */
const webTime = (params) => (['day', 'week', 'month', 'year'].includes(params.get('t')) ? params.get('t') : '');
const WEB_TIMES = [['', 'Anytime'], ['day', 'Past Day'], ['week', 'Past Week'], ['month', 'Past Month'], ['year', 'Past Year']];

/** The web's row: its time range, a quiet menu as Sort · Group · Filter's are, in the accent while one is set. */
function timeControls(time, pick) {
  const button = h('button', { type: 'button', class: `quiet${time ? ' active' : ''}`, 'aria-haspopup': 'menu' }, icon('clock'), (WEB_TIMES.find(([v]) => v === time) || WEB_TIMES[0])[1]);
  return h('div', { class: 'controls' }, dropMenu(button, () => WEB_TIMES.map(([v, text]) => ({ text, checked: v === time, pick: () => pick(v) }))));
}

/** Sort · Group · Filter's row with nothing in it, unseen: every list's first result starts in one place. */
function controlsSpacer() {
  return h('div', { class: 'controls spacer', 'aria-hidden': 'true' }, h('div', { class: 'menu spacer-slot' }, h('button', { type: 'button', class: 'quiet', tabindex: '-1' }, icon('sort'), '\u00a0')));
}

/** A code row: its kind's glyph, the title, the repo, its state, a lock when private, the date. */
function codeRow(doc, code) {
  const [glyph, kindName] = CODE_GLYPHS[code.kind] || ['‹›', 'Code'];
  const when = ago(doc.updated || doc.added);
  const row = h(
    'li',
    { class: 'row doc-row code-row', role: 'button', tabindex: '0', 'aria-selected': selected && selected.url === doc.url ? 'true' : 'false' },
    h('span', { class: 'icon code-glyph', role: 'img', 'aria-label': kindName }, glyph),
    h(
      'div',
      {},
      titleLink(doc, doc.title || doc.url),
      h('div', { class: 'meta' },
        // Which forge it's on: most are Forgejo, and the rows looked alike.
        code.host ? [h('span', { class: `code-host code-host-${code.host}` }, S.codeHostName(code.host)), ' '] : null,
        code.private ? [h('span', { class: 'code-private', role: 'img', 'aria-label': 'Private', title: 'Private' }, icon('lock')), ' '] : null,
        h('span', { class: 'domain' }, code.repoName || doc.domain || hostOf(doc.url)),
        code.state ? [' · ', h('span', { class: `code-state${code.state === 'open' ? ' open' : ''}` }, code.state)] : null,
        when ? ` · ${when}` : ''),
      doc.text ? snippet(doc.text) : null,
    ),
  );
  row._doc = doc;
  return opensFromRow(row, doc);
}

// A code row's kind, as a glyph and in words.
const CODE_GLYPHS = { repo: ['▣', 'Repository'], readme: ['¶', 'README'], doc: ['¶', 'Document'], issue: ['◉', 'Issue'], pr: ['⇄', 'Pull request'], release: ['◆', 'Release'] };

function docRow(doc) {
  const n = note(doc);
  const code = S.codeInfo(doc);
  if (code) return codeRow(doc, code);
  const favicon = doc.favicon_key ? h('img', { class: 'icon', src: api.faviconURL(doc.favicon_key), alt: '', loading: 'lazy' }) : null;
  const file = S.isLocalFile(doc.url);
  const iconEl = favicon || h('span', { class: 'icon' }, icon(n || file ? 'note' : 'globe'));
  if (favicon) favicon.addEventListener('error', () => favicon.replaceWith(h('span', { class: 'icon' }, icon('globe'))));
  const when = ago(doc.updated || doc.added);
  const row = h(
    'li',
    { class: `row doc-row${file ? ' file-row' : n ? ' note-row' : doc.opened ? ' opened-row' : ''}`, role: 'button', tabindex: '0', 'aria-selected': selected && selected.url === doc.url ? 'true' : 'false' },
    iconEl,
    h(
      'div',
      {},
      titleLink(doc, doc.title || doc.url),
      // A file: where it lives on the server, not Hister's "local".
      h('div', { class: 'meta' }, n && n.place ? n.place : h('span', { class: 'domain' }, file ? S.localFilePath(doc.url) : doc.domain || hostOf(doc.url)), when ? ` · ${when}` : ''),
      doc.text ? snippet(doc.text) : null,
      doc.label === 'vault' ? vaultTag(doc.url) : doc.label ? labelTag(doc.label) : null,
    ),
  );
  // The page it shows, for the keyboard (vi keys) and delete's undo.
  row._doc = doc;
  return opensFromRow(row, doc);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch (_) {
    return url;
  }
}

/**
 * Whether a click on a row opens the original (else Shiori's preview):
 * Settings → Click Opens, whose Automatic previews beside the preview.
 */
const clickOpensOriginal = () => settings.clickOpens === 'original' || (settings.clickOpens !== 'preview' && !wide());

/**
 * A whole row opens its page: the original (`openInApp`) or Shiori's
 * preview, as Click Opens says. The › at its end is Shiori's page, shown
 * while a click opens the original (app.css), and the title is a link to
 * the original. The chips inside (label, vault) keep their own clicks.
 */
function opensFromRow(row, doc) {
  const open = () => (clickOpensOriginal() ? openInApp(doc) : openDoc(doc, row));
  row.addEventListener('click', open);
  row.addEventListener('keydown', (e) => {
    if (e.target !== row) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });
  row.classList.add('previewable');
  row.append(h('button', {
    type: 'button', class: 'row-preview', 'aria-label': 'Preview', title: 'Preview',
    onclick: (e) => (e.stopPropagation(), openDoc(doc, row)),
    onkeydown: (e) => e.stopPropagation(),
  }, icon('chevron')));
  return row;
}

/** Where a result's original is: a note's Obsidian (or Kura), a file's copy, the page. */
function originalHref(doc) {
  const n = note(doc);
  if (n) return n.obsidian || n.niwa || doc.url;
  return S.isLocalFile(doc.url) ? S.localFileURL(location.origin, doc.url) : doc.url;
}

/** A row's title: a link that always opens the original, whatever a click on the row does. */
function titleLink(doc, text) {
  return h('a', {
    class: 'title', href: S.linkHref(originalHref(doc), location.href) || undefined, target: '_blank', rel: 'noopener noreferrer',
    onclick: (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return e.stopPropagation();
      e.preventDefault();
      e.stopPropagation();
      openInApp(doc);
    },
    onkeydown: (e) => e.stopPropagation(),
  }, text);
}

// A web or Small Web row opens its link from anywhere on it, not only from
// the title and snippet the link covers; its other links (the Small Web's
// other way to open) keep their own.
document.addEventListener('click', (e) => {
  const row = e.target.closest && e.target.closest('li.web-row');
  if (!row || e.target.closest('a[href], button') || e.button !== 0) return;
  row.querySelector('a[href]')?.click();
});

// Save Web Results You Open: a web or news result opened from a search goes
// to the gateway to be saved (never one Hister holds). Off by default.
document.addEventListener('click', (e) => {
  const link = e.target.closest && e.target.closest('li.web-row:not(.smallweb-row, .video-row) > a[href]');
  if (!link || !settings.saveOpenedWeb || !webSaveOffered) return;
  const row = link.closest('li');
  const title = link.querySelector('.title')?.textContent || '';
  void api.saveOpenedWeb(row.dataset.url || link.href, title, listSearch).then((problem) => problem && toast(problem));
});
document.addEventListener('auxclick', (e) => {
  if (e.button !== 1) return;
  const link = e.target.closest && e.target.closest('li.web-row:not(.smallweb-row, .video-row) > a[href]');
  if (!link || !settings.saveOpenedWeb || !webSaveOffered) return;
  void api.saveOpenedWeb(link.closest('li').dataset.url || link.href, link.querySelector('.title')?.textContent || '', listSearch)
    .then((problem) => problem && toast(problem));
});

/**
 * A result in its own app: a note in Obsidian (Kura without a vault name),
 * a file from Hister's copy, anything else in a new tab.
 */
function openInApp(doc) {
  if (settings.rememberOpened && listSearch) api.recordOpened(doc.url, doc.title || '', listSearch);
  const n = note(doc);
  if (n && n.obsidian) location.href = n.obsidian;
  else openTab(n && n.niwa ? n.niwa : S.isLocalFile(doc.url) ? S.localFileURL(location.origin, doc.url) : doc.url);
}

// A page previewed beside the list counts as opened once it has stayed
// there a while (Remember What You Open), as in the apps; a page opened on
// its own counts at once.
const OPEN_DWELL_MS = 2000;
let dwellTimer = 0;

function openDoc(doc, row) {
  clearTimeout(dwellTimer);
  const search = listSearch;
  if (wide()) {
    if (settings.rememberOpened && search) {
      dwellTimer = setTimeout(() => {
        if (selected === doc && listSearch === search) api.recordOpened(doc.url, doc.title || '', search);
      }, OPEN_DWELL_MS);
    }
    selected = doc;
    document.querySelectorAll('.row[aria-selected="true"]').forEach((r) => r.setAttribute('aria-selected', 'false'));
    if (row) row.setAttribute('aria-selected', 'true');
    showPreview(doc);
  } else {
    if (settings.rememberOpened && search) api.recordOpened(doc.url, doc.title || '', search);
    lastPage = doc;
    go('page', { url: doc.url });
  }
}

/**
 * A list drawn without the page in the preview beside it (another list, a
 * search that doesn't find it): the preview empties, as the Mac app's
 * selection does, rather than keep a page the list no longer shows.
 */
function dropStaleSelection(container) {
  if (!wide() || !selected || !container.isConnected) return;
  if ([...container.querySelectorAll('.row')].some((r) => r._doc && r._doc.url === selected.url)) return;
  selected = null;
  $('preview').replaceChildren(status('No Page Selected', 'Select a page to preview it.'));
}

function status(title, text, retry, link = null) {
  return h(
    'div',
    { class: 'status' },
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    link ? h('p', {}, h('a', { href: link.href }, link.text)) : null,
    retry ? h('button', { type: 'button', onclick: retry }, 'Try Again') : null,
  );
}

/**
 * A room that wants the sign-in (401): on Hister's sign-in, the helper's
 * sign-in for this host, whose room cookie /kura/ and /konbini/ pass on;
 * with the identity file, the room's own sign-in page, whose
 * machiya_session cookie then rides along on this host's same-origin /kura/
 * and /konbini/ (S.roomSignInURL, docs/signing-in.md). `error`: the 401.
 */
function signInStatus(retry, error) {
  const href = S.roomSignInURL(!!(error && error.helperSignIn), settings.niwaURL, ROOMS_STAMP, location.origin, location.href);
  return status('Sign In to See Your Notes', 'Kura asks who you are. Sign in there, then come back.', retry, href ? { href, text: 'Sign In to Kura' } : null);
}

/**
 * Rows appended one by one, with runs of one site folded (Fold Repeated
 * Sites, as the apps' SiteRuns): a run's first row, then from the third a
 * "N more from site" row that opens the rest in place; a run of two shows
 * both. Notes never fold. Streaming, since results come a page at a time.
 */
function folder(list) {
  let site = null;
  let pending = null; // a run's second row, held until the third decides
  let fold = null; // {button, rows, open}
  const key = (d) => (settings.foldRepeats === false || d.label === 'vault' || S.isLocalFile(d.url) || S.isCodeDoc(d) ? null : S.siteOf(d) || null);
  const label = () => (fold.open ? `Hide ${fold.rows.length} more from ${site}` : `${fold.rows.length} more from ${site}`);
  const close = () => {
    if (pending) list.append(docRow(pending));
    pending = null;
    fold = null;
  };
  return {
    add(doc) {
      const k = key(doc);
      if (k && k === site) {
        if (fold) {
          const row = docRow(doc);
          row.hidden = !fold.open;
          fold.rows.push(row);
          list.append(row);
          fold.button.lastChild.textContent = label();
        } else if (pending) {
          const rows = [docRow(pending), docRow(doc)];
          pending = null;
          const button = h('button', { type: 'button', class: 'fold-more', 'aria-expanded': 'false' }, icon('chevron'), h('span'));
          fold = { button, rows, open: false };
          const mine = fold;
          const run = site;
          button.addEventListener('click', () => {
            mine.open = !mine.open;
            button.setAttribute('aria-expanded', String(mine.open));
            button.lastChild.textContent = mine.open ? `Hide ${mine.rows.length} more from ${run}` : `${mine.rows.length} more from ${run}`;
            for (const r of mine.rows) r.hidden = !mine.open;
          });
          button.lastChild.textContent = label();
          for (const r of rows) r.hidden = true;
          list.append(h('li', { class: 'fold-row' }, button), ...rows);
        } else {
          pending = doc;
        }
        return;
      }
      close();
      list.append(docRow(doc));
      site = k;
    },
    flush: close,
  };
}

/** A group's title for a page: its day, month, site or label. */
function groupKey(doc, grouping) {
  const seconds = doc.updated || doc.added || 0;
  const date = new Date(seconds * 1000);
  if (grouping === 'day') {
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  if (grouping === 'month') return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  if (grouping === 'site') return S.siteOf(doc) || 'Other';
  if (grouping === 'label') return doc.label || 'No Label';
  return '';
}

/** Related by Meaning's pages for `q`: none when it's off, fails, or the server has no semantic search. */
function askMeaning(q) {
  if (settings.relatedByMeaning === false) return Promise.resolve([]);
  // Opened on a search, the app draws it again once its rules and vaults
  // are in: the same words within 5 s share one answer.
  if (meaningAsked.q !== q || Date.now() - meaningAsked.at > 5000) meaningAsked = { q, at: Date.now(), found: api.meaningMatches(q).catch(() => []) };
  return meaningAsked.found;
}
let meaningAsked = {};

/**
 * Related by Meaning: pages of yours about the search without its words,
 * under what `container` lists now, once they come (`asked`, a request of
 * their own: a slow embedder never holds the results up). `shown()` is the
 * addresses already listed.
 */
async function relatedByMeaning(container, asked, shown) {
  // Gone with what it goes under: another search, or this one drawn again.
  const under = container.lastElementChild;
  const found = await asked;
  if (!found.length || !under || !under.isConnected || under.parentElement !== container) return;
  const docs = S.meaningShown(found.filter((d) => !S.mayBeNote(d.url, [settings.niwaURL, settings.konbiniURL])), shown());
  if (!docs.length) return;
  container.append(h('section', { class: 'list-section related-meaning' },
    h('div', { class: 'section-head' }, 'Related by Meaning'),
    h('ul', { class: 'rows' }, docs.map((d) => docRow(d)))));
}

/**
 * A Hister query as a list, page after page as you scroll: in groups when
 * `group` is set (by day and month in date order; by site and label, what's
 * loaded), with repeats folded. `respell`: a search that found nothing
 * tries the web's spelling (S.correctedQuery), as the search page does.
 */
function resultsList(container, options) {
  // `source`: 'pages' from Hister
  // (which never sends notes, S.histerText), 'notes' from Kura, or 'all',
  // both newest first (the Library's All; `merge` says it may, since Kura
  // has no other order and no filter words), as the apps' ResultsModel.
  const { query, sort = '', source = 'pages', merge = false, empty = 'Nothing here.', opened = true, group = '', heading = '', respell = null, related = '' } = options;
  const merging = source === 'all' && merge;
  const merger = S.newestFirstMerge();
  let mergedTotal = 0;
  let notesWantSignIn = false;
  /** One page of this list, in api.search's shape. */
  async function fetchPage(first) {
    // A Notes list searches the vaults its filter names (All, or one).
    if (source === 'notes') return notesList(query, { sort, pageKey: first ? '' : next, vault: settings.notesVault || 'all' });
    if (!merging) return api.search(query, { sort, pageKey: first ? '' : next });
    // Kura asking who you are (401) leaves the notes out, and says so.
    const notesPage = (key) => notesList('*', { sort: 'date', pageKey: key }).catch((error) => {
      if (error.status === 401) notesWantSignIn = error;
      return null;
    });
    const addNotes = (n) => (n ? merger.addNotes(n.documents, n.next) : merger.endNotes());
    if (first) {
      const [pages, notes] = await Promise.all([api.search(query, { sort }), notesPage('')]);
      merger.addPages(pages.documents, pages.next);
      addNotes(notes);
      mergedTotal = pages.total + ((notes && notes.total) || 0);
    }
    let placed = merger.take();
    for (let tries = 0; !first && !placed.length && !merger.finished() && tries < 6; tries++) {
      if (merger.needsPages()) {
        const pages = await api.search(query, { sort, pageKey: merger.pagesKey });
        merger.addPages(pages.documents, pages.next);
      }
      if (merger.needsNotes()) addNotes(await notesPage(merger.notesKey));
      placed = merger.take();
    }
    return { total: mergedTotal, documents: placed, next: merger.finished() ? '' : 'merge', opened: [], suggestion: '' };
  }
  const list = h('ul', { class: 'rows' });
  const sentinel = h('div', {});
  const seen = new Set();
  // The items listed (S.itemKey): Hister holds a video once for each address it was seen at.
  const items = new Set();
  // The newest result on screen (unix seconds), for S.newItemsCount.
  let newestShown = 0;
  let firstTotal = 0;
  const groups = new Map(); // title → folder
  // What's listed under You Opened, for Related by Meaning.
  let openedURLs = [];
  const plain = folder(list);
  let next = '';
  let loading = false;
  let done = false;
  container.replaceChildren(h('div', { class: 'spinner' }));

  const into = (doc) => {
    if (!group) return plain;
    const title = groupKey(doc, group);
    if (!groups.has(title)) {
      const ul = h('ul', { class: 'rows' });
      // One item per group, heading and rows: the heading sticks while its
      // rows scroll by, and the next group's pushes it off.
      list.append(h('li', { class: 'group-body' }, h('div', { class: 'section-head' }, title), ul));
      groups.set(title, folder(ul));
    }
    return groups.get(title);
  };

  async function page(first) {
    if (loading || done) return;
    loading = true;
    try {
      const reply = await fetchPage(first);
      if (first && respell && !reply.total && !reply.documents.length && !reply.opened.length) {
        // The autocompleter's respellings, never a web search (each one counts).
        const suggestions = await api.autocomplete(S.webQuery(respell.text) || respell.text).catch(() => []);
        // Did you mean's first (S.respellings); the list shown is for that one.
        const close = S.respellings(respell.text, suggestions)[0];
        if (close) {
          loading = false;
          return resultsList(container, { ...options, query: respell.wrap(close), respell: null, related: related && close, heading: `${respell.title} · for “${close}”` });
        }
      }
      if (first) {
        firstTotal = reply.total || 0;
        openedURLs = reply.opened.map((o) => o.url);
        container.replaceChildren();
        if (notesWantSignIn) container.append(signInStatus(() => resultsList(container, options), notesWantSignIn));
        if (heading) container.append(h('div', { class: 'section-head' }, heading));
        if (opened && settings.showOpened !== false && reply.opened.length) {
          container.append(h('div', { class: 'section-head' }, 'You Opened'));
          const openedList = h('ul', { class: 'rows' });
          for (const o of reply.opened) openedList.append(docRow({ url: o.url, title: o.title, updated: o.updated, domain: o.domain, opened: true }));
          container.append(openedList);
        } else if (reply.opened.length) {
          // Hister sends the pages you opened apart from the rest: unmarked
          // and first, or they'd be missing from their own search.
          reply.documents = S.openedFirst(reply.opened, reply.documents, (u) => !S.isNoteURL(u, settings.niwaURL, settings.konbiniURL) && !S.isLocalFile(u))
            .map((d) => ({ ...d, opened: false }));
        }
        container.append(list, sentinel);
      }
      let added = 0;
      for (const doc of reply.documents) {
        if (seen.has(doc.url)) continue;
        seen.add(doc.url);
        if (!S.uniqueItems([doc], items).length) continue;
        newestShown = Math.max(newestShown, Number(doc.updated) || 0);
        into(doc).add(doc);
        added++;
      }
      next = reply.next;
      done = !next;
      if (done) {
        plain.flush();
        for (const f of groups.values()) f.flush();
      }
      if (first) dropStaleSelection(container);
      if (first && !seen.size && !reply.opened.length) container.replaceChildren(...[notesWantSignIn ? signInStatus(() => resultsList(container, options), notesWantSignIn) : null, status('Nothing Found', empty)].filter(Boolean));
      loading = false;
      // Under the last of them, once they're all here (`done` is set once).
      if (done && related) relatedByMeaning(container, askMeaning(related), () => [...seen, ...openedURLs]);
      // A short page (all seen, or a merge waiting on the other list): keep going.
      if (!done && (added === 0 || list.querySelectorAll('.row').length < 15)) page(false);
    } catch (error) {
      loading = false;
      const retry = () => resultsList(container, options);
      if (first) container.replaceChildren(error.status === 401 && source !== 'pages' ? signInStatus(retry, error) : status(error.unreachable ? "Can't Reach Nogon" : 'Something Went Wrong', error.message, retry));
    }
  }
  new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && page(false), { root: $('list'), rootMargin: '600px' }).observe(sentinel);
  page(true);
  watchForNew();

  /**
   * Every minute while this list is on screen and the app in front, asks
   * Hister (and Kura) whether anything arrived, as the apps do: a
   * newest-first list counts the first page's results it hasn't shown,
   * any other order how much the total grew. The list stays as it is (a
   * place in it isn't lost); a banner says "N New Items", and a click
   * reloads it and goes to the top. Never the web. While nothing
   * changes it asks less often, up to every ten minutes, and again every
   * minute once something does.
   */
  function watchForNew() {
    const token = String(Math.random());
    container.dataset.watch = token;
    const banner = h('button', { type: 'button', class: 'new-items', hidden: true });
    const wrap = h('div', { class: 'new-items-wrap' }, banner);
    banner.addEventListener('click', () => {
      $('list').scrollTo({ top: 0, behavior: 'smooth' });
      resultsList(container, options);
    });
    async function count() {
      if (merging) {
        const [pages, notes] = await Promise.all([api.search(query, { sort }).catch(() => null), notesList('*', { sort: 'date' }).catch(() => null)]);
        if (!pages) return null;
        return S.newItemsCount([...pages.documents, ...((notes && notes.documents) || [])], seen, newestShown);
      }
      if (sort === 'date' && !group) {
        const reply = source === 'notes' ? await notesList(query, { sort, vault: settings.notesVault || 'all' }) : await api.search(query, { sort });
        return S.newItemsCount(reply.documents, seen, newestShown);
      }
      const reply = source === 'notes' ? await notesList(query, { sort, limit: 1, vault: settings.notesVault || 'all' }) : await api.search(query, { sort, limit: 1 });
      return Math.max(0, (reply.total || 0) - firstTotal);
    }
    let wait = NEW_ITEMS_POLL_MS;
    let last = 0;
    const tick = async () => {
      // A redrawn or departed list stops its own watch.
      if (!container.isConnected || container.dataset.watch !== token) return;
      if (document.visibilityState === 'visible' && !loading && list.isConnected) {
        const n = await count().catch(() => null);
        if (container.dataset.watch !== token) return;
        if (n !== null) {
          banner.textContent = `↻ ${n === 1 ? '1 New Item' : `${n.toLocaleString()} New Items`}`;
          banner.hidden = n < 1;
          if (n > 0 && !wrap.isConnected) container.prepend(wrap);
          wait = S.newItemsWait(wait, n !== last, { first: NEW_ITEMS_POLL_MS, most: NEW_ITEMS_POLL_MAX_MS });
          last = n;
        }
      }
      setTimeout(tick, wait);
    };
    setTimeout(tick, wait);
  }
}

/** How often an open list asks whether anything arrived (Hister and Kura only), at first and at most. */
const NEW_ITEMS_POLL_MS = 60_000;
const NEW_ITEMS_POLL_MAX_MS = 10 * 60_000;

// --- Sort · Group · Filter, as the apps' row under the tabs ----------------------

const SORTS = [['best', 'Best Match', ''], ['newest', 'Newest', 'date'], ['oldest', 'Oldest', '-date'], ['visits', 'Most Visited', 'visits'], ['site', 'Site', 'domain']];
const GROUPS = [['', 'No Groups'], ['day', 'Day'], ['month', 'Month'], ['site', 'Site'], ['label', 'Label']];
const DATES = [['updated:<24h', 'Past 24 Hours'], ['updated:<7d', 'Past Week'], ['updated:<30d', 'Past Month'], ['updated:<365d', 'Past Year'], ['updated:>365d', 'Older']];

/** A small menu: a quiet button and its list, closed by a click elsewhere. */
function dropMenu(button, items) {
  const wrap = h('div', { class: 'menu' });
  const listEl = h('div', { class: 'menu-list', hidden: true, role: 'menu' });
  // `{ find: 'Prompt' }` among the items is a field that narrows the
  // items marked `findable` (a long list: Filter's labels) as you type.
  const fillItems = () => {
    const els = (typeof items === 'function' ? items() : items).map((it) =>
      it === '-'
        ? h('hr')
        : it.find
          ? h('input', { type: 'search', class: 'menu-find', placeholder: it.find, 'aria-label': it.find, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' })
          : Object.assign(
              h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': it.checked ? 'true' : 'false', class: it.danger ? 'danger' : undefined, onclick: () => ((listEl.hidden = true), it.pick()) }, h('span', { class: 'check' }, it.checked ? '✓' : ''), it.text),
              { _find: it.findable ? String(it.text).toLowerCase() : null },
            ),
    );
    fill(listEl, ...els);
    const field = els.find((el) => el.classList && el.classList.contains('menu-find'));
    if (field) {
      field.addEventListener('input', () => {
        const text = field.value.trim().toLowerCase();
        for (const el of els) if (el._find != null) el.hidden = !!text && !el._find.includes(text);
      });
      field.addEventListener('keydown', (e) => e.stopPropagation());
    }
  };
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = listEl.hidden;
    document.querySelectorAll('.menu-list').forEach((m) => (m.hidden = true));
    if (opening) fillItems();
    listEl.hidden = !opening;
    if (opening) keepOnScreen(listEl);
  });
  wrap.append(button, listEl);
  return wrap;
}

/**
 * A menu under Sort · Group · Filter: from its button's left edge, or
 * further left where it would run off the window (Filter's did on a phone).
 * Measured from the right edge first: a menu past the window, even for a
 * moment, leaves a phone's page scrolling sideways.
 */
function keepOnScreen(menu) {
  if (!menu.closest('.controls')) return;
  Object.assign(menu.style, { left: 'auto', right: '0' });
  const start = menu.parentElement.getBoundingClientRect().left;
  const room = document.documentElement.clientWidth - 8 - menu.offsetWidth;
  Object.assign(menu.style, { left: `${Math.max(8, Math.min(start, room)) - start}px`, right: 'auto' });
}
document.addEventListener('click', (e) => {
  document.querySelectorAll('.menu-list').forEach((m) => !m.parentElement.contains(e.target) && (m.hidden = true));
});
// A click in the preview (a sandboxed iframe) never reaches this document,
// so an open menu stayed open: the window losing
// focus to the frame closes it, and so does Escape.
// A narrower window (a phone turned) moves an open one back inside; closing
// it would also close it for the on-screen keyboard.
window.addEventListener('resize', () => document.querySelectorAll('.menu-list:not([hidden])').forEach(keepOnScreen));
const closeMenus = () => document.querySelectorAll('.menu-list').forEach((m) => (m.hidden = true));
window.addEventListener('blur', closeMenus);
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenus());

// Menus close on the way out (as the rooms' ui/machiya.js): an installed
// app on iOS keeps the page in the back/forward cache and brought it back
// as it was left, the Rooms menu still open. A link or form inside a menu
// or sheet closes it before the page goes (so even the snapshot shown
// during the back swipe is closed), and pageshow, popstate and pagehide
// close whatever is still open. A link that leaves this page in place (a
// new tab, a modifier key, a download, one a handler took) leaves it open.
const SHEETS = 'details[open], dialog[open], .menu-list:not([hidden]), .rooms-menu:not([hidden])';
function shutSheet(m) {
  if (m.tagName === 'DETAILS') m.open = false;
  else if (m.tagName === 'DIALOG') m.close();
  else {
    m.hidden = true;
    const opener = m.parentElement && m.parentElement.querySelector('[aria-expanded="true"]');
    if (opener) opener.setAttribute('aria-expanded', 'false');
  }
}
/** every: the dialog too (pageshow from the cache, popstate, pagehide); else menus only. */
function closeSheets(every) {
  for (const m of document.querySelectorAll(SHEETS)) if (every || m.tagName !== 'DIALOG') shutSheet(m);
}
document.addEventListener('click', (ev) => {
  const a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
  if (!a || ev.defaultPrevented || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  if ((a.target && a.target !== '_self') || a.hasAttribute('download')) return;
  const m = a.closest(SHEETS);
  if (m) shutSheet(m);
});
document.addEventListener('submit', (ev) => {
  const m = ev.target.closest && ev.target.closest(SHEETS);
  if (m && (m.tagName !== 'DIALOG' || !ev.defaultPrevented)) shutSheet(m);
});
window.addEventListener('pageshow', (ev) => closeSheets(ev.persisted));
window.addEventListener('popstate', () => closeSheets(true));
window.addEventListener('pagehide', () => closeSheets(true));

// Pull to refresh, only in the installed app (display-mode standalone, or
// iOS's navigator.standalone): a browser tab has its own. The rooms'
// gesture (S.pullStep): at the top of the list, one finger, mostly
// downward; past the threshold, let go and the app reloads. Never with a
// menu or sheet open, with text selected, from a field, the tab bar or a
// toast, inside a pane that scrolls on its own (the list itself is this
// app's page: it counts as the top when it's scrolled to its top), when
// another handler took the move, or under [data-no-pull].
(() => {
  const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if (!standalone) return;
  const html = document.documentElement;
  html.classList.add('pull-refresh');
  const still = () => {
    try {
      return matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  };
  let s = S.PULL_IDLE;
  let mark = null;
  let top = 0;
  let moved = [];
  let frame = 0;
  let settling = 0;
  const page = () => $('list');
  // The list is this app's page: the pull starts only at its top.
  const scrolled = () => (window.scrollY || 0) > 0 || (page() ? page().scrollTop > 0 : false);
  const selecting = () => {
    try {
      return String(getSelection()) !== '';
    } catch (_) {
      return false;
    }
  };
  const busy = () => document.querySelector(SHEETS) !== null || selecting();
  const pane = (el) => {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (n === page()) return false;
      if (n.scrollHeight > n.clientHeight && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true;
    }
    return false;
  };
  const skip = (el) => !el || !el.closest || !!el.closest('input, textarea, select, [contenteditable], #tabs, .status, .update-toast, [data-no-pull]') || pane(el);
  // What moves: the list's own rows, not its frosted bars (laid over it, outside it).
  const movers = () => (page() ? [...page().children] : []);
  const draw = () => {
    frame = 0;
    const loading = s.phase === 'reload';
    const d = loading ? S.PULL.hold : s.d;
    if (d > 0 && !moved.length) {
      moved = movers();
      for (const el of moved) el.classList.add('pull-move');
    }
    if (!mark && d === 0) return;
    if (!mark) {
      mark = h('div', { class: 'pull', 'aria-hidden': 'true' }, icon('refresh'));
      document.body.append(mark);
    }
    const settle = loading || s.phase !== 'pulling';
    html.classList.toggle('pull-settle', settle && !still());
    html.style.setProperty('--pull-y', Math.round(d) + 'px');
    const k = loading ? 1 : Math.min(1, d / S.PULL.threshold);
    mark.style.top = top + 'px';
    mark.style.setProperty('--grow', (0.5 + 0.5 * k).toFixed(2));
    mark.style.setProperty('--turn', Math.round(k * 270) + 'deg');
    mark.style.opacity = String(loading ? 1 : Math.round(Math.min(1, d / (S.PULL.threshold * 0.6)) * 100) / 100);
    mark.classList.toggle('ready', loading || d >= S.PULL.threshold);
    mark.classList.toggle('loading', loading);
    clearTimeout(settling);
    if (settle && !loading && d === 0) settling = setTimeout(rest, still() ? 0 : S.PULL.settle + 20);
  };
  // Back at the top: nothing left transformed.
  const rest = () => {
    settling = 0;
    for (const el of moved) el.classList.remove('pull-move');
    moved = [];
    html.classList.remove('pull-settle');
  };
  const schedule = () => {
    if (!frame) frame = (window.requestAnimationFrame ? requestAnimationFrame(draw) : setTimeout(draw, 16)) || 1;
  };
  const step = (e) => {
    const was = s;
    s = S.pullStep(s, e);
    if (s.phase === 'reload' && was.phase !== 'reload') {
      draw();
      setTimeout(() => location.reload(), still() ? 50 : S.PULL.settle);
      return;
    }
    if (s.d !== was.d) {
      if (s.phase === 'pulling') schedule();
      else draw();
    }
  };
  window.addEventListener('touchstart', (ev) => {
    const t = ev.touches[0];
    const ok = ev.touches.length === 1 && !scrolled() && !busy() && !skip(ev.target);
    if (ok) {
      // The gap opens under the list's bars (its top padding).
      const list = page();
      top = list ? Math.max(0, list.getBoundingClientRect().top + (parseFloat(getComputedStyle(list).paddingTop) || 0)) : 0;
    }
    step({ type: 'start', ok, x: t.clientX, y: t.clientY });
  }, { passive: true });
  window.addEventListener('touchmove', (ev) => {
    if (s.phase !== 'armed' && s.phase !== 'pulling') return;
    const t = ev.touches[0];
    step({ type: 'move', ok: ev.touches.length === 1 && !ev.defaultPrevented && !scrolled() && !busy(), x: t.clientX, y: t.clientY });
  }, { passive: true });
  window.addEventListener('touchend', () => step({ type: 'end' }), { passive: true });
  window.addEventListener('touchcancel', () => step({ type: 'cancel' }), { passive: true });
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) {
      s = S.PULL_IDLE;
      draw();
    }
  });
})();

/** The list's choices from its hash params: sort, group, filter word. */
function listChoices(params, { search = false } = {}) {
  let sort = params.get('o') || (search ? 'best' : 'newest');
  const group = params.get('g') || '';
  // Day and month groups follow the date order.
  if ((group === 'day' || group === 'month') && sort !== 'newest' && sort !== 'oldest') sort = 'newest';
  // Filters: a date range (`w`) and a label or collection (`l`), searched as
  // query words together.
  const date = params.get('w') || '';
  const label = /^(?:-?label:[A-Za-z0-9_-]+|@[A-Za-z0-9_-]+)$/.test(params.get('l') || '') ? params.get('l') : '';
  return { sort, group, date, label, word: [date, label].filter(Boolean).join(' '), hister: (SORTS.find((x) => x[0] === sort) || SORTS[1])[2] };
}

function controls(view, params, { search = false, notes = false } = {}) {
  const c = listChoices(params, { search });
  const set = (change) => {
    const next = Object.fromEntries(params);
    for (const [k, v] of Object.entries(change)) if (v) next[k] = v; else delete next[k];
    go(view, next, { replace: true });
  };
  const quiet = (iconName, text, active) => h('button', { type: 'button', class: `quiet${active ? ' active' : ''}`, 'aria-haspopup': 'menu' }, icon(iconName), text);
  const sorts = SORTS.filter(([k]) => search || k !== 'best');
  const sortName = (sorts.find(([k]) => k === c.sort) || sorts[0])[1];
  const groupName = c.group ? (GROUPS.find(([k]) => k === c.group) || GROUPS[0])[1] : 'Group';
  const dateName = (DATES.find(([w]) => w === c.date) || [])[1];
  const labelName = c.label ? (c.label.startsWith('@') ? S.collectionTitle(c.label) : c.label.replace(/^-?label:/, (m) => (m.startsWith('-') ? 'Not ' : ''))) : '';
  return h(
    'div',
    { class: 'controls' },
    dropMenu(quiet('sort', sortName, false), () => sorts.map(([k, t]) => ({ text: t, checked: k === c.sort, pick: () => set({ o: k }) }))),
    dropMenu(quiet('group', groupName, !!c.group), () =>
      GROUPS.map(([k, t]) => ({ text: t, checked: k === c.group, pick: () => set({ g: k, o: (k === 'day' || k === 'month') && c.sort !== 'oldest' ? 'newest' : params.get('o') }) })),
    ),
    settings.searchFilters === false
      ? null
      : dropMenu(quiet('filter', [dateName, labelName].filter(Boolean).join(' · ') || 'Filter', !!c.word), () => [
          { text: 'Any Time', checked: !c.date, pick: () => set({ w: '' }) },
          ...DATES.map(([w, t]) => ({ text: t, checked: w === c.date, pick: () => set({ w }) })),
          // Your collections and labels (from the server's rules; Hister
          // counts no labels). Not for notes: Kura reads no Hister filters.
          ...(notes || !labels.length
            ? []
            : [
                '-',
                { find: 'Find a Label' },
                { text: 'Any Label', checked: !c.label, pick: () => set({ l: '' }) },
                ...collections.map((col) => ({ text: S.collectionTitle(col.name), findable: true, checked: c.label === col.name, pick: () => set({ l: col.name }) })),
                ...(collections.length ? ['-'] : []),
                ...labels.map((name) => ({ text: name, findable: true, checked: c.label === `label:${name}`, pick: () => set({ l: `label:${name}` }) })),
              ]),
        ]),
    // A Notes list: which of Kura's vaults (All, or one; work vaults are
    // searchable in Notes wherever Shiori runs). From Hister: the default alone.
    notes && kuraVaults.length > 1 && !notesFromHister()
      ? dropMenu(quiet('stack', (kuraVaults.find((v) => v.name === settings.notesVault) || { title: 'All Vaults' }).title, (settings.notesVault || 'all') !== 'all'), () => [
          { text: 'All Vaults', checked: (settings.notesVault || 'all') === 'all', pick: () => (changeSetting('notesVault', 'all'), render()) },
          ...kuraVaults.map((v) => ({ text: v.title, checked: settings.notesVault === v.name, pick: () => (changeSetting('notesVault', v.name), render()) })),
        ])
      : null,
  );
}

/** The Machiya rooms, as the build stamped them (scripts/rooms-stamp.py); Shiori is here. */
const ROOMS_STAMP = '__SHIORI_ROOMS__';
const ROOMS = S.rooms(ROOMS_STAMP, location.origin).filter((r) => r.key === 'shiori' || !HOUSE.hidden.includes(r.key));

// Signing in (docs/signing-in.md): this host's nginx asks the sign-in
// helper about every Hister call. A 401 or 403 from Hister's routes (not
// the rooms', which say so themselves) goes to the helper's sign-in and
// back here, at most once in 30 s; a 500 there says sign-in is unavailable.
// Inert while Hister has no users: nothing answers 401 or 403.
// The media services' own refusals (a token they no longer take) say so in the list, never a trip to the sign-in.
const ROOM_PATHS = /^(kura|konbini|searx|smallweb|jellyfin|plex|koito|movary)\//;
let unavailableSaid = false;
api.setRefusedHandler((status, path) => {
  if (ROOM_PATHS.test(path)) return;
  const asked = S.signInAsked(status);
  if (asked === 'signin') {
    const url = S.histerSignInURL(ROOMS_STAMP, location.origin, location.href);
    if (!url) return;
    // From now on Settings offers the helper's sessions page (sign-out).
    writeLocal('shioriSignInSeen', true);
    let storage = null;
    try {
      storage = sessionStorage;
    } catch (_) {}
    if (S.signInDue(storage || { getItem: () => null, setItem() {} })) location.assign(url);
  } else if (asked === 'unavailable' && !unavailableSaid && readLocal('shioriSignInSeen')) {
    unavailableSaid = true;
    toast("Sign-in is unavailable right now: Nogon or its sign-in helper isn't answering.");
  }
});
/** The Rooms menu's last row, as the rooms end theirs: Shiori's Settings. */
const ROOMS_SETTINGS = { href: '#/settings', open: () => openSettings() };

/** Kura on this host (web/README.md), for the notes lists' feeds. */
const KURA_BASE = location.origin + '/kura/';

/** The list last on screen, for Settings → Feeds & Export (as the apps). */
let shownList = null;
const withWord = (query, word) => (word ? `${query} ${word}` : query);

/**
 * All's totals for one search, kept so its Pages, Notes and Code scopes,
 * which don't run All's searches, show them on their pills too.
 */
let segmentTotals = { query: null, counts: {} };

/** A total on a pill (All's search finds Pages' and Notes'): "Pages 31". `query`: keep it for that search. */
function setSegmentCount(value, n, query) {
  if (!n) return;
  if (query !== undefined) {
    if (segmentTotals.query !== query) segmentTotals = { query, counts: {} };
    segmentTotals.counts[value] = n;
  }
  const pill = document.querySelector(`#list-top .segments button[data-value="${value}"]`);
  if (!pill) return;
  pill.querySelector('.pill-count')?.remove();
  pill.append(h('span', { class: 'pill-count' }, n.toLocaleString()));
}

function segments(choices, current, onpick) {
  return fadeEdges(
    h(
      'div',
      { class: 'segments', role: 'group' },
      choices.map(([value, title, tint]) =>
        h('button', { type: 'button', 'aria-pressed': String(value === current), 'data-tint': tint || 'blue', 'data-value': value, onclick: () => onpick(value) }, title),
      ),
    ),
  );
}

/**
 * A sideways-scrolling row fades out at an end with more to scroll to
 * (`data-fade`, drawn by app.css), as the search page's tabs: a pill cut off
 * at the edge looked like a mistake. Once laid
 * out, the chosen pill is brought into view if it's past the edge.
 */
function fadeEdges(row) {
  let placed = false;
  const update = () => {
    if (!placed && row.isConnected && row.clientWidth) {
      placed = true;
      const chosen = row.querySelector('[aria-pressed="true"]');
      if (chosen) {
        const box = row.getBoundingClientRect();
        const pill = chosen.getBoundingClientRect();
        if (pill.right > box.right || pill.left < box.left) row.scrollLeft += pill.left - box.left - 24;
      }
    }
    const fade = S.edgeFade(row);
    if (fade) row.dataset.fade = fade;
    else delete row.dataset.fade;
  };
  row.addEventListener('scroll', update, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(update).observe(row);
  return row;
}

// --- Views ---------------------------------------------------------------------

function setTitle(text, back = false) {
  $('title').textContent = text;
  // A title only where no sidebar says what's shown: the Mac app has none
  // beside its sidebar either.
  $('title').classList.toggle('sidebar-says', !back);
  document.title = text === 'Library' ? 'Shiori' : `${text} – Shiori`;
  $('back').hidden = !back;
}

/**
 * A box of its own in the list for this draw. A reply that lands after
 * another pill was picked (Notes' pages, All's notes) writes into the box it
 * was started with, which is gone by then, so it never shows under the
 * results of the pill picked since.
 */
function freshList() {
  const host = h('div', { class: 'list-host' });
  $('list').replaceChildren(host);
  return host;
}

function viewLibrary(params) {
  const filter = scopeOf(params);
  setTitle('Library');
  listSearch = '';
  searchInput.placeholder = PROMPTS[filter];
  fill($('list-top'), 
    segments(scopes(), filter, (s) => go('library', { s }, { replace: true })),
    filter === 'opened' || filter === 'web' || WEB_TABS.includes(filter) ? controlsSpacer() : filter === 'media' ? mediaControls('library', params, { search: false }) : controls('library', params, { notes: filter === 'notes' }),
  );
  const list = freshList();
  if (filter === 'opened') {
    shownList = { title: 'Opened', feed: S.feedURL(location.origin, { opened: true }) };
    return viewOpened(list);
  }
  if (filter === 'web' || WEB_TABS.includes(filter)) {
    return list.replaceChildren(status(PROMPTS[filter], 'Type in the search field to search the web.'));
  }
  if (filter === 'smallweb') {
    return list.replaceChildren(status('Search the Small Web', 'Type in the search field and press Return to search Gemini and Gopher.'));
  }
  if (filter === 'code') return codeList(list, '', { sort: 'date' });
  if (filter === 'media') {
    shownList = { title: 'Media' };
    return mediaShelves(list, params);
  }
  if (filter === 'files') {
    // The folders Hister watches, newest first; never mixed into the rest.
    shownList = { title: 'Files' };
    return resultsList(list, { query: S.filesQuery(''), sort: 'date', group: '', source: 'pages', empty: 'Files show up here once your Nogon server watches a folder.', opened: false });
  }
  const c = listChoices(params);
  const query = withWord('*', c.word);
  const title = { all: 'Library', hister: 'Pages', notes: 'Notes' }[filter] || 'Library';
  const source = { all: 'all', hister: 'pages', notes: 'notes' }[filter] || 'all';
  shownList = { title, query, sort: c.hister, source, feed: S.feedURL(location.origin, { query, title, source, kuraBase: notesFromHister() ? '' : KURA_BASE, feedService: FEED_SERVICE }) };
  resultsList(list, {
    query,
    sort: c.hister,
    group: c.group,
    source,
    // All mixes in your notes newest first, unfiltered (Kura has no visits,
    // sites or filter words); otherwise it's your pages.
    merge: c.hister === 'date' && !c.word && (c.group === '' || c.group === 'day' || c.group === 'month'),
    empty: 'Pages you visit show up here once Nogon has them.',
    opened: false,
  });
}

/** What you opened, newest first; with `filter`, only what matches (Hister's). */
async function viewOpened(container, filter = '') {
  container.replaceChildren(h('div', { class: 'spinner' }));
  try {
    const { entries } = await api.opened(null, filter);
    if (!entries.length) {
      return container.replaceChildren(filter
        ? status('Nothing Opened Matches', `You haven’t opened anything that matches “${filter}”.`)
        : status('Nothing Opened Yet', 'Results you open from a search show up here.'));
    }
    const list = h('ul', { class: 'rows' });
    for (const e of entries) {
      const row = docRow({ url: e.url, title: e.title, added: e.added, domain: hostOf(e.url), opened: true });
      row.querySelector('.meta').textContent = `For “${S.typedQuery(e.query)}” · ${ago(e.added)}`;
      list.append(row);
    }
    container.replaceChildren(list);
    dropStaleSelection(container);
  } catch (error) {
    container.replaceChildren(status("Can't Reach Nogon", error.message, () => viewOpened(container, filter)));
  }
}

function viewLabels() {
  setTitle('Labels');
  listSearch = '';
  fill($('list-top'), );
  const list = h('ul', { class: 'rows' });
  const item = (name, query, iconName, color) =>
    h(
      'li',
      { class: 'row', role: 'button', tabindex: '0', onclick: () => go('list', { q: query, t: name }) },
      color ? h('span', { class: 'icon', style: 'display:flex;align-items:center;justify-content:center' }, h('span', { class: 'dot', style: `width:10px;height:10px;border-radius:50%;background:${color}` })) : h('span', { class: 'icon' }, icon(iconName)),
      h('div', { class: 'title', style: 'color:var(--text)' }, name),
    );
  if (!labels.length) {
    const retry = async () => {
      await loadRules();
      render();
    };
    $('list').replaceChildren(rulesFailure
      ? status(rulesFailure.unreachable ? "Can't Reach Nogon" : 'Something Went Wrong', rulesFailure.message, retry)
      : status('No Labels Yet', 'Labels come from your Nogon server’s aliases.', retry));
    return;
  }
  // Each group with its heading in one item, so the heading sticks while
  // the group scrolls by.
  const group = (title, rows) => list.append(h('li', { class: 'group-body' }, h('div', { class: 'section-head' }, title), h('ul', { class: 'rows' }, rows)));
  if (Object.keys(aliases).length) {
    group('Collections', Object.keys(aliases).sort().map((alias) => {
      const row = item(S.collectionTitle(alias), alias, S.collectionIcon(alias));
      const glyph = row.querySelector('.icon svg');
      if (glyph) glyph.style.stroke = chipVar(alias);
      return row;
    }));
  }
  group('Labels', labels.map((label) => item(label, `label:${label}`, null, chipVar(label))));
  $('list').replaceChildren(list);
}

function viewList(params) {
  const q = params.get('q') || '*';
  const title = params.get('t') || q;
  setTitle(title, !sidebarShown());
  listSearch = '';
  // Search within the list ("Search in bsd", as the apps have it): the
  // words go in the address (in) so Back keeps them, and typing reloads
  // only the list, so the field keeps its focus.
  const field = h('input', {
    type: 'search', class: 'list-search', value: params.get('in') || '',
    placeholder: `Search in ${title}`, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    'aria-label': `Search in ${title}`,
  });
  const load = () => {
    const words = field.value.trim();
    const c = listChoices(params, { search: !!words });
    // Grouped when an OR joins them, so the label holds for every one.
    const query = withWord(words ? `${q} ${S.histerWords(words, { prefix: false })}` : q, c.word);
    shownList = { title, query, sort: c.hister, feed: S.feedURL(location.origin, { query, title, feedService: FEED_SERVICE }) };
    resultsList(freshList(), {
      query, sort: c.hister, group: c.group, opened: false,
      empty: words ? `Nothing in ${title} matches “${words}”.` : 'No pages have this yet.',
    });
  };
  let timer = 0;
  const apply = () => {
    const next = new URLSearchParams(params);
    if (field.value.trim()) next.set('in', field.value.trim()); else next.delete('in');
    history.replaceState(null, '', `#/list?${next.toString()}`);
    // The sort button's label follows (Best Match while searching); the
    // field is the same element, re-placed, and keeps its focus.
    const focused = document.activeElement === field;
    drawControls();
    if (focused) field.focus();
    load();
  };
  // On Enter (below) or the magnifier, never while typing; clearing shows
  // the whole list at once.
  field.addEventListener('input', () => {
    clearTimeout(timer);
    if (!field.value.trim()) apply();
  });
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(timer);
    apply();
  });
  // Its X, and on a phone its magnifier: the search at once.
  const fieldButtons = S.fieldButtons(field, () => {
    clearTimeout(timer);
    apply();
  });
  const drawControls = () => fill($('list-top'), h('div', { class: 'searchfield' }, field, ...fieldButtons), controls('list', params, { search: !!field.value.trim() }));
  drawControls();
  load();
}

// The app's colours and names: All cyan, Pages blue, Notes green, the web
// orange ("Pages" is your pages; 'hister' stays the value).
// Notes wear Kura's orange and the web Shiori's lens yellow (the Machiya
// rooms' colours).
// Files: the folders Hister watches, green (a hue no room wears).
// Code: your repos (code-import's), red, the one hue left.
// Media purple; Opened the rooms' slate (--opened), so the two never match.
// Images, Videos and News are the web's own tabs, as on the search page: SearXNG's category of each name, in the
// search page's colours (Images green, Videos red, News purple).
const ALL_SCOPES = [['all', 'All', 'cyan'], ['hister', 'Pages', 'blue'], ['notes', 'Notes', 'orange'], ['web', 'Web', 'yellow'], ['images', 'Images', 'images'], ['videos', 'Videos', 'red'], ['news', 'News', 'purple'], ['smallweb', 'Small Web', 'teal'], ['files', 'Files', 'green'], ['code', 'Code', 'red'], ['media', 'Media', 'purple'], ['opened', 'Opened', 'slate']];
const WEB_TABS = ['images', 'videos', 'news'];
/** The pills: Opened only while Show Opened is on (on by default); Files only while Hister has some; the web's tabs while the web is on. */
const availableScopes = () => ALL_SCOPES.filter(([v]) => (v !== 'notes' || S.notesTabShown(!!settings.niwaURL, settings.notesSource)) && (v !== 'opened' || settings.showOpened !== false) && (v !== 'smallweb' || (SMALLWEB && settings.smallWebTab !== false)) && (v !== 'files' || hasLocalFiles) && (v !== 'code' || hasCodeDocs) && (v !== 'media' || S.mediaConfigured(MEDIA)) && (!WEB_TABS.includes(v) || settings.webResults !== false));
/** The pill's key in the shared vocabulary (S.PILLS). */
const pillKey = (scope) => (scope === 'hister' ? 'pages' : scope);
/** The pills in the order set in Settings → Pills, less the ones switched off (S.orderPills). */
const scopes = () => {
  const available = availableScopes();
  return S.orderPills(available.map(([v]) => pillKey(v)), settings.pills).map((key) => available.find(([v]) => pillKey(v) === key));
};
/** Hister holds files (folders it watches, other computers' imports): asked once at launch, before the first draw. */
let hasLocalFiles = false;
/** Hister holds your repos (metadata.source:code): asked with the files. */
let hasCodeDocs = false;
async function loadLocalFiles() {
  api.search(S.codeQuery(''), { limit: 1 }).then((r) => (hasCodeDocs = r.total > 0)).catch(() => {});
  try {
    hasLocalFiles = (await api.search(S.filesQuery(''), { limit: 1 })).total > 0;
  } catch (_) {}
}
// One row over every list, browsing or searching, as in the apps (it had
// been two: the Library's and a search's). `s` in the address is the
// choice for both, so typing searches whichever is picked.
const PROMPTS = { all: 'Search All', hister: 'Search Your Pages', notes: 'Search Notes', web: 'Search the Web', images: 'Search Images', videos: 'Search Videos', news: 'Search News', smallweb: 'Search Gemini and Gopher', files: 'Search Your Files', code: 'Search Your Code', media: 'Search Your Media', opened: 'Search What You Opened' };
function scopeOf(params) {
  const s = params.get('s') || { pages: 'hister' }[params.get('f')] || params.get('f') || 'all';
  return scopes().some(([v]) => v === s) ? s : 'all';
}

function viewSearch(params) {
  const q = params.get('q') || '';
  const scope = scopeOf(params);
  // No pull to refresh on the web's or the small web's results: the same
  // words find the same results, and each web search counts.
  if (scope === 'web' || scope === 'smallweb' || WEB_TABS.includes(scope)) $('list').setAttribute('data-no-pull', '');
  setTitle('Search');
  searchInput.placeholder = PROMPTS[scope];
  // No words (the installed app's Search shortcut, #/search): the
  // Library, its field ready to type in.
  if (!q) {
    go('library', { s: scope }, { replace: true });
    return searchInput.focus();
  }
  // The web only for a search run on purpose (w=1, searchTo); a tap on
  // the Web pill is one too.
  const web = params.get('w') === '1';
  const time = webTime(params);
  const keep = (next) => ({ q, ...(web ? { w: '1' } : {}), ...(time ? { t: time } : {}), ...next });
  const listed = scope === 'hister' || scope === 'notes';
  const list = freshList();
  fill($('list-top'), 
    // A tap on Media searches it on purpose too (m=1), without making the web's search one (w stays as it was).
    segments(scopes(), scope, (s) => go('search', { ...keep({ s, ...(s === 'web' || WEB_TABS.includes(s) ? { w: '1' } : {}) }), ...(s === 'media' ? { m: '1' } : {}) }, { replace: true })),
    listed ? controls('search', params, { search: true, notes: scope === 'notes' })
      : scope === 'media' ? mediaControls('search', params, { search: true, items: mediaLast.q === q ? mediaLast.res.items : [] })
      // The web's: its time range, as the search page's web tabs have (a change searches the web again, on purpose).
      : (scope === 'web' || scope === 'all' || WEB_TABS.includes(scope)) && settings.webResults ? timeControls(time, (t) => {
          const next = keep({ s: scope, w: '1', t });
          if (!t) delete next.t;
          go('search', next, { replace: true });
        })
      : controlsSpacer(),
  );
  if (segmentTotals.query === q) for (const [value, n] of Object.entries(segmentTotals.counts)) setSegmentCount(value, n);
  if (scope !== 'opened') didYouMean(q, scope);
  const c = listChoices(params, { search: true });
  const text = q;
  listSearch = text;
  const source = scope === 'notes' ? 'notes' : 'pages';
  shownList = { title: q, query: withWord(text, c.word), sort: c.hister, source, feed: S.feedURL(location.origin, { query: withWord(text, c.word), title: q, source, kuraBase: notesFromHister() ? '' : KURA_BASE, feedService: FEED_SERVICE }) };
  if (listed) {
    const notes = scope === 'notes';
    resultsList(list, {
      query: withWord(text, c.word),
      sort: c.hister,
      group: c.group,
      // Pages from Hister, notes from Kura.
      source,
      empty: notes ? `No notes match “${q}”.` : `Nothing in your pages matches “${q}”.`,
      respell: { text: q, wrap: (t) => withWord(t, c.word), title: notes ? 'Your Notes' : 'Your Pages' },
      // Best match first and unfiltered only: Nogon's vector search reads no filter.
      related: notes || c.word || c.group || c.hister ? '' : q,
    });
  } else if (scope === 'web') {
    if (web) webList(list, q);
    else list.replaceChildren(status('Search the Web', 'Press Return to search the web for this.'));
  } else if (WEB_TABS.includes(scope)) {
    // Searched on purpose only (Return, the pill), as Web: each web search counts.
    if (web) webTabList(list, q, scope);
    else list.replaceChildren(status(PROMPTS[scope], 'Press Return to search the web for this.'));
  } else if (scope === 'smallweb') smallwebList(list, q);
  else if (scope === 'code') codeList(list, q);
  else if (scope === 'media') {
    // Searched on purpose only (Return, the pill): one search asks every media service, and Koito once per match.
    shownList = { title: q };
    if (web || params.get('m') === '1') mediaList(list, q, params);
    else list.replaceChildren(status('Search Your Media', 'Press Return to search your music, films and shows.'));
  }
  else if (scope === 'files') {
    shownList = { title: q };
    resultsList(list, { query: S.filesQuery(q), sort: '', group: '', source: 'pages', empty: `No files match “${q}”.` });
  } else if (scope === 'opened') {
    shownList = { title: 'Opened', feed: S.feedURL(location.origin, { opened: true }) };
    viewOpened(list, q);
  } else searchAll(list, q, { web });
}

/**
 * "Did you mean …?" under the pills, as the search page has it: a
 * respelling from SearXNG's autocomplete, even when the search found
 * something ("george orewell", "rapsberrypi").
 */
async function didYouMean(q, scope) {
  const wq = S.webQuery(q);
  if (!settings.webResults || !wq || S.hasBang(q)) return;
  const fix = S.didYouMean(wq, await api.autocomplete(wq));
  const { view, params } = route();
  if (!fix || view !== 'search' || params.get('q') !== q) return;
  $('list-top').querySelector('.correction')?.remove();
  $('list-top').append(h('p', { class: 'correction' }, 'Did you mean ', h('a', { href: '#', onclick: (e) => (e.preventDefault(), (searchInput.value = fix), go('search', { q: fix, s: scope, w: '1' })) }, fix), '?'));
}

/** Your pages and your notes in All: a page of each (as the Pages list's),
 *  all of them among the web results. */
const ALL_COUNT = 30;
// How long All waits for the media services before showing without them (mixed in when they answer).
const MEDIA_WAIT_MS = 1500;

/** Your pages, notes and media spread evenly among a list's other rows (S.mixCounts); the list is theirs if it has none. */
function spreadMixed(list, mix) {
  // A page of yours in a web result's place stays there (webList); the rest
  // take turns again (pages, notes, media), as the search page and the apps.
  const left = mix.filter((row) => row && !row.dataset.inWeb);
  const kind = (row) => (row.dataset.page ? 0 : row.classList.contains('note-row') ? 1 : 2);
  mix = S.alternate(...[0, 1, 2].map((k) => left.filter((row) => kind(row) === k)));
  for (const row of mix) row.remove();
  const others = [...list.children];
  const counts = S.mixCounts(others.length, mix.length);
  let next = 0;
  others.forEach((row, i) => {
    row.after(...mix.slice(next, next + counts[i]));
    next += counts[i];
  });
  if (!others.length) list.append(...mix);
}

async function searchAll(container, q, { web = true } = {}) {
  container.replaceChildren(h('div', { class: 'spinner' }));
  // Your Media: asked beside your pages and notes, on a search run on purpose only.
  const media = web && S.mediaConfigured(MEDIA) ? S.mediaSearch(MEDIA, q, api.media).catch(() => null) : null;
  // Pages from Hister (which sends no notes) in its own order, notes from Kura or Hister (Notes From).
  const both = (text) => Promise.all([
    api.rankedSearch(text, { limit: ALL_COUNT }).catch(() => null),
    // Kura asking who you are (401): a Sign In notice where the notes go.
    notesList(text, { limit: ALL_COUNT }).catch((error) => (error.status === 401 ? { signIn: error, total: 0, documents: [], opened: [] } : null)),
  ]);
  let [pages, notes] = await both(q);
  const found = (r) => r && (r.total || r.documents.length || r.opened.length);
  // Nothing of yours: the web's spelling (as the search page), marked.
  let respelled = '';
  if (!found(pages) && !found(notes)) {
    // The autocompleter's respellings, never a web search (each one counts).
    const suggestions = await api.autocomplete(S.webQuery(q) || q).catch(() => []);
    // Did you mean's first, then the corrected words: Nogon matches words exactly.
    for (const close of S.respellings(q, suggestions)) {
      [pages, notes] = await both(close);
      if (found(pages) || found(notes)) {
        respelled = close;
        break;
      }
    }
  }
  // An opened note (Hister's `history` carries no label) is known by its address.
  const isPage = (d) => d.label !== 'vault' && !S.isNoteURL(d.url, settings.niwaURL, settings.konbiniURL);
  if (pages) {
    // The pages you opened for this search first (Hister ranks them first,
    // counts them in the total and sends them apart), then the rest; marked
    // only with Show Opened on. Dropped, a page you opened went missing
    // from its own search.
    const marked = settings.showOpened !== false;
    pages.documents = S.openedFirst(pages.opened, pages.documents.filter(isPage), (u) => isPage({ url: u }))
      .map((d) => ({ ...d, opened: marked && !!d.opened }))
      .slice(0, ALL_COUNT);
  }
  container.replaceChildren();
  const answer = answerCard(q);
  if (answer) container.append(answer);
  // Your pages, notes and media have no sections here, as on the search page:
  // their top rows go among the web results, taking turns, spread evenly
  // (S.alternate, S.mixCounts), each row saying whose it is, and their
  // totals go on the Pages, Notes and Media pills.
  // Hister's total counts the pages you opened, and they're shown.
  if (pages) setSegmentCount('hister', Math.max(pages.total || 0, pages.documents.length), q);
  // The Code pill's count (Hister's own index, nothing spent); code is never listed here.
  if (hasCodeDocs) api.search(S.codeQuery(q), { limit: 1 }).then((r) => setSegmentCount('code', r.total, q)).catch(() => {});
  if (notes && !notes.signIn) setSegmentCount('notes', Math.max(notes.total || 0, (notes.documents || []).length), q);
  const mine = (reply, label) => S.uniqueItems((reply && reply.documents) || []).slice(0, ALL_COUNT).map((d) => {
    const row = docRow(d);
    row.classList.add('mixed');
    // A page of yours the web also found is one row, in the web's place (webList).
    if (label === 'Your page') row.dataset.page = d.url;
    row.querySelector('.title').dataset.label = respelled ? `${label} · for “${respelled}”` : label;
    return row;
  });
  const myPages = mine(pages, 'Your page');
  const myNotes = notes && notes.signIn ? [] : mine(notes, 'Your note');
  // Your Media, waited for a moment (its services can be slow); a later answer is mixed in when it comes.
  const mediaRows = (res) => ((res && res.items) || []).slice(0, ALL_COUNT).map((item) => {
    const row = mediaRow(item);
    row.classList.add('mixed');
    row.querySelector('.title').dataset.label = 'Your media';
    return row;
  });
  const LATE = {};
  const early = media ? await Promise.race([media, new Promise((r) => setTimeout(() => r(LATE), MEDIA_WAIT_MS))]) : null;
  if (media && early !== LATE) setSegmentCount('media', early ? early.items.length : 0, q);
  const myMedia = early && early !== LATE ? mediaRows(early) : [];
  const mix = S.alternate(myPages, myNotes, myMedia);
  const rows = mix;
  // Related by Meaning goes last, under the web's too, less what's listed.
  const meaning = askMeaning(respelled || q);
  const related = () => relatedByMeaning(container, meaning, () => [
    ...((pages && pages.documents) || []).map((d) => d.url), ...[...container.querySelectorAll('.web-row')].map((row) => row.dataset.url)]);
  // Media answering after the rest is drawn: its rows join the others, placed afresh.
  const lateMedia = (list) => {
    if (!media || early !== LATE) return;
    media.then((res) => {
      const { view, params } = route();
      if (!res || view !== 'search' || params.get('q') !== q || !list.isConnected) return;
      setSegmentCount('media', res.items.length, q);
      const more = mediaRows(res);
      if (!more.length) return;
      mix.splice(0, mix.length, ...S.alternate(myPages, myNotes, more));
      spreadMixed(list, mix);
    });
  };
  if (notes && notes.signIn) container.append(h('section', { class: 'list-section' }, signInStatus(() => searchAll(container, q, { web }), notes.signIn)));
  // Yours that failed while the rest shows: said, rather than read as "none of yours".
  const failed = [!pages && 'Your Pages', !notes && 'Your Notes'].filter(Boolean);
  if (failed.length) {
    container.append(h('p', { class: 'engine-health' }, `${failed.join(' and ')} didn’t load. `,
      h('button', { type: 'button', class: 'link-button', onclick: () => searchAll(container, q, { web }) }, 'Try Again')));
  }
  dropStaleSelection(container);
  if (!settings.webResults || !web) {
    if (rows.length) {
      const list = h('ul', { class: 'rows' }, rows);
      container.append(list);
      lateMedia(list);
    }
    else if (!container.children.length) container.replaceChildren(status('Nothing Found', `Nothing matches “${q}”.`));
    // While typing: yours only; Return adds the web (each web search counts).
    if (settings.webResults && !web) container.append(h('p', { class: 'more web-on-return' }, 'Press Return to add the web.'));
    return related();
  }
  const webBox = h('div', {}, h('div', { class: 'spinner' }));
  container.append(webBox);
  webList(webBox, q, { embedded: true, mix }).then(() => {
    const list = webBox.querySelector('ul.rows');
    if (list) lateMedia(list);
    // Not when Try Again has drawn this again: that one asks too.
    if (webBox.isConnected) related();
  });
}

/**
 * Gemini and Gopher results through the gateway (docs/smallweb.md),
 * searched on Return only. A result opens where Settings says: the
 * gateway's page, or the gemini:// / gopher:// link for an app such as
 * Lagrange (then the gateway is asked to save it to Hister, since it
 * never passes through); the other is the chip beside it.
 */
async function smallwebList(container, q) {
  container.replaceChildren(h('div', { class: 'spinner' }));
  const list = h('ul', { class: 'rows' });
  const seen = new Set();
  let page = 1;
  const direct = settings.smallWebOpen === 'direct';
  const opened = (r, isDirect) => {
    if (settings.rememberOpened) api.recordOpened(r.url, r.title, q);
    if (isDirect) api.smallwebSave(r.url);
  };
  const link = (r, isDirect, content, attrs = {}) =>
    h('a', { href: isDirect ? r.url : r.proxy_url, ...(isDirect ? {} : { target: '_blank', rel: 'noopener noreferrer' }), onclick: () => opened(r, isDirect), ...attrs }, content);
  const row = (r) =>
    h(
      'li',
      // Tinted in Small Web's teal, as the pill (the web's own rows stay plain).
      { class: 'row web-row doc-row smallweb-row' },
      h('span', { class: 'icon' }, icon('globe')),
      h(
        'div',
        {},
        link(r, direct, [
          h('div', { class: 'title' }, r.title),
          h('div', { class: 'meta' }, h('span', { class: 'scheme' }, r.scheme === 'gopher' ? 'Gopher' : 'Gemini'), ' ', h('span', { class: 'domain' }, r.place)),
          r.snippet ? h('div', { class: 'snippet' }, S.markRuns(r.snippet, r.marks).map((run) => (run.marked ? h('mark', {}, run.text) : run.text))) : null,
        ], { style: 'text-decoration:none;color:inherit;display:block' }),
        h(
          'div',
          { class: 'meta' },
          r.engines,
          ' · ',
          link(r, !direct, direct ? 'gateway' : r.scheme, { class: 'chip-link', title: direct ? 'Open Through the Gateway' : 'Open in a Gemini App' }),
        ),
      ),
    );
  const more = h('button', { type: 'button', class: 'text-button more-button', hidden: true }, 'More Results');
  async function load() {
    try {
      const reply = await api.smallweb(q, page);
      if (page === 1) {
        // Nothing found because the engines didn't answer: say so, with Try Again.
        if (!reply.results.length && reply.failures.length) return container.replaceChildren(status('The Small Web Didn’t Answer', reply.failures.join(' · '), () => smallwebList(container, q)));
        if (!reply.results.length) return container.replaceChildren(status('No Small Web Results', ''));
        container.replaceChildren(reply.failures.length ? h('p', { class: 'engine-health' }, reply.failures.join(' · ')) : '', list, more);
        dropStaleSelection(container);
      }
      for (const r of reply.results) if (!seen.has(r.url)) (seen.add(r.url), list.append(row(r)));
      more.hidden = !reply.more;
    } catch (error) {
      if (page === 1) container.replaceChildren(status("The Small Web Didn't Answer", error.message || '', () => smallwebList(container, q)));
    }
  }
  more.addEventListener('click', () => {
    page += 1;
    more.hidden = true;
    load();
  });
  load();
}

// --- Media (docs/media.md) ------------------------------------------------------------------------------------------
// Your Jellyfin and Plex libraries and what you played (Koito, Movary), one card per item, through this host's
// /jellyfin/, /plex/, /koito/ and /movary/ (each adds its token there). Private: nothing of it goes to Hister, a model,
// Remember What You Open, an export or a feed. A card opens in its service in a new tab.

const MEDIA_PERIODS = [['week', 'This Week'], ['month', 'This Month'], ['year', 'This Year'], ['all_time', 'All Time']];
/** The last search's results, so a change of Sort, Group or Filter redraws without asking the services again. */
let mediaLast = { q: null, res: null };
const nowSecs = () => Math.floor(Date.now() / 1000);

/**
 * Media's choices, from the address (so Back keeps them): Sort `mo`, Group
 * `mg`, the period `p`, and each Filter section by its key (S.MEDIA_FILTERS:
 * date, kind, played, rated, service) as `m<key>`. Browsing sorts Newest and
 * groups by Shelves unless told otherwise.
 */
function mediaChoices(params, { search = true } = {}) {
  const pick = (key, list) => (list.some(([v]) => v === params.get(key)) ? params.get(key) : undefined);
  const groupings = search ? S.MEDIA_GROUPINGS : [['shelves', 'Shelves'], ...S.MEDIA_GROUPINGS];
  const filter = {};
  for (const [key, , choices] of S.MEDIA_FILTERS) filter[key] = pick('m' + key, choices);
  const grouping = params.has('mg') ? pick('mg', groupings) || '' : search ? '' : 'shelves';
  return { order: pick('mo', S.MEDIA_ORDERS) || (search ? 'best' : 'newest'), grouping, groupings, filter, period: pick('p', MEDIA_PERIODS) || 'month' };
}

/**
 * Media's bar, the other pills' Sort · Group · Filter (controls()): Sort
 * (browsing, the top lists' period too), Group (Shelves first when browsing),
 * and Filter (Date, Kind, Played, Rating, Service, each choice with how
 * many it keeps). Each choice goes in the address.
 */
function mediaControls(view, params, { search, items = [] }) {
  const c = mediaChoices(params, { search });
  const set = (change) => {
    const next = Object.fromEntries(params);
    for (const [k, v] of Object.entries(change)) if (v !== undefined && v !== '') next[k] = v; else delete next[k];
    go(view, next, { replace: true });
  };
  const quiet = (iconName, text, active) => h('button', { type: 'button', class: `quiet${active ? ' active' : ''}`, 'aria-haspopup': 'menu' }, icon(iconName), text);
  const named = (list, v) => (list.find(([k]) => k === v) || [])[1];
  const orders = search ? S.MEDIA_ORDERS : S.MEDIA_ORDERS.filter(([k]) => k !== 'best');
  const filterName = S.MEDIA_FILTERS.map(([key, , choices]) => named(choices, c.filter[key])).filter(Boolean).join(' · ');
  const facets = S.mediaFacets(items, c.filter, nowSecs());
  return h(
    'div',
    { class: 'controls' },
    dropMenu(quiet('sort', named(orders, c.order) || orders[0][1], false), () => [
      ...orders.map(([k, t]) => ({ text: t, checked: k === c.order, pick: () => set({ mo: k }) })),
      // Browsing: the period of Top Artists, Albums and Tracks, each choice
      // named for them: bare periods under the sorts read as Group's Day and Month.
      ...(search ? [] : ['-', ...MEDIA_PERIODS.map(([k, t]) => ({ text: `Top Lists: ${t}`, checked: k === c.period, pick: () => set({ p: k === 'month' ? '' : k }) }))]),
    ]),
    dropMenu(quiet('group', c.grouping ? named(c.groupings, c.grouping) : 'Group', !!c.grouping && c.grouping !== 'shelves'), () =>
      // Day and Month follow when you played: they sort Newest (unless Oldest), as on the other pills.
      c.groupings.map(([k, t]) => ({ text: t, checked: k === c.grouping, pick: () => set({ mg: k, mo: (k === 'day' || k === 'month') && c.order !== 'oldest' ? 'newest' : params.get('mo') || undefined }) }))),
    dropMenu(quiet('filter', filterName || 'Filter', !!filterName), () => S.MEDIA_FILTERS.flatMap(([key, title, choices], i) => [
      ...(i ? ['-'] : []),
      { text: key === 'date' ? 'Any Time' : `Any ${title}`, checked: !c.filter[key], pick: () => set({ ['m' + key]: '' }) },
      ...choices.map(([k, t]) => ({ text: `${t} · ${facets[key][k]}`, checked: k === c.filter[key], pick: () => set({ ['m' + key]: k }) })),
    ])),
  );
}

const mediaOffset = () => -new Date().getTimezoneOffset();
const MEDIA_ICONS = { film: 'film', show: 'film', episode: 'film', collection: 'stack', playlist: 'music', other: 'film' };

/** One card: art (with Images in Previews on), the title opening it in its service, what it is, when you played it,
 *  your stars and the others' ratings, then its other places as chips. */
function mediaRow(item) {
  const { href, places } = S.mediaPlaces(item);
  const link = S.linkHref(href, location.href);
  const poster = ['film', 'show', 'episode', 'collection', 'other'].includes(item.kind);
  const fallback = () => h('span', { class: 'icon' }, icon(MEDIA_ICONS[item.kind] || 'music'));
  let art = fallback();
  if (settings.previewImages !== false && item.image) {
    art = h('img', { class: `media-art${poster ? ' poster' : ''}`, src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    art.addEventListener('error', () => art.replaceWith(fallback()));
  }
  const played = S.mediaPlayedLine(item, mediaOffset());
  const stars = S.mediaStars(item.rating);
  const outside = S.mediaOutsideLine(item);
  const chips = places.filter((p) => p.url !== href).map((p) => {
    const to = S.linkHref(p.url, location.href);
    return to ? h('a', { class: 'chip-link', href: to, target: '_blank', rel: 'noopener noreferrer', title: `Open in ${p.name}` }, p.name) : null;
  }).filter(Boolean);
  const row = h(
    'li',
    { class: `row doc-row media-row${item.elsewhere ? ' elsewhere' : ''}`, ...(link ? { role: 'link', tabindex: '0' } : {}) },
    art,
    h(
      'div',
      {},
      link ? h('a', { class: 'title', href: link, target: '_blank', rel: 'noopener noreferrer' }, item.title) : h('div', { class: 'title' }, item.title),
      h('div', { class: 'meta' }, S.mediaSubtitle(item)),
      played || stars || outside
        ? h('div', { class: 'meta media-played' }, played,
          stars ? [played ? ' · ' : '', h('span', { class: 'media-stars', 'aria-label': `Your rating: ${item.rating / 2} of 5` }, stars)] : null,
          outside ? [played || stars ? ' · ' : '', h('span', { class: 'media-outside' }, outside)] : null)
        : null,
      chips.length ? h('div', { class: 'meta media-places' }, chips) : null,
    ),
  );
  if (link) {
    const open = (e) => {
      if (e.target.closest('a')) return;
      openTab(link);
    };
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => e.key === 'Enter' && open(e));
  }
  return row;
}

/** The Media pill's search: every service set up, one failing never failing it; sorted, grouped and filtered as chosen. */
async function mediaList(container, q, params) {
  const c = mediaChoices(params);
  let res = mediaLast.q === q ? mediaLast.res : null;
  if (!res) {
    container.replaceChildren(h('div', { class: 'spinner' }));
    try {
      res = await S.mediaSearch(MEDIA, q, api.media);
    } catch (error) {
      return container.replaceChildren(status("Media Didn't Answer", error.message || '', () => mediaList(container, q, params)));
    }
    mediaLast = { q, res };
    // The bar's counts come from the items: draw it again now that they're here.
    $('list-top').querySelector('.controls')?.replaceWith(mediaControls('search', params, { search: true, items: res.items }));
  }
  setSegmentCount('media', res.items.length, q);
  if (!res.items.length) return container.replaceChildren(status('No Media Found', res.failures.join(' · ') || `Nothing in your media matches “${q}”.`));
  const items = S.mediaSort(S.mediaFilter(res.items, c.filter, nowSecs()), c.order);
  if (!items.length) return container.replaceChildren(status('Nothing Matches These Filters', 'Clear a filter to see more.'));
  const groups = S.mediaGroups(items, c.grouping, mediaOffset());
  fill(container, res.failures.length ? h('p', { class: 'engine-health' }, res.failures.join(' · ')) : null,
    groups.map((g) => (g.title
      ? h('section', { class: 'list-section' }, h('div', { class: 'section-head' }, g.title), h('ul', { class: 'rows' }, g.items.map(mediaRow)))
      : h('ul', { class: 'rows' }, g.items.map(mediaRow)))));
}

/** The Media pill before a search: what's playing, what you played and watched, your top lists, your watchlist and
 *  what's new in your libraries. */
async function mediaShelves(container, params) {
  container.replaceChildren(h('div', { class: 'spinner' }));
  const c = mediaChoices(params, { search: false });
  const { period, filter } = c;
  const res = await S.mediaBrowse(MEDIA, api.media, { period });
  const { view, params: now } = route();
  if (view !== 'library' || scopeOf(now) !== 'media') return;
  const s = res.sections;
  // Everything the shelves hold, one card per item, for the bar's counts and any grouping but Shelves.
  const everything = S.mediaMerge([s.added, s.nowPlaying, s.listens, s.watched, s.artists, s.albums, s.tracks, s.watchlist]);
  $('list-top').querySelector('.controls')?.replaceWith(mediaControls('library', params, { search: false, items: everything }));
  if (c.grouping !== 'shelves') {
    const groups = S.mediaGroups(S.mediaSort(S.mediaFilter(everything, filter, nowSecs()), c.order), c.grouping, mediaOffset());
    if (!groups.some((g) => g.items.length)) return container.replaceChildren(status('Nothing Matches These Filters', 'Clear a filter to see more.'));
    return fill(container, res.failures.length ? h('p', { class: 'engine-health' }, res.failures.join(' · ')) : null,
      groups.map((g) => (g.title
        ? h('section', { class: 'list-section' }, h('div', { class: 'section-head' }, g.title), h('ul', { class: 'rows' }, g.items.map(mediaRow)))
        : h('ul', { class: 'rows' }, g.items.map(mediaRow)))));
  }
  const shelf = (title, all) => {
    const items = S.mediaFilter(all, filter, nowSecs());
    return items.length ? h('section', { class: 'list-section' }, h('div', { class: 'section-head' }, title), h('ul', { class: 'rows' }, items.map(mediaRow))) : null;
  };
  const shelves = [
    shelf('Now Playing', s.nowPlaying),
    shelf('Recently Listened', s.listens),
    shelf('Recently Watched', s.watched),
    shelf('Top Artists', s.artists),
    shelf('Top Albums', s.albums),
    shelf('Top Tracks', s.tracks),
    shelf('Watchlist', s.watchlist),
    shelf('Recently Added', s.added),
  ].filter(Boolean);
  // Shelves there, but the filter matches none of them: say so, as the groups do.
  if (!shelves.length && everything.length && S.mediaFilter(everything, filter, nowSecs()).length === 0) {
    return container.replaceChildren(status('Nothing Matches These Filters', 'Clear a filter to see more.'));
  }
  if (!shelves.length) {
    return container.replaceChildren(status('Nothing Here Yet', res.failures.join(' · ') || 'What you play and watch shows up here.', res.failures.length ? () => mediaShelves(container, params) : null));
  }
  fill(container, res.failures.length ? h('p', { class: 'engine-health' }, res.failures.join(' · ')) : null, shelves);
}

/**
 * "wiki" as a word in a search: Wikipedia's article first, as on the search
 * page. The article is the first in the
 * results in the reader's language, else from the search without "wiki".
 */
async function wikipediaFirst(results, wq) {
  const words = S.wikiQuery(wq);
  if (!words) return results;
  const langs = navigator.languages || [];
  const readers = (a) => langs.some((l) => l.toLowerCase().split('-')[0] === a.lang);
  let article = S.wikipediaArticle(results, langs);
  let found = null;
  if (!article || !readers(article)) {
    const other = await api.web(words, 1, '', 'general', settings.safeSearch).catch(() => null);
    const better = other && S.wikipediaArticle(other.results, langs);
    if (better && (!article || readers(better))) {
      article = better;
      found = other.results[better.index];
    }
  }
  return S.wikiFirst(results, article, found);
}

/**
 * The web's results. `mix` (All): your pages and notes, in order, one after
 * each web row from the first (a hole skipped); without web results, theirs
 * is the list.
 */
async function webList(container, q, { embedded = false, mix = [] } = {}) {
  if (!embedded) container.replaceChildren(h('div', { class: 'spinner' }));
  const wq = S.webQuery(q);
  const mineOnly = (...rest) => container.replaceChildren(...[...rest, mix.some(Boolean) ? h('ul', { class: 'rows' }, mix.filter(Boolean)) : null].filter(Boolean));
  if (!wq) return mineOnly(status('Nogon Only', 'That query is Nogon syntax only, so the web isn’t searched.'));
  try {
    const data = await api.web(wq, 1, webTime(route().params), 'general', settings.safeSearch);
    // In score order with the same page once, the site the search (or its respelling, if the autocomplete
    // has answered by now) names first: SearXNG's own order groups results by whether they have a picture.
    const auto = await Promise.race([api.autocomplete(wq).catch(() => []), new Promise((r) => setTimeout(() => r([]), 300))]);
    const ordered = S.webOrder(data.results || [], [wq, S.didYouMean(wq, auto)]);
    const results = (await wikipediaFirst(ordered, wq)).filter((r) => typeof r.url === 'string' && /^https?:/.test(r.url));
    // The engines that didn't answer, as the search page says it.
    const health = S.engineHealthLine(S.unansweredEngines(data));
    if (!results.length) return mix.some(Boolean) ? mineOnly(health ? h('p', { class: 'engine-health' }, health) : null) : container.replaceChildren(status('No Web Results', health));
    const list = h('ul', { class: 'rows' });
    const shown = results.slice(0, embedded ? 10 : 30);
    // A web result that's one of your pages is one row: yours, in the web's
    // place, its title opening the website; a repeat of one listed is dropped.
    const pageRows = mix.filter((row) => row && row.dataset.page);
    const fold = S.foldMine(shown.map((r) => r.url), pageRows.map((row) => row.dataset.page));
    for (const { web, mine } of fold.rows) {
      if (mine >= 0) {
        pageRows[mine].dataset.inWeb = 'true';
        list.append(pageRows[mine]);
        continue;
      }
      const r = shown[web];
      const thumb = api.proxiedImage(r.thumbnail || r.thumbnail_src || r.img_src);
      list.append(
        h(
          'li',
          { class: 'row web-row', 'data-url': r.url },
          h('span', { class: 'icon' }, icon('globe')),
          h(
            'a',
            { href: r.url, target: '_blank', rel: 'noopener noreferrer', style: 'text-decoration:none;color:inherit' },
            thumb ? h('img', { class: 'thumb', src: thumb, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }) : null,
            h('div', { class: 'title' }, S.decodeEntities(r.title) || r.url),
            h('div', { class: 'meta' }, h('span', { class: 'domain' }, hostOf(r.url))),
            r.content ? h('div', { class: 'snippet' }, S.decodeEntities(r.content)) : null,
          ),
        ),
      );
    }
    // Yours among them, spread evenly from the first web row to the last.
    spreadMixed(list, mix);
    // Not `null` as a child: replaceChildren writes it out as the text "null"
    // (it showed under All's Web heading).
    container.replaceChildren(...[embedded ? null : answerCard(q), health ? h('p', { class: 'engine-health' }, health) : null, list].filter(Boolean));
    if (!embedded) dropStaleSelection(container);
    markSaved(list, shown.map((r) => r.url));
  } catch (error) {
    mineOnly(status("The Web Search Didn't Answer", '', () => webList(container, q, { embedded, mix })));
  }
}

/**
 * Images, Videos and News: SearXNG's category of each name, searched on purpose (the pill, Return), as the search
 * page's tabs. Their order and filters (S.webChoiceRow, the search page's) sit in the row under the pills, beside the
 * time range, and narrow or reorder what came back in place: the web is never asked again for them (each search
 * counts). A choice is kept in the address (wo, ws, …), so Back and a reload keep it.
 */
async function webTabList(container, q, cat) {
  container.replaceChildren(h('div', { class: 'spinner' }));
  const wq = S.webQuery(q);
  if (!wq) return container.replaceChildren(status('Nogon Only', 'That query is Nogon syntax only, so the web isn’t searched.'));
  // Images' Animated switch (wt=animated): a search of its own, Giphy and Bing's GIFs (S.animatedQuery).
  const animated = cat === 'images' && route().params.get(S.ANIMATED_KEY) === 'animated';
  const again = () => webTabList(container, q, cat);
  let data;
  try {
    data = animated
      ? await api.web(S.animatedQuery(wq), 1, webTime(route().params), cat, settings.safeSearch, S.ANIMATED_ENGINES)
      : await api.web(wq, 1, webTime(route().params), cat, settings.safeSearch);
  } catch (_) {
    return container.replaceChildren(status("The Web Search Didn't Answer", '', again));
  }
  const here = () => {
    const { view, params } = route();
    return view === 'search' && params.get('q') === q && scopeOf(params) === cat && container.isConnected;
  };
  if (!here()) return;
  let results = (data.results || []).filter((r) => typeof r.url === 'string' && /^https?:/.test(r.url));
  // An image is shown only through SearXNG's proxy (as every thumbnail here): one without is left out. Pictures
  // naming the search's "quoted phrases" lead: image engines treat quotes loosely.
  if (cat === 'images') results = S.phrasesFirst(q, results.filter((r) => api.proxiedImage(r.thumbnail_src || r.thumbnail || r.img_src) && (!animated || S.isAnimated(r))));
  const health = S.engineHealthLine(S.unansweredEngines(data));
  if (!results.length) {
    webChoiceMenus(cat, [], S.webChoices(cat, route().params), () => {}, again);
    return container.replaceChildren(status(animated ? 'No Animated Images' : { images: 'No Images', videos: 'No Videos', news: 'No News' }[cat], health));
  }
  const draw = () => {
    if (!here()) return;
    const choices = S.webChoices(cat, route().params);
    const kept = S.webNarrow(cat, results, choices);
    webChoiceMenus(cat, results, choices, draw, again);
    const body = !kept.length
      ? status('Nothing Matches These Filters', 'Clear a filter to see more.')
      : cat === 'images'
        ? h('div', { class: 'image-grid' }, kept.map((r, i) => imageTile(r, () => showImage(kept, i))))
        : h('ul', { class: 'rows' }, kept.map((r) => (cat === 'videos' ? videoRow(r) : newsRow(r))));
    container.replaceChildren(...[health ? h('p', { class: 'engine-health' }, health) : null, body].filter(Boolean));
  };
  draw();
}

/**
 * The tab's order, then its filters in one Filter menu (Size, Shape, Format…, each its own group), after the time
 * range: one line in the list's column, as Sort · Group · Filter. Each choice goes in the address and draws in place.
 */
function webChoiceMenus(cat, results, choices, draw, research) {
  const row = $('list-top').querySelector('.controls');
  if (!row) return;
  row.querySelectorAll('.web-choice').forEach((m) => m.remove());
  const menus = [];
  // Images' Animated switch first: a search of its own (each counts), so it searches again.
  if (cat === 'images') {
    const animated = route().params.get(S.ANIMATED_KEY) === 'animated';
    const pick = (on) => () => {
      if (on === animated) return;
      const { view, params } = route();
      const next = new URLSearchParams(params);
      if (on) next.set(S.ANIMATED_KEY, 'animated');
      else next.delete(S.ANIMATED_KEY);
      history.replaceState(null, '', `#/${view}?${next}`);
      research();
    };
    menus.push(dropMenu(
      h('button', { type: 'button', class: `quiet${animated ? ' active' : ''}`, 'aria-haspopup': 'menu', 'aria-label': 'Type' }, icon('photo'), animated ? 'Animated' : 'All Images'),
      () => [{ text: 'All Images', checked: !animated, pick: pick(false) }, { text: 'Animated', checked: animated, pick: pick(true) }],
    ));
  }
  const choose = (key, value) => {
    const { view, params } = route();
    const next = new URLSearchParams(params);
    if (value) next.set(S.webChoiceKey(key), value);
    else next.delete(S.webChoiceKey(key));
    history.replaceState(null, '', `#/${view}?${next}`);
    draw();
  };
  const items = ({ key, choices: options }) => options.map(([value, text]) => ({ text, checked: value === (choices[key] || ''), pick: () => choose(key, value) }));
  const sets = S.webChoiceRow(cat, results, choices);
  const label = (set) => (set.choices.find(([v]) => v === (choices[set.key] || '')) || set.choices[0])[1].replace(/ · \d+$/, '');
  const order = sets.find((set) => set.key === 'order');
  const filters = sets.filter((set) => set.key !== 'order');
  if (order) {
    menus.push(dropMenu(h('button', { type: 'button', class: `quiet${choices.order ? ' active' : ''}`, 'aria-haspopup': 'menu', 'aria-label': 'Order' }, icon('sort'), label(order)), () => items(order)));
  }
  if (filters.length) {
    const on = filters.filter((set) => choices[set.key]);
    const name = on.length ? on.map(label).join(' · ') : 'Filter';
    menus.push(dropMenu(
      h('button', { type: 'button', class: `quiet${on.length ? ' active' : ''}`, 'aria-haspopup': 'menu', 'aria-label': 'Filter' }, icon('filter'), name),
      () => filters.flatMap((set, i) => [...(i ? ['-'] : []), ...items(set)]),
    ));
  }
  for (const menu of menus) {
    menu.classList.add('web-choice');
    row.append(menu);
  }
}

/** An image result: its thumbnail and title; a tap shows it large. */
function imageTile(r, open) {
  return h(
    'button',
    { type: 'button', class: 'image-tile', title: S.decodeEntities(r.title) || '', onclick: open },
    h('img', { src: api.proxiedImage(r.thumbnail_src || r.thumbnail || r.img_src), alt: '', loading: 'lazy', onerror: (e) => e.target.closest('.image-tile')?.remove() }),
    h('span', { class: 'image-tile-title' }, S.decodeEntities(r.title) || hostOf(r.url)),
  );
}

/**
 * An image shown large, as the search page's viewer: the picture (the full one through the proxy, the thumbnail
 * until it loads), its title, site, size and format, Open Image and Visit Page, and previous and next (the arrow
 * keys and, on a phone, a swipe too). In the middle of a wide window (never the preview column: a picture wants
 * the room), over everything on a phone.
 */
let imageViewer = null;

/**
 * Download: the picture itself through SearXNG's image proxy (the real .gif, not Giphy's page or a video), saved
 * under its title (S.downloadName).
 */
function downloadButton(url, name) {
  const b = h('button', { type: 'button', class: 'link-button' }, 'Download');
  b.addEventListener('click', async () => {
    b.disabled = true;
    b.textContent = 'Downloading…';
    try {
      const href = URL.createObjectURL(await api.imageBlob(url));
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

function showImage(list, at) {
  const r = list[at];
  if (!r) return;
  const thumb = api.proxiedImage(r.thumbnail_src || r.thumbnail || r.img_src);
  const full = api.proxiedImage(r.img_src);
  const img = h('img', { src: thumb || full, alt: S.decodeEntities(r.title) || '' });
  // The picture fills the frame (app.css) up to its own size, so the thumbnail is drawn as large as the full one
  // will be, which then takes its place without a jump: the size SearXNG gives, else the picture's own.
  const fit = (size) => size && ((img.style.maxWidth = `${size.w}px`), (img.style.maxHeight = `${size.h}px`));
  fit(S.imageSize(r));
  if (full && full !== thumb) {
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
  const step = (by) => showImage(list, at + by);
  const facts = [r.source || hostOf(r.url), r.resolution && String(r.resolution).replace(/\s*[x×]\s*/, ' × '), String(r.img_format || '').replace(/^image\//i, '').toUpperCase()].filter(Boolean).join(' · ');
  const original = S.originalImage(r.img_src);
  const view = h(
    'figure',
    { class: 'image-view', tabindex: '-1' },
    h('div', { class: 'image-frame' }, img),
    h(
      'figcaption',
      {},
      r.title ? h('p', { class: 'image-title' }, S.decodeEntities(r.title)) : null,
      facts ? h('p', { class: 'image-facts' }, facts) : null,
      h(
        'p',
        { class: 'image-links' },
        full ? downloadButton(full, S.downloadName(r)) : null,
        original ? h('a', { href: original, target: '_blank', rel: 'noopener noreferrer' }, 'Open Image ›') : null,
        h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Visit Page ›'),
        h(
          'span',
          { class: 'image-step' },
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Previous image', title: 'Previous image', disabled: at <= 0, onclick: () => step(-1) }, '‹'),
          h('span', { class: 'image-count' }, `${at + 1} of ${list.length}`),
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Next image', title: 'Next image', disabled: at >= list.length - 1, onclick: () => step(1) }, '›'),
        ),
      ),
    ),
  );
  imageViewer = { step, close: closeImage };
  let dialog = document.querySelector('dialog.image-dialog');
  if (!dialog) {
    dialog = h('dialog', { class: 'image-dialog', 'aria-label': 'Image' });
    dialog.addEventListener('close', () => (imageViewer = null));
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
    // A sideways swipe steps (the dialog takes every touch: no page scroll under it, no double-tap zoom).
    let from = null;
    dialog.addEventListener('touchstart', (e) => (from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null), { passive: true });
    dialog.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      if (!from || !t || !imageViewer) return;
      const dx = t.clientX - from.x;
      const dy = t.clientY - from.y;
      from = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) imageViewer.step(dx < 0 ? 1 : -1);
    });
    document.body.append(dialog);
  }
  dialog.replaceChildren(iconButton('close', 'Close', closeImage), view);
  dialog.querySelector('.icon-button').classList.add('image-close');
  if (!dialog.open) {
    dialog.showModal();
    // The picture, not ×: a ring on × looked like a pressed button.
    view.focus();
  }
}
function closeImage() {
  imageViewer = null;
  const dialog = document.querySelector('dialog.image-dialog');
  if (dialog?.open) dialog.close();
}
// ← and → while an image is shown (not while typing in a field); Escape closes the dialog itself.
document.addEventListener('keydown', (e) => {
  if (!imageViewer || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    imageViewer.step(e.key === 'ArrowRight' ? 1 : -1);
  }
});

/** A video: its thumbnail with the length over it, the title, the site and date; a tap opens it. */
function videoRow(r) {
  const thumb = api.proxiedImage(r.thumbnail || r.thumbnail_src || r.img_src);
  const length = S.duration(r.length);
  const date = S.shortDate(r.publishedDate);
  return h(
    'li',
    { class: 'row web-row video-row', 'data-url': r.url },
    h('span', { class: 'icon' }, icon('film')),
    h(
      'a',
      { href: r.url, target: '_blank', rel: 'noopener noreferrer', style: 'text-decoration:none;color:inherit' },
      thumb ? h('span', { class: 'video-thumb' }, h('img', { src: thumb, alt: '', loading: 'lazy', onerror: (e) => e.target.parentElement.remove() }), length ? h('span', { class: 'length' }, length) : null) : null,
      h('div', { class: 'title' }, S.decodeEntities(r.title) || r.url),
      h('div', { class: 'meta' }, h('span', { class: 'domain' }, hostOf(r.url)), date ? ` · ${date}` : '', !thumb && length ? ` · ${length}` : ''),
      r.content ? h('div', { class: 'snippet' }, S.decodeEntities(r.content)) : null,
    ),
  );
}

/** A news story: its title, the site and when, the snippet; a tap opens it. */
function newsRow(r) {
  const date = S.shortDate(r.publishedDate);
  return h(
    'li',
    { class: 'row web-row news-row', 'data-url': r.url },
    h('span', { class: 'icon' }, icon('feed')),
    h(
      'a',
      { href: r.url, target: '_blank', rel: 'noopener noreferrer', style: 'text-decoration:none;color:inherit' },
      h('div', { class: 'title' }, S.decodeEntities(r.title) || r.url),
      h('div', { class: 'meta' }, h('span', { class: 'domain' }, hostOf(r.url)), date ? ` · ${date}` : ''),
      r.content ? h('div', { class: 'snippet' }, S.decodeEntities(r.content)) : null,
    ),
  );
}

/**
 * Web results you already have, marked as the search page marks them: the
 * page's label as its chip, or "visited" for one with none (one Hister
 * lookup per batch, S.urlLookupQueries and S.savedLabels). Best effort.
 */
async function markSaved(list, urls) {
  const lookups = S.urlLookupQueries(urls);
  if (!lookups.length) return;
  try {
    const replies = await Promise.all(lookups.map((q) => api.search(q, { limit: 100 }).catch(() => null)));
    const labels = S.savedLabels(replies.flatMap((r) => (r && r.documents) || []));
    for (const row of list.querySelectorAll('.web-row')) {
      const key = S.normalizeURL(row.dataset.url || '');
      if (!labels.has(key)) continue;
      const label = labels.get(key);
      const meta = row.querySelector('.meta');
      if (!meta || meta.querySelector('.saved-chip')) continue;
      meta.prepend(h('span', { class: 'chip saved-chip', style: `--chip: ${label ? chipVar(label) : 'var(--visited)'}`, title: label ? `In your pages, labelled ${label}` : 'In your pages' }, label || 'visited'), ' ');
    }
  } catch (_) {}
}

// --- Preview -----------------------------------------------------------------------

// --- Summarize (docs/ai.md) ------------------------------------------
// Your server's AI, as the apps' ✦: a card above the preview with Copy,
// Regenerate and Close. Web pages only; the server refuses notes too.

let aiOn = false;
let aiAnswers = false;
// Only a build with the companion service (SHIORI_AI=1) asks for it: without
// it every /shiori/ai/ request would be a 404 in the console.
const AI_BUILT = fromBuild('__SHIORI_AI__') === '1';
(AI_BUILT ? api.aiStatus() : Promise.resolve(null)).then((status) => {
  aiOn = !!(status && status.enabled);
  aiAnswers = aiOn && !!status.answer;
  if (aiOn && selected) showPreview(selected);
  // A search already on screen gets its answer row.
  if (aiAnswers && route().view === 'search') render();
});

// --- The AI answer (All and Web): the search page's, as a row at the top ------------
// Your server answers from the web results' snippets; only when opened.

const answers = new Map();

function answerCard(q) {
  const text = S.webQuery(q);
  if (!aiAnswers || !settings.webResults || settings.aiAnswer === false || !text || S.hasBang(q)) return null;
  const body = h('div', { class: 'answer', 'aria-live': 'polite', hidden: true });
  const head = h('button', { type: 'button', class: 'answer-head', 'aria-expanded': 'false' }, h('span', { class: 'chevron-icon' }, icon('chevron')), icon('answer'), 'AI Answer');
  head.addEventListener('click', () => {
    const open = head.getAttribute('aria-expanded') !== 'true';
    head.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    if (open) load(false);
  });
  const draw = (state) => {
    if (state.working) return body.replaceChildren(h('p', { class: 'summary-working' }, h('span', { class: 'spinner small' }), 'Answering…'));
    if (state.error) return body.replaceChildren(h('p', {}, state.error), h('button', { type: 'button', class: 'text-button', onclick: () => load(false) }, 'Try Again'));
    const reply = state.reply;
    const sources = S.citedSources(reply.answer, reply.sources);
    const byNumber = new Map(sources.map((src) => [Number(src.n), src]));
    const line = (t) =>
      h('span', {}, ...S.answerRuns(t).map((run) => {
        if (run.text) return run.text;
        const src = byNumber.get(run.cite);
        return src ? h('sup', { class: 'cite' }, h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer', title: src.title || src.url }, String(run.cite))) : null;
      }));
    const parts = S.summaryParts(reply.answer);
    body.replaceChildren(
      parts.opening ? h('p', {}, line(parts.opening)) : null,
      parts.points.length ? h('ul', {}, ...parts.points.map((p) => h('li', {}, line(p)))) : null,
      sources.length
        ? h('ol', { class: 'answer-sources' }, ...sources.map((src) => h('li', { value: String(src.n) }, h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer' }, S.decodeEntities(src.title) || src.url), ' ', h('span', { class: 'domain' }, hostOf(src.url)))))
        : null,
      h(
        'div',
        { class: 'summary-head' },
        h('span', { class: 'summary-byline' }, `${S.summaryByline(reply)} · from the web results’ snippets`),
        iconButton('copy', 'Copy the answer', () => navigator.clipboard.writeText(reply.answer).then(() => toast('Answer copied')).catch(() => {})),
        iconButton('refresh', 'Answer again', () => load(true)),
      ),
    );
  };
  let loading = false;
  async function load(refresh) {
    if (loading) return;
    if (!refresh && answers.has(text)) return draw({ reply: answers.get(text) });
    loading = true;
    draw({ working: true });
    try {
      const reply = await api.answer(text, refresh);
      answers.set(text, reply);
      draw({ reply });
    } catch (error) {
      draw({ error: S.summaryError(error.status, error.code, error.code ? '' : error.message) });
    } finally {
      loading = false;
    }
  }
  return h('section', { class: 'answer-card' }, head, body);
}
const summaries = new Map();
// Never code: the server's AI isn't on the device (code stays on the device).
const canSummarize = (doc, n) => aiOn && !n && !S.isCodeDoc(doc) && S.summarizable(doc.url, doc.label, [settings.niwaURL, settings.konbiniURL]);

function summaryCard(doc, state) {
  const card = h('section', { class: 'summary', 'aria-live': 'polite' });
  const head = h(
    'div',
    { class: 'summary-head' },
    h('span', { class: 'summary-title' }, icon('summary'), 'Summary'),
    state.reply ? iconButton('copy', 'Copy the summary', () => navigator.clipboard.writeText(state.reply.summary).then(() => toast('Summary copied')).catch(() => {})) : null,
    state.reply ? iconButton('refresh', 'Summarize again', () => summarize(doc, true)) : null,
    iconButton('close', 'Hide the summary', () => {
      summaries.delete(doc.url);
      card.remove();
    }),
  );
  let body;
  if (state.working) {
    body = h('p', { class: 'summary-working' }, h('span', { class: 'spinner small' }), 'Summarizing…');
  } else if (state.reply) {
    const parts = S.summaryParts(state.reply.summary);
    body = h(
      'div',
      {},
      parts.opening ? h('p', {}, parts.opening) : null,
      parts.points.length ? h('ul', {}, ...parts.points.map((p) => h('li', {}, p))) : null,
      h('p', { class: 'summary-byline' }, S.summaryByline(state.reply)),
    );
  } else {
    body = h('div', {}, h('p', {}, state.error), h('button', { type: 'button', class: 'text-button', onclick: () => summarize(doc, false) }, 'Try Again'));
  }
  card.append(head, body);
  return card;
}

/** Shows the summary above the preview, asking the server unless it's at hand. */
async function summarize(doc, refresh) {
  const place = (state) => {
    if (selected?.url !== doc.url) return;
    const pane = $('preview');
    const card = summaryCard(doc, state);
    const old = pane.querySelector('.summary');
    if (old) old.replaceWith(card);
    else pane.prepend(card);
  };
  if (!refresh && summaries.get(doc.url)?.reply) return place(summaries.get(doc.url));
  summaries.set(doc.url, { working: true });
  place({ working: true });
  try {
    const reply = await api.summarize(doc.url, refresh);
    summaries.set(doc.url, { reply });
    place({ reply });
  } catch (error) {
    summaries.delete(doc.url);
    place({ error: S.summaryError(error.status, error.code, error.code ? '' : error.message) });
  }
}

let previewToken = 0;
async function showPreview(doc, { extractor = '' } = {}) {
  const token = ++previewToken;
  const n = note(doc);
  const bar = $('preview-bar');
  const pane = $('preview');
  // Where it opens, as the apps' toolbar: plain symbols in one group, then ⋯.
  const open = (url) => openTab(url);
  const places = n
    ? [
        n.obsidian ? iconButton('note', 'Edit in Obsidian', () => (location.href = n.obsidian)) : null,
        n.niwa ? iconButton('openbook', 'View in Kura', () => open(n.niwa)) : null,
        n.konbini ? iconButton('columns', 'View Card in Konbini', () => open(n.konbini)) : null,
      ]
    : S.isLocalFile(doc.url)
      ? [
          // Hister's copy: the file:// address is the server's.
          iconButton('open', 'Open', () => open(S.localFileURL(location.origin, doc.url))),
          iconButton('search', 'Open in Nogon', () => open(api.histerPageURL(doc.url))),
        ]
      : [
        iconButton('open', 'Open in Browser', () => open(doc.url)),
        iconButton('share', 'Share', () => (navigator.share ? navigator.share({ url: doc.url, title: doc.title }).catch(() => {}) : copy(doc.url))),
        iconButton('search', 'Open in Nogon', () => open(api.histerPageURL(doc.url))),
      ];
  // A code document's repo note in Kura (Repos/<name>.git.md), when there is one.
  const code = S.codeInfo(doc);
  const notePath = code && S.codeNotePath(code.repoName);
  if (notePath) {
    api.kuraNote(notePath, '').then((html) => {
      const url = html && S.readerURL('', settings.niwaURL ? settings.niwaURL.replace(/\/?$/, '/') : '', notePath);
      if (url && token === previewToken) bar.querySelector('.icon-group')?.prepend(iconButton('openbook', 'The Repo’s Note in Kura', () => open(url)));
    }).catch(() => {});
  }
  fill(bar, 
    !wide() ? iconButton('back', 'Back', () => history.back()) : null,
    h('span', { class: 'where' }, n || S.isLocalFile(doc.url) ? doc.title || n?.place || doc.url : doc.domain || hostOf(doc.url)),
    h('div', { class: 'icon-group', role: 'group', 'aria-label': 'Open' }, places),
    canSummarize(doc, n) ? iconButton('summary', 'Summarize this page', () => summarize(doc, false)) : null,
    pageMenu(doc, n),
  );
  pane.replaceChildren(h('div', { class: 'spinner' }));
  try {
    // A note from Kura: its sanitized HTML (a work note's too: Hister never has it); shown, never cached.
    // Notes From Hister: Hister's readable copy, the default vault's notes alone (api.preview refuses any other).
    const p = n && n.path && !notesFromHister() ? { title: doc.title, content: await api.kuraNote(n.path, n.vault || '') } : await api.preview(doc.url, extractor);
    if (token !== previewToken) return;
    const frame = h('iframe', { title: 'Preview', sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' });
    frame.srcdoc = previewHTML(doc, p, n);
    pane.replaceChildren(frame);
    // A summary asked for this page (Summarize, then Show As) stays above it.
    const kept = summaries.get(doc.url);
    if (kept) pane.prepend(summaryCard(doc, kept));
  } catch (error) {
    if (token !== previewToken) return;
    pane.replaceChildren(status("Preview Not Shown", error.message, () => showPreview(doc, { extractor })));
  }
}

function escapeHTML(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function previewHTML(doc, p, n) {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  const images = settings.previewImages ? '* data:' : 'data:';
  const d = p.details || {};
  const stored = d.label || doc.label || '';
  // A note's chip names its vault ("Work vault"), as in the lists.
  const label = stored === 'vault' ? S.vaultChip(doc.url, kuraVaults).text : stored;
  // The label's own colour (the page's tokens don't reach the srcdoc).
  const labelColor = label ? v(`--chip${S.labelChipIndex(label)}`) : '';
  const tags = (d.metadata && Array.isArray(d.metadata.tags) ? d.metadata.tags : []).filter((t) => typeof t === 'string');
  const date = (s) => (s ? new Date(s * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
  // A Kura note's dates are its row's (the preview has none); none, no line.
  const dates = S.previewDates(p, doc, date);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src data:">
<meta name="referrer" content="no-referrer"><base target="_blank">
<style>
:root{color-scheme:${v('color-scheme') || 'dark'}}
body{font-family:-apple-system,system-ui,sans-serif;color:${v('--text')};background:${v('--bg')};margin:0 auto;padding:16px 20px 48px;max-width:56em;line-height:1.55;overflow-wrap:anywhere;font-size:${document.documentElement.style.fontSize || '100%'}}
header{border-bottom:1px solid ${v('--line')};margin-bottom:1.25em;padding-bottom:.75em}
h1{font-size:1.5em;margin:0 0 .3em;line-height:1.25}
.meta{color:${v('--secondary')};font-size:.85em;margin:.2em 0}
a{color:${v('--accent')}} img,video,figure{max-width:100%;height:auto;border-radius:6px}
svg,picture,canvas,iframe,object,embed{max-width:100%;height:auto} figure{margin:1em 0}
pre,code{font-family:ui-monospace,monospace;font-size:.9em;background:${v('--card')};border-radius:6px}pre{padding:12px;overflow-x:auto}
blockquote{margin:1em 0;padding-left:1em;border-left:3px solid ${v('--line')};color:${v('--secondary')}}
table{border-collapse:collapse;display:block;overflow-x:auto;font-size:.875em}td,th{border:1px solid ${v('--line')};padding:4px 6px;overflow-wrap:break-word}
td a,td code,th a,th code{overflow-wrap:anywhere}@media (max-width:480px){table{font-size:.8em}td,th{padding:3px 4px}}
.chip{display:inline-block;margin-top:.5em;padding:1px 9px;border-radius:999px;border:1px solid currentColor;background:transparent;font-size:.8em;color:${labelColor || v('--kept')}}
</style></head><body><header>
<h1>${escapeHTML(p.title || doc.title || (n && n.path ? n.path.replace(/\.md$/, '').split('/').pop() : '') || doc.url)}</h1>
<p class="meta">${escapeHTML(n && n.place ? n.place : doc.domain || hostOf(doc.url))}</p>
${dates ? `<p class="meta">${escapeHTML(dates)}</p>` : ''}
${p.meta && p.meta.author ? `<p class="meta">${escapeHTML(p.meta.author)}</p>` : ''}
${label ? `<span class="chip">${escapeHTML(label)}</span>` : ''}
${tags.length ? `<p class="meta">${tags.map((t) => { const u = S.kuraTagURL(settings.niwaURL, t); return u ? `<a href="${escapeHTML(u)}">#${escapeHTML(t)}</a>` : '#' + escapeHTML(t); }).join(' ')}</p>` : ''}
</header><article>${p.content || ''}</article></body></html>`;
}

function pageMenu(doc, n) {
  const wrap = h('div', { class: 'menu' });
  const listEl = h('div', { class: 'menu-list', hidden: true, role: 'menu' });
  const close = () => (listEl.hidden = true);
  const item = (text, onclick, cls) => h('button', { type: 'button', role: 'menuitem', class: cls, onclick: () => (close(), onclick()) }, text);
  const populate = async () => {
    // As the apps: the places are in the bar; here the rest.
    const items = [];
    // A file is Hister's to keep as it watches it: no label, no delete.
    // Nor a code document: code-import owns it.
    const file = S.isLocalFile(doc.url) || S.isCodeDoc(doc);
    if (!n && !file) items.push(item('Edit Label…', () => labelPicker(doc)));
    if (canSummarize(doc, n)) items.push(item('Summarize', () => summarize(doc, false)));
    items.push(item('Copy Link', () => copy(S.isLocalFile(doc.url) ? S.localFileURL(location.origin, doc.url) : doc.url)));
    // A web page elsewhere, as the apps' menu has it: Archive.org,
    // Archive.is and the build's front ends (never a note, a file or code:
    // a note is Kura's, and archives can't reach a private forge). Links only.
    if (!isNoteDoc(doc, n) && !file) {
      for (const link of S.elsewhereLinks(doc.url, FRONTENDS)) {
        items.push(item(link.name === 'Original' ? `Open Original on ${link.site}` : link.name.startsWith('Archive.') ? `Open on ${link.name}` : `Open in ${link.name}`,
          () => openTab(link.url)));
      }
    }
    // Show As goes here, before Delete, once Hister names the extractors.
    const showAs = h('div', { class: 'show-as', role: 'none' });
    // No Delete for a work note (Hister never has one) or a file.
    fill(listEl, ...items, showAs, ...((n && n.vault) || file ? [] : [h('hr'), item('Delete', () => deleteWithUndo(doc), 'danger')]));
    // Show As is for web pages only: a note's address is never sent to
    // Hister's extractors (a private vault's must never reach Hister at all).
    if (isNoteDoc(doc, n)) return;
    try {
      const names = await api.extractors(doc.url);
      if (names.length > 1) {
        fill(showAs, h('div', { class: 'heading' }, 'Show As'),
          ['Default', ...names].map((name) => item(name, () => showPreview(doc, { extractor: name === 'Default' ? '' : name }))));
      }
    } catch (_) {}
  };
  const button = iconButton('more', 'More actions', (e) => {
    e.stopPropagation();
    listEl.hidden = !listEl.hidden;
    if (!listEl.hidden) populate();
  });
  wrap.append(button, listEl);
  return wrap;
}

// --- Dialogs ---------------------------------------------------------------------

function dialog(title, body) {
  const d = $('dialog');
  d.replaceChildren(h('div', { class: 'dialog-head' }, h('h2', {}, title), iconButton('close', 'Close', () => d.close())), h('div', { class: 'dialog-body' }, body));
  d.showModal();
  // While any dialog is open the page under it holds still (app.css).
  document.documentElement.classList.add('dialog-open');
  d.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) document.documentElement.classList.remove('dialog-open');
  }, { once: true });
  return d;
}

function labelPicker(doc) {
  const current = doc.label || '';
  const pick = async (label) => {
    $('dialog').close();
    try {
      await api.setLabel(doc.url, label);
      doc.label = label;
      toast(label ? `Labelled ${label}` : 'Label removed');
      showPreview(doc);
    } catch (error) {
      toast(error.message);
    }
  };
  const row = (label) =>
    h('li', { class: 'row', role: 'button', tabindex: '0', onclick: () => pick(label) }, label ? chip(label) : h('span', {}, 'No Label'), label === current ? h('span', { 'aria-label': 'Current' }, '✓') : h('span'));
  const body = h('ul', { class: 'rows' }, row(''));
  for (const c of collections) {
    body.append(h('li', { class: 'section-head' }, S.collectionTitle(c.name)));
    for (const label of c.labels) body.append(row(label));
  }
  const grouped = new Set(collections.flatMap((c) => c.labels));
  const other = labels.filter((l) => !grouped.has(l));
  if (other.length) {
    body.append(h('li', { class: 'section-head' }, collections.length ? 'Other Labels' : 'Labels'));
    for (const label of other) body.append(row(label));
  }
  dialog('Label', body);
}

/**
 * Add Page, as the apps' (the iPhone's + tab, the iPad's sidebar, the
 * Mac's File menu): an address and an optional title, saved in Hister
 * through the small-web gateway (POST /smallweb/api/save). Checked here
 * first (api.checkPageURL: http, https, gemini and gopher, no user name,
 * never a note). The gateway answers before it fetches, so a good answer
 * is "Saving…", not "Saved". The share target opens it filled in; only
 * Save sends anything.
 */
function addPage(prefill = {}) {
  if (!SMALLWEB) return;
  const field = (attrs) => h('input', { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...attrs });
  const address = field({ id: 'add-url', type: 'url', inputmode: 'url', placeholder: 'https://example.com/article', autocomplete: 'off', value: prefill.url || '' });
  const title = field({ id: 'add-title', type: 'text', placeholder: 'Optional', autocomplete: 'off', value: prefill.title || '' });
  const message = h('p', { class: 'add-message', role: 'status', 'aria-live': 'polite' });
  const save = h('button', { type: 'submit', class: 'add-save' }, 'Save');
  const say = (text, bad = false) => {
    message.textContent = text;
    message.classList.toggle('bad', bad);
  };
  if ('url' in prefill && !prefill.url) say('No address came with what was shared: paste one here.', true);
  const form = h(
    'form',
    { class: 'add-page', novalidate: true },
    h('div', { class: 'group' },
      h('label', { class: 'item', for: 'add-url' }, h('span', {}, 'Address'), address),
      h('label', { class: 'item', for: 'add-title' }, h('span', {}, 'Title'), title)),
    message,
    h('div', { class: 'add-actions' }, h('button', { type: 'button', class: 'button', onclick: () => $('dialog').close() }, 'Cancel'), save),
  );
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const checked = api.checkPageURL(address.value, { isNote: (url) => isNoteDoc({ url }) });
    if (checked.error) return say(checked.error, true);
    address.value = checked.url;
    save.disabled = true;
    say('Sending…');
    const reply = await api.savePage(checked.url, title.value.trim());
    save.disabled = false;
    if (!reply.ok) return say(reply.message, true);
    $('dialog').close();
    toast(reply.message);
  });
  const d = dialog('Add Page', form);
  // The Add Page tab is the lit one while its sheet is open.
  const tab = document.querySelector('#tabs .add-tab');
  if (tab) {
    tab.setAttribute('aria-expanded', 'true');
    d.addEventListener('close', () => tab.setAttribute('aria-expanded', 'false'), { once: true });
  }
  (prefill.url ? save : address).focus();
}

/**
 * Delete with undo, for dd and the ⋯ menu alike: the row goes at once and
 * a toast offers Undo for 6 s; only then is the page deleted (the dry run
 * still checks it's exactly one). A second delete while one waits sends
 * the first at once; leaving the page sends it too. If the delete fails,
 * the row comes back.
 */
const UNDO_MS = 6000;
let pendingDelete = null;
function removeRows(url) {
  return [...document.querySelectorAll('.row')]
    .filter((r) => r._doc && r._doc.url === url)
    .map((row) => {
      const place = { row, parent: row.parentNode, next: row.nextSibling };
      row.remove();
      return place;
    });
}
function restoreRows(places) {
  for (const { row, parent, next } of places) {
    if (!parent || !parent.isConnected) continue;
    parent.insertBefore(row, next && next.parentNode === parent ? next : null);
  }
}
function deleteWithUndo(doc) {
  if (pendingDelete) commitDelete();
  const title = doc.title || doc.url;
  const places = removeRows(doc.url);
  if (selected && selected.url === doc.url) {
    selected = null;
    if (wide()) $('preview').replaceChildren(status('No Page Selected', 'Select a page to preview it.'));
  }
  if (!wide() && route().view === 'page') history.back();
  const note = h('div', { class: 'toast', role: 'status' },
    h('span', {}, `Deleted “${title}”`),
    h('button', { type: 'button', class: 'toast-action', onclick: undoDelete }, 'Undo'));
  document.body.append(note);
  pendingDelete = { doc, places, note, timer: setTimeout(commitDelete, UNDO_MS) };
}
function undoDelete() {
  const p = pendingDelete;
  if (!p) return;
  pendingDelete = null;
  clearTimeout(p.timer);
  p.note.remove();
  restoreRows(p.places);
}
async function commitDelete({ keepalive = false } = {}) {
  const p = pendingDelete;
  if (!p) return;
  pendingDelete = null;
  clearTimeout(p.timer);
  p.note.remove();
  try {
    await api.deletePage(p.doc.url, { keepalive });
  } catch (error) {
    restoreRows(p.places);
    toast(error.message);
  }
}
addEventListener('pagehide', () => commitDelete({ keepalive: true }));

// --- Settings ------------------------------------------------------------------

/**
 * Settings' pages, the apps' own (SettingsView.Page) less what a browser
 * hasn't: Safari's extension, the server addresses (this host's), the AI
 * providers. Media only where the host routes a service, AI only in a build
 * with the companion.
 */
const SETTINGS_PAGES = [
  ['appearance', 'Appearance', 'palette', 'Theme, mode, text size and background'],
  ['search', 'Search', 'search', 'Pills, the web, Small Web and your notes'],
  ['results', 'Results', 'list', 'How results look and open, and your history'],
  ['media', 'Media', 'music', 'Your libraries and what you played'],
  ['ai', 'AI', 'answer', 'AI Answer'],
  ['feeds', 'Data', 'feed', 'Feeds, RSS reader, export'],
  ['account', 'Account', 'person', 'Signing in, about'],
];
const MEDIA_NAMES = { jellyfin: 'Jellyfin', plex: 'Plex', koito: 'Koito', movary: 'Movary' };
const settingsPages = () => SETTINGS_PAGES.filter(([key]) => (key !== 'media' || S.mediaConfigured(MEDIA)) && (key !== 'ai' || AI_BUILT));

// --- Settings: the house's sheet (vaultkit v0.32) ---------------------------------
// Settings is a sheet over the page, as every Machiya room's: ✕ Cancel, the
// title, ✓ Save. Inside, the apps' index of pages, a page with Back to it.
// Changes preview at once (the look applies; the rest wait), and nothing is
// kept until Save: then this browser's copy, the house's cookies and the
// account, as a change used to be at once. Cancel, Esc, the backdrop, a link
// in it or the page going away put everything back.

/** While the sheet is open: the settings as they were, and what changed. */
let settingsDraft = null;
/** The page the sheet shows (a SETTINGS_PAGES key), or null for the index. */
let settingsPageKey = null;
/** Changes the page shows without a reload; the rest redraw it on Save. */
const SHEET_LOOK = ['theme', 'palette', 'textSize', 'pillRow', 'resultStyle', 'clickOpens'];
/** Changes only a reload applies everywhere (where notes come from). */
const SHEET_RELOAD = ['niwaURL', 'konbiniURL', 'notesSource'];

function openSettings(page = null) {
  const sheet = $('settings-sheet');
  settingsPageKey = settingsPages().some(([key]) => key === page) ? page : null;
  if (sheet.open) return drawSettings({ focusTitle: true });
  settingsDraft = { before: { ...settings }, recents: [...recents], device: deviceTextSize(), keys: new Set(), clearRecents: false, saved: false };
  BG?.begin();
  listSearch = '';
  // Opening Settings asks the account afresh; the state line follows.
  void contactAccount().then(() => {
    const line = sheet.querySelector('.prefs-state');
    if (line) line.textContent = prefsStateLine();
  });
  drawSettings();
  sheet.showModal();
  document.documentElement.classList.add('dialog-open');
  markSettingsOpen(true);
  // The title, not Cancel: a ring on Cancel looked like a pressed button.
  sheet.querySelector('.shead h2').focus();
}

/** The sheet's header and the index or a page; kept open across redraws. */
function drawSettings({ focusTitle = false } = {}) {
  const sheet = $('settings-sheet');
  const pages = settingsPages();
  const shown = pages.find(([key]) => key === settingsPageKey);
  const round = (kind, label, iconName, onclick) =>
    h('button', { type: 'button', class: `sround ${kind}`, 'aria-label': label, title: label, onclick }, icon(iconName));
  const title = h('h2', { id: 'settings-sheet-title', tabindex: '-1' }, shown ? shown[1] : 'Settings');
  const head = h('div', { class: 'shead' },
    round('cancel', 'Cancel', 'close', () => sheet.close()),
    title,
    round('save', 'Save', 'check', () => saveSettings()));
  const open = (key) => {
    settingsPageKey = key;
    drawSettings({ focusTitle: true });
  };
  const body = shown
    ? h('div', { class: 'sbody' },
      h('button', { type: 'button', class: 'settings-back', onclick: () => open(null) }, icon('back'), h('span', {}, 'Settings')),
      h('div', { class: 'settings settings-page', 'data-page': shown[0] }, ...settingsPage(shown[0], shown[1])))
    : h('div', { class: 'sbody' },
      h('div', { class: 'settings' },
        h('div', { class: 'group settings-index' }, pages.map(([key, name, symbol, summary]) =>
          h('button', { type: 'button', class: 'item settings-link', onclick: () => open(key) },
            icon(symbol), h('span', { class: 'settings-link-text' }, h('span', {}, name), h('span', { class: 'settings-summary' }, summary)), icon('chevron'))))));
  sheet.replaceChildren(head, body);
  if (focusTitle) title.focus();
}

/** Save: keep what the sheet changed, as a change on the page would. */
function saveSettings() {
  const draft = settingsDraft;
  if (!draft) return;
  draft.saved = true;
  const changed = [...draft.keys].filter((key) => JSON.stringify(settings[key]) !== JSON.stringify(draft.before[key]));
  writeLocal('shioriAppSettings', settings);
  for (const key of changed) {
    // Theme and text size are the house's too (the other rooms read them).
    const shared = S.houseCookie(key, settings[key], location.hostname, { steps: 'rooms' });
    if (shared) document.cookie = shared;
  }
  if (changed.some((key) => ['theme', 'palette', 'textSize', 'pills'].includes(key) || Object.hasOwn(S.prefsShioriKeys(), key))) soonContact();
  if (draft.clearRecents || settings.searchHistory === false) {
    recents = [];
    writeLocal('shioriAppRecents', recents);
  }
  // The background is kept in this browser before any reload.
  const background = BG ? BG.save() : Promise.resolve();
  $('settings-sheet').close();
  if (changed.some((key) => SHEET_RELOAD.includes(key))) void background.finally(() => location.reload());
  else if (changed.some((key) => !SHEET_LOOK.includes(key))) render();
}

/** Closed without Save (Cancel, Esc, the backdrop, a link, the page going): as it was. */
function revertSettings(draft) {
  settings = { ...draft.before };
  recents = draft.recents;
  if (deviceTextSize() !== draft.device) setDeviceTextSize(draft.device);
  else applyLook();
  void BG?.cancel();
}

/** The Settings tab (a phone) and the sidebar's gear are lit while the sheet is open. */
function markSettingsOpen(on) {
  document.querySelector('#tabs .settings-tab')?.setAttribute('aria-expanded', String(on));
  const gear = document.querySelector('#sidebar .sidebar-gear:not(.sidebar-add)');
  if (gear) gear.setAttribute('aria-current', on ? 'page' : 'false');
}

$('settings-sheet').addEventListener('close', () => {
  const draft = settingsDraft;
  settingsDraft = null;
  if (!document.querySelector('dialog[open]')) document.documentElement.classList.remove('dialog-open');
  markSettingsOpen(false);
  if (draft && !draft.saved) revertSettings(draft);
});
// A tap on the backdrop is Cancel.
$('settings-sheet').addEventListener('click', (event) => {
  if (event.target === $('settings-sheet')) $('settings-sheet').close();
});

/** One page of Settings: its sections, in the apps' order. */
function settingsPage(key, title) {
  // A setting whose dependents show only while it's on redraws the page.
  const redraws = ['webResults', 'smallWebTab'];
  const toggle = (key, title) => {
    const input = h('input', { type: 'checkbox', class: 'switch', 'aria-label': title });
    input.checked = !!settings[key];
    input.addEventListener('change', () => {
      changeSetting(key, input.checked);
      if (redraws.includes(key)) drawSettings();
    });
    return h('label', { class: 'item' }, h('span', {}, title), input);
  };
  const choice = (key, title, options) => {
    const select = h('select', { 'aria-label': title }, options.map(([v, t]) => h('option', { value: String(v), selected: String(settings[key]) === String(v) }, t)));
    select.addEventListener('change', () => changeSetting(key, typeof settings[key] === 'number' ? Number(select.value) : select.value));
    return h('label', { class: 'item' }, h('span', {}, title), select);
  };
  // Notes From: the source in use until one's picked ('' isn't a choice).
  const notesFrom = () => {
    const now = notesFromHister() ? 'hister' : 'kura';
    const select = h('select', { 'aria-label': 'Notes From' }, [['kura', 'Kura'], ['hister', 'Nogon']].map(([v, t]) => h('option', { value: v, selected: now === v }, t)));
    select.addEventListener('change', () => changeSetting('notesSource', select.value));
    return h('label', { class: 'item' }, h('span', {}, 'Notes From'), select);
  };
  const text = (key, title, placeholder, type = 'url') => {
    const input = h('input', { type, value: settings[key] || '', placeholder, 'aria-label': title, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    input.addEventListener('change', () => changeSetting(key, input.value.trim()));
    return h('label', { class: 'item' }, h('span', {}, title), input);
  };
  // Not null as a child: replaceChildren writes it out as the text "null".
  const group = (title, items, foot) => [h('h2', {}, title), h('div', { class: 'group' }, items.filter(Boolean)), foot ? h('p', { class: 'footnote' }, foot) : null].filter(Boolean);
  switch (key) {
    case 'appearance':
      return group('Appearance', [
        choice('palette', 'Theme', Object.entries(S.PALETTES).map(([key, p]) => [key, p.name])),
        choice('theme', 'Mode', [['system', 'System'], ['day', 'Light'], ['night', 'Dark']]),
        // The house's five sizes (the account's text_size, the rooms' steps).
        choice('textSize', 'Text Size', [['xSmall', 'Extra Small'], ['small', 'Small'], ['system', 'Standard'], ['large', 'Large'], ['xLarge', 'Extra Large']]),
        ...deviceSizeRows(),
      ], [
        h('span', {}, 'Follows you when signed in, except This Device’s Size. '),
        h('span', { class: 'prefs-state' }, prefsStateLine()),
      ]).concat(backgroundGroup(group));
    case 'search':
      // Every section the apps' way: its switch first, then its choices.
      return [
        ...pillsGroup(group, choice),
        ...group('Web', [
          toggle('webResults', 'Web Results'),
          settings.webResults ? choice('safeSearch', 'Safe Search', [['off', 'Off'], ['moderate', 'Moderate'], ['strict', 'Strict']]) : null,
        ], 'Safe Search hides adult results where the engine allows it.'),
        ...group('Small Web', [
          toggle('smallWebTab', 'Small Web'),
          settings.smallWebTab ? choice('smallWebOpen', 'Open Results', [['gateway', 'Through the Gateway'], ['direct', 'In a Gemini App']]) : null,
        ], 'Gemini and Gopher, searched when you press Return.'),
        ...group('Notes', [notesFrom(), text('niwaURL', 'Kura', 'https://kura.example/'), text('konbiniURL', 'Konbini', 'https://konbini.example/'), text('obsidianVault', 'Obsidian Vault', 'Your vault’s name', 'text')],
          'Notes open in this Obsidian vault. From Nogon, only your default vault’s notes.'),
      ];
    case 'results':
      return [
        ...group('Results', [
          choice('resultStyle', 'Result Style', [['tint', 'Tint'], ['solid', 'Solid'], ['bar', 'Left Bar'], ['none', 'None']]),
          toggle('foldRepeats', 'Fold Repeated Sites'),
          toggle('searchFilters', 'Search Filters'),
          toggle('relatedByMeaning', 'Related by Meaning'),
        ], 'Related by Meaning lists more of your pages about your search, whatever their words, where Nogon has semantic search.'),
        ...group('Opening', [
          choice('clickOpens', 'Click Opens', [['auto', 'Automatic'], ['original', 'The Original'], ['preview', 'Shiori’s Preview']]),
          toggle('previewImages', 'Images in Previews'),
        ], 'A result’s › opens it the other way.'),
        ...group('History', [
          toggle('searchHistory', 'Recent Searches'),
          h('div', { class: 'item' }, h('button', { type: 'button', class: 'link-button danger', disabled: !recents.length, onclick: (event) => {
            // Cleared on Save, as the rest of the sheet's changes.
            recents = [];
            if (settingsDraft) settingsDraft.clearRecents = true;
            else writeLocal('shioriAppRecents', recents);
            event.currentTarget.disabled = true;
          } }, 'Clear Recent Searches')),
          toggle('rememberOpened', 'Remember What You Open'),
          toggle('showOpened', 'Show Opened'),
          webSaveOffered ? toggle('saveOpenedWeb', 'Save Web Results You Open') : null,
        ], webSaveOffered
          ? 'Remember What You Open puts what you open first next time. Save Web Results You Open adds them to Nogon.'
          : 'Remember What You Open puts what you open first next time.'),
      ];
    case 'media':
      return group('Media', Object.entries(MEDIA).map(([name, service]) =>
        h('div', { class: 'item' }, h('span', {}, MEDIA_NAMES[name] || name),
          h('a', { class: 'link-button', href: S.linkHref(service.link), target: '_blank', rel: 'noopener noreferrer' }, `Open ${MEDIA_NAMES[name] || name}`))),
      'Set up on this host. Shiori only reads them, searched when you press Return.');
    case 'ai':
      return group('AI', [settings.webResults ? toggle('aiAnswer', 'AI Answer') : h('div', { class: 'item' }, h('span', {}, 'AI Answer'), h('span', { class: 'value' }, 'Needs Web Results'))],
        'An answer from the web results, asked only when you open it.');
    case 'feeds':
      return feedsGroup(group, text);
    case 'account':
      return [
        accountGroup(group),
        ...group('About', [
          h('div', { class: 'item' }, h('span', {}, 'Saving Pages'), h('span', { class: 'value' },
            SMALLWEB ? 'Add Page, or share a link to Shiori (installed from Chrome or Edge). Safari’s extension is in the Shiori app.' : 'Safari’s extension, the share sheet and Shortcuts are in the Shiori app.')),
          statusURL ? h('div', { class: 'item' }, h('span', {}, 'Server'), statusLink()) : null,
          // The source (AGPL-3.0 section 13), only when the build names it.
          SOURCE_URL ? h('div', { class: 'item' }, h('span', {}, 'Source'), h('a', { href: SOURCE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'View the Source')) : null,
          SOURCE_URL ? h('div', { class: 'item' }, h('span', {}, 'License'), h('span', { class: 'value' }, S.LICENSE)) : null,
        ], S.installHint(navigator.userAgent, navigator.maxTouchPoints, matchMedia('(display-mode: standalone)').matches)),
      ];
    default:
      return [];
  }
}

/**
 * Settings → Account, after Shiori's own (the house's order): who Hister
 * says is signed in on this browser (S.histerAccount from /api/profile),
 * with Sign Out (the helper's sessions page: its sign-out takes only its
 * own origin's posts), or Sign In when signed out; then whether Kura knows
 * you (machiyaRow). Hister's rows only while Hister has users; nothing at
 * all with neither.
 */
function accountGroup(group) {
  const box = h('div', {});
  // Kura's own sign-in only where the rooms use Machiya's identity file:
  // with Hister's users the one Hister sign-in covers them (machiyaRow).
  let machiya = null;
  let histerRows = [];
  let histerSignedIn = false;
  const foot = () => [
    histerSignedIn ? 'Sign Out signs you out of every room; Sessions… signs out another device.' : '',
    machiya && !histerRows.length ? 'Signing in to Kura and out happens on Kura’s own pages.' : '',
  ].filter(Boolean).join(' ');
  const draw = () => {
    const rows = [...histerRows, histerRows.length ? null : machiya].filter(Boolean);
    box.hidden = !rows.length;
    box.replaceChildren(...(rows.length ? group('Account', rows, foot()) : []));
  };
  draw();
  const sessions = S.histerSessionsURL(ROOMS_STAMP, location.origin);
  const signIn = S.histerSignInURL(ROOMS_STAMP, location.origin, location.href);
  void api.profile().then(({ status, json }) => {
    const account = S.histerAccount(status, json);
    if (account.state === 'none') return;
    // Sign Out posts to the helper on this host (it ends the session here
    // and in every room); Sessions… is its page for every device's.
    const signOut = h('form', { method: 'post', action: '/machiya/signout', class: 'sign-out' },
      h('button', { type: 'submit', class: 'link-button' }, 'Sign Out'));
    histerSignedIn = account.state === 'in';
    histerRows = histerSignedIn
      ? [h('div', { class: 'item' }, h('span', {}, 'Signed in as ', h('strong', {}, account.name)), signOut),
        sessions ? h('div', { class: 'item' }, h('span', {}, 'Other Devices'), h('a', { class: 'link-button', href: sessions }, 'Sessions…')) : null]
      : [h('div', { class: 'item' }, h('span', {}, 'Not signed in'), signIn ? h('a', { class: 'link-button', href: signIn }, 'Sign In') : null)];
    draw();
  });
  if (settings.niwaURL) {
    void loadKuraStatus().then(() => {
      machiya = machiyaRow();
      draw();
    });
  }
  return box;
}

/** Settings → Appearance → Background: a scene, the rain, your picture or video (backgrounds.js; this browser's own). */
function backgroundGroup(group) {
  if (!BG) return [];
  const rows = BG.rows({
    buttonClass: 'link-button',
    frost: ['Frosted Sidebar', 'Frosted List'],
    redraw: () => settingsDraft && settingsPageKey === 'appearance' && drawSettings(),
    row: (label, control, id, extra) =>
      h('div', { class: `item${extra ? ` ${extra}` : ''}` }, id ? h('label', { for: id }, label) : h('span', {}, label), control),
  });
  const items = rows.filter((r) => r.classList.contains('item'));
  return [
    ...group('Background', items, 'Your picture or video stays in this browser. Frosted shows more of it, with softer text.'),
    ...rows.filter((r) => !r.classList.contains('item')),
  ];
}

/** Settings' state line for Appearance (the contract's). */
function prefsStateLine() {
  return {
    local: 'These stay in this browser.',
    synced: 'Signed in: these follow you.',
    signedOut: 'Sign in (Settings → Account) and these follow you; until then they stay in this browser.',
    unavailable: 'Sign-in is unavailable right now: these stay in this browser, and go once it answers.',
  }[prefsState] || 'Checking…';
}

/** Settings → Appearance → Use This Device's Size: this browser's own text size over the shared one. */
function deviceSizeRows() {
  const own = deviceTextSize();
  const sizes = [['xsmall', 'Extra Small'], ['small', 'Small'], ['standard', 'Standard'], ['large', 'Large'], ['xlarge', 'Extra Large']];
  const toggle = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Use This Device’s Size' });
  toggle.checked = !!own;
  const house = own ? S.houseValue('textSize', own, 'rooms') : '';
  const select = h('select', { 'aria-label': 'This Device’s Size', hidden: !own }, sizes.map(([v, t]) => h('option', { value: v, selected: v === house }, t)));
  toggle.addEventListener('change', () => {
    setDeviceTextSize(toggle.checked ? S.houseValue('textSize', settings.textSize, 'rooms') || 'standard' : '');
    drawSettings();
  });
  select.addEventListener('change', () => setDeviceTextSize(select.value));
  return [
    h('label', { class: 'item' }, h('span', {}, 'Use This Device’s Size'), toggle),
    own ? h('label', { class: 'item' }, h('span', {}, 'This Device’s Size'), select) : null,
  ];
}

/** Settings → Pills: their order, and which show (S.pillEditor), redrawn in place. */
function pillsGroup(group, choice) {
  const items = S.PILLS.filter(([key]) => !['images', 'videos', 'news'].includes(key) && (key !== 'files' || hasLocalFiles));
  // The editor opens in place from one row ("10 of 12 Shown"): twelve rows of
  // arrows and switches made the group the longest in Settings.
  const box = h('div', { class: 'pill-editor-box', hidden: true });
  const shown = () => items.filter(([key]) => !(settings.pills || []).includes('-' + key)).length;
  const summary = h('span', { class: 'value' });
  const opener = h('button', { type: 'button', class: 'item pills-open', 'aria-expanded': 'false' }, h('span', {}, 'Pills'), summary);
  const draw = (focus) => {
    summary.textContent = `${shown()} of ${items.length} Shown ${box.hidden ? '›' : '⌄'}`;
    box.replaceChildren(S.pillEditor(items, settings.pills, (next, control) => {
      changeSetting('pills', next);
      draw(control);
    }, { rowClass: 'item' }));
    if (focus) {
      const again = [...box.querySelectorAll('[aria-label]')].find((n) => n.getAttribute('aria-label') === focus);
      (again && !again.disabled ? again : box.querySelector('.switch'))?.focus();
    }
  };
  opener.addEventListener('click', () => {
    box.hidden = !box.hidden;
    opener.setAttribute('aria-expanded', String(!box.hidden));
    draw();
  });
  draw();
  return group('Pills', [choice('pillRow', 'Pill Row', [['auto', 'Automatic'], ['scroll', 'One Row']]), opener, box],
    'Automatic wraps to a second row; One Row scrolls sideways.');
}

/**
 * Settings → Account → Machiya, as the apps' Sign in to Machiya: whether
 * Kura knows you (its /api/prefs answering 200 or 401), with Sign In
 * (Kura's /signin) or Sign Out (Kura's Settings: its sign-out is a form
 * on Kura's own origin, which this host doesn't pass). Asked afresh each
 * time Settings opens (loadKuraStatus first). Only where the rooms use
 * Machiya's identity file: none when Kura asks nothing (404), didn't
 * answer, or names Hister's sign-in in its 401 (Account's own rows).
 */
function machiyaRow() {
  const { status, helperSignIn } = kuraAccount;
  if (!settings.niwaURL || !(status === 200 || (status === 401 && !helperSignIn))) return null;
  const own = S.machiyaSignInURL(settings.niwaURL);
  const link = (href, text) => (href ? h('a', { class: 'link-button', href }, text) : null);
  const [text, a] = status === 200
    ? ['Signed in', link(own && own.replace(/signin$/, 'settings'), 'Sign Out…')]
    : ['Not signed in', link(S.roomSignInURL(false, settings.niwaURL, ROOMS_STAMP, location.origin, location.href), 'Sign In')];
  return h('div', { class: 'item' }, h('span', {}, 'Machiya'), h('span', { class: 'machiya-account' }, h('span', { class: 'machiya-state' }, text), h('span', {}, a)));
}

/**
 * Settings → Feeds & Export: Export & Feed for the list last on screen (as
 * iOS; File on the Mac), then where the RSS reader is.
 */
function feedsGroup(group, text) {
  const list = shownList;
  const items = [];
  if (list && list.query) {
    for (const [format, name] of [['json', 'JSON'], ['csv', 'CSV'], ['rss', 'RSS']]) {
      const button = h('button', { type: 'button', class: 'link-button' }, `Export as ${name}…`);
      button.addEventListener('click', async () => {
        button.disabled = true;
        button.textContent = 'Exporting…';
        try {
          const pages = await allResults(list);
          const data = S.exportData(pages, format, list.title, list.feed || '');
          const type = { json: 'application/json', csv: 'text/csv', rss: 'application/rss+xml' }[format];
          const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: S.exportFileName(list.title, format) });
          document.body.append(a);
          a.click();
          setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
        } catch (error) {
          toast(error.message || "Couldn't export");
        } finally {
          button.disabled = false;
          button.textContent = `Export as ${name}…`;
        }
      });
      items.push(h('div', { class: 'item' }, button));
    }
  }
  if (list && list.feed) {
    items.push(h('div', { class: 'item' }, h('button', { type: 'button', class: 'link-button', onclick: () => copy(list.feed) }, 'Copy Feed Link')));
    const subscribe = S.readerSubscribeURL(settings.newsBlurURL, list.feed);
    if (subscribe) items.push(h('div', { class: 'item' }, h('a', { class: 'link-button', href: subscribe, target: '_blank', rel: 'noopener' }, 'Subscribe in RSS Reader')));
  }
  items.push(text('newsBlurURL', 'RSS Reader', 'https://reader.example/?url=%s'));
  return group('Feeds & Export', items, [
    list ? `For ${list.title}: the whole list, up to 1,000.` : '',
    'In the reader’s address, %s marks the feed.',
  ].filter(Boolean).join(' '));
}

/** The whole list, page after page, up to 1,000 (as the app's export). */
async function allResults(list) {
  const out = [];
  const seen = new Set();
  let key = '';
  do {
    // A notes list's from Kura; any other from Hister (pages only, All too).
    const reply = await (list.source === 'notes' ? notesList : api.search)(list.query, { sort: list.sort || '', pageKey: key, limit: 100 });
    for (const d of reply.documents) {
      // No private vault's note leaves the device in an export.
      if (seen.has(d.url) || S.isPrivateNote(d.url)) continue;
      seen.add(d.url);
      const text = new DOMParser().parseFromString(`<div>${d.text || ''}</div>`, 'text/html').body.textContent || '';
      out.push({ url: d.url, title: d.title || '', domain: d.domain || hostOf(d.url), label: d.label || '', added: d.added, updated: d.updated || d.added, text: text.trim() });
    }
    key = reply.next;
  } while (key && out.length < 1000);
  return out.slice(0, 1000);
}

// A shortcut's focus leaves the caret at the end, as a click does: the
// field never selects its text by itself.
function caretToEnd(input) {
  input.focus();
  const n = input.value.length;
  input.setSelectionRange(n, n);
}

// --- Search field: at the top of the Library, as in the apps ---------------------

// One field, made once, so typing keeps its focus while the list redraws.
const searchInput = h('input', { type: 'search', placeholder: 'Search All', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-label': 'Search' });
let liveTimer = 0;
function searchTo(text, { record = false } = {}) {
  const q = text.trim();
  const { view, params } = route();
  const s = scopeOf(params);
  if (!q) return view === 'search' && go('library', { s }, { replace: true });
  if (record) recordSearch(q);
  // While typing, one history entry for the whole search. Only a search
  // run on purpose (Return, the magnifier) asks the web (w=1): each web
  // search counts (a paid search API would charge it), so live typing
  // searches your pages and notes alone. Frugal, as AI is.
  go('search', { q, s, ...(record ? { w: '1' } : {}) }, { replace: view === 'search' });
}

// No suggestions under the field (as in the apps): recent searches are in the sidebar. Instead, type-ahead: the rest
// of a recent search, or of the web's autocomplete, grey after the caret;
// Tab or → takes it, and so does a tap on it (no Tab on a phone). Nothing
// after a delete, so it never fights a correction.
const ghostTyped = h('span', { class: 'typed' });
const ghostRest = h('span', { class: 'rest', title: 'Tab to complete' });
const ghost = h('div', { class: 'ghost', 'aria-hidden': 'true', hidden: true }, ghostTyped, ghostRest);
let ghostText = '';
let webCompletions = { q: '', list: [] };
let completeTimer = 0;
let completeToken = 0;
function showGhost(rest) {
  ghostText = rest;
  ghost.hidden = !rest;
  if (!rest) return;
  // The same box and type as the field, so the grey lines up with the text.
  const css = getComputedStyle(searchInput);
  for (const p of ['font', 'letterSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'borderLeftWidth', 'borderTopWidth', 'textIndent']) ghost.style[p] = css[p];
  ghost.style.borderStyle = 'solid';
  ghost.style.borderColor = 'transparent';
  // One line box exactly the field's content height: the field centres its
  // text in that box, and so does a line of that height. Centring the
  // overlay with flexbox left the grey a pixel high.
  const content = searchInput.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  ghost.style.lineHeight = `${content}px`;
  ghostTyped.textContent = searchInput.value;
  ghostRest.textContent = rest;
}
function updateGhost(fetch = true) {
  const v = searchInput.value;
  const atEnd = searchInput.selectionStart === v.length && searchInput.selectionEnd === v.length;
  if (document.activeElement !== searchInput || !atEnd || searchInput.scrollLeft > 0) return showGhost('');
  const fits = webCompletions.q && v.toLowerCase().startsWith(webCompletions.q.toLowerCase());
  showGhost(S.typeAhead(v, [...(settings.searchHistory === false ? [] : recents), ...(fits ? webCompletions.list : [])]));
  clearTimeout(completeTimer);
  if (!fetch || !settings.webResults || v.trim().length < 2) return;
  completeTimer = setTimeout(async () => {
    const token = ++completeToken;
    const list = await api.autocomplete(v);
    if (token !== completeToken || searchInput.value !== v) return;
    webCompletions = { q: v, list };
    updateGhost(false);
  }, 150);
}
function acceptGhost() {
  if (!ghostText) return false;
  searchInput.value += ghostText;
  showGhost('');
  searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
  searchInput.dispatchEvent(new Event('input'));
  return true;
}
ghostRest.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  acceptGhost();
});
searchInput.addEventListener('keydown', (e) => {
  if (!ghostText) return;
  const atEnd = searchInput.selectionStart === searchInput.value.length;
  if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'ArrowRight' && atEnd && !e.shiftKey && !e.metaKey && !e.altKey)) {
    e.preventDefault();
    acceptGhost();
  } else if (e.key === 'Escape') {
    showGhost('');
  }
});
searchInput.addEventListener('blur', () => showGhost(''));
searchInput.addEventListener('input', (e) => {
  if (e.inputType && e.inputType.startsWith('delete')) showGhost('');
  else updateGhost();
});
searchInput.addEventListener('input', () => {
  clearTimeout(liveTimer);
  const q = searchInput.value.trim();
  if (!q) return searchTo('');
  // No search while typing (the user's call): Enter or the magnifier runs
  // it, and the field keeps the keyboard meanwhile. Clearing it is at once.
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  clearTimeout(liveTimer);
  searchTo(searchInput.value, { record: true });
});
// The X and, on a phone, the magnifier (submits, as Return does).
const searchButtons = S.fieldButtons(searchInput, () => {
  clearTimeout(liveTimer);
  searchTo(searchInput.value, { record: true });
});
$('search-top').append(h('div', { class: 'searchfield' }, searchInput, ghost, ...searchButtons));

// --- Chrome: sidebar and tabs ----------------------------------------------------

/** Your server's status page, if the build was given one (a meta tag). */
const statusURL = document.querySelector('meta[name="shiori-status"]')?.content || '';
const statusLink = () =>
  statusURL ? h('a', { class: 'status-link', href: statusURL, target: '_blank', rel: 'noopener' }, 'Status') : null;

/** The current search unless it's already recent, then the recent ones: five at most. */
function sidebarSearches(current) {
  const list = settings.searchHistory === false ? [] : [...recents];
  if (current && !list.some((r) => r.toLowerCase() === current.toLowerCase())) list.unshift(current);
  return list.slice(0, 5);
}

function sidebar(current) {
  const nav = $('sidebar');
  const item = (text, view, params, iconName, active, color) =>
    h(
      'button',
      { type: 'button', 'aria-current': active ? 'page' : undefined, onclick: () => go(view, params) },
      h('span', { class: 'nav-icon' }, color ? h('span', { class: 'dot', style: `--chip:${color}` }) : iconName ? icon(iconName) : null),
      text,
    );
  const { view, params } = current;
  const q = params.get('q');
  // Settings is a gear beside Library, as the Mac app's sidebar has it;
  // the list's own bar then holds nothing, and the search field sits at
  // the top of the column.
  const gear = h('button', { type: 'button', class: 'sidebar-gear', 'aria-label': 'Settings', title: 'Settings',
    'aria-current': $('settings-sheet').open ? 'page' : undefined, onclick: () => openSettings() }, icon('gear'));
  // Add Page beside them, as the iPad app's + on its sidebar.
  const add = SMALLWEB ? h('button', { type: 'button', class: 'sidebar-gear sidebar-add', 'aria-label': 'Add Page', title: 'Add Page', onclick: () => addPage() }, icon('plus')) : null;
  fill(nav, 
    // The Machiya rooms' switcher before the gear.
    h('div', { class: 'sidebar-top' }, item('Library', 'library', {}, 'library', view === 'library'), add, S.roomsSwitcher(ROOMS, 'shiori', { settings: ROOMS_SETTINGS }), gear),
    // The search on screen, then the recent ones, five in all, as the Mac's
    // sidebar has them: the history, now there's no list under the field.
    ...sidebarSearches(view === 'search' ? q : null).map((text) =>
      item(text, 'search', { q: text, s: params.get('s') || 'all', w: '1' }, 'search', view === 'search' && q === text)),
    Object.keys(aliases).length ? h('h2', {}, 'Collections') : null,
    ...Object.keys(aliases).sort().map((a) => {
      const row = item(S.collectionTitle(a), 'list', { q: a, t: S.collectionTitle(a) }, S.collectionIcon(a), view === 'list' && q === a);
      // The collection's colour, as a label's dot has its own.
      row.dataset.tint = chipVar(a);
      return row;
    }),
    labels.length ? h('h2', {}, 'Labels') : null,
    ...labels.map((l) => item(l, 'list', { q: `label:${l}`, t: l }, null, view === 'list' && q === `label:${l}`, chipVar(l))),
    // A rule above the status link, not an empty heading.
    statusURL ? h('div', { class: 'sidebar-rule', role: 'separator' }) : null,
    statusLink(),
  );
  // Not the rooms' glyphs: they wear their room's colour (app.css).
  nav.querySelectorAll('svg').forEach((s) => {
    if (s.closest('.rooms')) return;
    const tint = s.closest('button')?.dataset.tint;
    s.setAttribute('style', `width:18px;height:18px;stroke:${tint || 'currentColor'};fill:none;stroke-width:1.7`);
  });
}

function tabs(view) {
  const tab = (name, title, iconName, target) =>
    h('button', { type: 'button', 'aria-current': view === target || (target === 'labels' && view === 'list') ? 'page' : undefined, onclick: () => go(target) }, icon(iconName), h('span', {}, title));
  // As the iPhone app's Library · Labels · + (Add Page, with the
  // small-web gateway) · Settings, then the Machiya rooms, a sheet.
  // Settings is a tab, not a gear in a title row: the tabs' own views have
  // none.
  const add = SMALLWEB ? h('button', { type: 'button', class: 'add-tab', 'aria-expanded': 'false', onclick: () => addPage() }, icon('plus'), h('span', {}, 'Add Page')) : null;
  // The rooms' tab-bar menu: it opens above the tab, as theirs does.
  const rooms = S.roomsSwitcher(ROOMS, 'shiori', { tab: true, settings: ROOMS_SETTINGS });
  // Settings is a sheet: its tab is lit while the sheet is open.
  const settingsTab = h('button', { type: 'button', class: 'settings-tab', 'aria-expanded': String($('settings-sheet').open), onclick: () => openSettings() }, icon('gear'), h('span', {}, 'Settings'));
  fill($('tabs'), tab('library', 'Library', 'library', 'library'), tab('labels', 'Labels', 'tag', 'labels'), add,
    settingsTab, rooms);
  $('tabs').querySelector('button').setAttribute('aria-current', view === 'library' || view === 'search' ? 'page' : 'false');
}

// --- Render ------------------------------------------------------------------------

function render() {
  const current = route();
  // #/settings opens the sheet over the Library (a bookmark, the Rooms menu's link).
  if (current.view === 'settings') {
    const page = current.params.get('p');
    history.replaceState(null, '', '#/');
    render();
    return openSettings(page);
  }
  const { view, params } = current;
  if (view === 'page') {
    // A narrow screen: the page in place of the list.
    document.body.classList.add('phone-preview');
    const url = params.get('url') || '';
    // Only the address (a reload, a link): a note's is known by it, so it
    // previews from Kura as from a list, never from Hister.
    const doc = lastPage && lastPage.url === url ? lastPage : { url, title: '', domain: hostOf(url), ...(isNoteDoc({ url }) ? { label: 'vault' } : {}) };
    showPreview(doc);
    return;
  }
  document.body.classList.remove('phone-preview');
  // Only a Web or Small Web search turns pull to refresh off (viewSearch).
  $('list').removeAttribute('data-no-pull');
  $('search-top').hidden = !(view === 'library' || view === 'search');
  const q = view === 'search' ? params.get('q') || '' : '';
  if (document.activeElement !== searchInput) searchInput.value = q;
  sidebar(current);
  tabs(view);
  if (view === 'labels') viewLabels();
  else if (view === 'list') viewList(params);
  else if (view === 'search') viewSearch(params);
  else viewLibrary(params);
  if (wide() && !selected) $('preview').replaceChildren(status('No Page Selected', 'Select a page to preview it.'));
}

// --- vi keys (the apps and the search page have the same set) -------------------
// j/k move through the list (beside the pane, the page previews as it's
// reached, as the Mac's selection does), h/l through the pills, Enter/o
// opens (a note in Obsidian), p previews, gg/G top and bottom, / the
// search field, Esc backs out, y copies the link, e edits the label, dd
// deletes (with Undo), ? lists them. Never while typing in a field, with a
// dialog open, or with Meta/Ctrl/Alt held (S.vimKey decides).
const keyboard = (() => {
  let state = {};
  let current = null;
  let help = null;
  const inField = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  const rows = () => [...document.querySelectorAll('#list .row')].filter((r) => r.offsetParent !== null);
  const docOf = (row) => row && row._doc;
  const hrefOf = (row) => {
    const doc = docOf(row);
    if (!doc) return row.querySelector('a[href]')?.href || '';
    return S.isLocalFile(doc.url) ? S.localFileURL(location.origin, doc.url) : doc.url;
  };
  function mark(row) {
    if (current) current.classList.remove('kbd-current');
    current = row || null;
    if (!current) return;
    current.classList.add('kbd-current');
    current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const doc = docOf(current);
    // Beside the pane, reaching a page previews it (not an "open").
    if (doc && wide()) {
      selected = doc;
      document.querySelectorAll('.row[aria-selected="true"]').forEach((r) => r.setAttribute('aria-selected', 'false'));
      current.setAttribute('aria-selected', 'true');
      showPreview(doc);
    }
  }
  function move(step) {
    const list = rows();
    if (!list.length) return;
    const at = list.indexOf(current);
    if (at < 0) return mark(step > 0 ? list[0] : list[list.length - 1]);
    mark(list[Math.max(0, Math.min(list.length - 1, at + step))]);
  }
  function pill(step) {
    const pills = [...document.querySelectorAll('#list-top .segments button')];
    const at = pills.findIndex((b) => b.getAttribute('aria-pressed') === 'true');
    const next = pills[at + step];
    if (at >= 0 && next) next.click();
  }
  function open(row) {
    const doc = docOf(row);
    if (!doc) {
      const url = hrefOf(row);
      if (url) openTab(url);
      return;
    }
    openInApp(doc);
  }
  const KEYS = [
    ['j / k', 'Next / previous result'], ['h / l', 'Previous / next pill'], ['Enter, o', 'Open the result'],
    ['p', 'Preview it'], ['gg / G', 'First / last result'], ['/, ⌘K', 'Search'], ['Esc', 'Leave the field, close the preview'],
    ['y', 'Copy the link'], ['e', 'Edit the label'], ['dd', 'Delete (with Undo)'], ['?', 'These keys'],
  ];
  function toggleHelp() {
    if (help) {
      help.remove();
      help = null;
      return;
    }
    help = h(
      'div',
      { class: 'kbd-help', role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Keyboard shortcuts' },
      h('h2', {}, 'Keyboard'),
      h('dl', {}, KEYS.flatMap(([k, what]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, what)])),
    );
    document.body.append(help);
  }
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const typing = inField(event.target);
    const r = S.vimKey(state, {
      key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey,
      altKey: event.altKey, inField: typing, now: Date.now(),
    });
    state = r.state;
    if (!r.action) return;
    // Enter on a focused link, button or row is that element's own.
    if (event.key === 'Enter' && event.target.closest && event.target.closest('a[href], button, .row')) return;
    const row = current && current.isConnected ? current : null;
    const doc = docOf(row);
    switch (r.action) {
      case 'next': move(1); break;
      case 'prev': move(-1); break;
      case 'tabPrev': pill(-1); break;
      case 'tabNext': pill(1); break;
      case 'top': { const l = rows(); if (l.length) mark(l[0]); break; }
      case 'bottom': { const l = rows(); if (l.length) mark(l[l.length - 1]); break; }
      case 'open': if (!row) return; open(row); break;
      case 'preview': if (!row) return; if (doc) openDoc(doc, row); else open(row); break;
      case 'copy': if (!row || !hrefOf(row)) return; copy(hrefOf(row)); break;
      case 'label':
        if (!doc) return;
        if (note(doc) || doc.label === 'vault') toast('Notes keep their label');
        else if (S.isLocalFile(doc.url)) toast('Files keep their label');
        else if (S.isCodeDoc(doc)) toast('Code is kept as its forge has it');
        else labelPicker(doc);
        break;
      case 'delete': if (!doc || S.isLocalFile(doc.url) || S.isCodeDoc(doc)) return; mark(null); deleteWithUndo(doc); break;
      case 'focusSearch':
        // From a view without the field (Settings, Labels), back to the Library's.
        if ($('search-top').hidden) go('library');
        caretToEnd(searchInput);
        break;
      case 'help': toggleHelp(); break;
      case 'escape':
        if (help) toggleHelp();
        else if (typing) event.target.blur();
        else if (document.body.classList.contains('phone-preview')) history.back();
        else if (wide() && selected) {
          selected = null;
          document.querySelectorAll('.row[aria-selected="true"]').forEach((x) => x.setAttribute('aria-selected', 'false'));
          $('preview').replaceChildren(status('No Page Selected', 'Select a page to preview it.'));
        } else mark(null);
        break;
      default: return;
    }
    event.preventDefault();
  });
  return { mark };
})();

$('back').replaceChildren(icon('back'));
$('back').addEventListener('click', () => history.back());

applyLook();
// The background (Settings → Appearance → Background, this browser's own): its signs name the pills on show.
const BG = globalThis.ShioriBackgrounds;
BG?.init({ words: () => scopes().map(([, name]) => name) });
/**
 * The bars over the list (title, search field, pills, Sort · Group · Filter)
 * are frosted and the list scrolls under them (app.css): its top padding
 * follows their height, here, as they change or hide.
 */
function watchBars() {
  const column = $('list-column');
  const bars = [...column.children].filter((el) => el.id !== 'list');
  const update = () => {
    const top = column.getBoundingClientRect().top;
    const bottom = Math.max(0, ...bars.filter((el) => el.offsetParent).map((el) => el.getBoundingClientRect().bottom - top));
    column.style.setProperty('--bars', `${bottom}px`);
  };
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(update);
    for (const el of bars) observer.observe(el);
  }
  update();
}

// The share target (manifest.webmanifest's share_target): /?url=&title=&text=
// opens Add Page filled in, from a cold start too (sw.js serves / for any
// query). The query goes at once, so a reload or Back never shares again.
const shared = api.sharedPage(new URLSearchParams(location.search));
if (shared) history.replaceState(null, '', '/' + location.hash);

watchBars();
render();
if (shared) addPage(shared);
// Kura's vaults also say which are shared (S.useVaults): read again when
// the app comes back after a while, so a vault made private again counts.
// Until they answer, every vault but the default is private.
let vaultsAt = 0;
const loadVaults = () => {
  vaultsAt = Date.now();
  // No Kura set up (notes from Hister): nothing to ask, and with no answer
  // every vault but the default stays private.
  if (!settings.niwaURL) {
    kuraVaults = [];
    return Promise.resolve();
  }
  // api.kuraVaults passes them to S.useVaults.
  return api.kuraVaults().then((v) => {
    kuraVaults = v;
  });
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - vaultsAt > 10 * 60_000) void loadVaults();
  // Back from signing in on Kura's page: Settings says so.
  if (!document.hidden && $('settings-sheet').open) drawSettings();
});
Promise.all([loadRules(), api.cards().then((c) => (konbiniCards = c)), loadVaults(), loadLocalFiles()]).then(render);
// The account's settings: after the first draw (the cookies and this browser's copy paint it).
void contactAccount();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(watchForUpdates).catch(() => {});
}

/**
 * "New Version · Reload" when a new build's worker is waiting (the toast
 * every Machiya room has): sw.js no longer takes over
 * on its own, so a rebuild can't swap files under an open page. Reload
 * tells it to (SKIP_WAITING) and reloads once it has. The app checks for
 * a new build when it comes back to the foreground, at most once a
 * minute, since iOS rarely closes an installed app. A refresh applies a
 * waiting version without the toast.
 */
function watchForUpdates(reg) {
  let asked = false;
  const toast = (worker) => {
    if (document.querySelector('.update-toast')) return;
    const reload = h('button', { type: 'button' }, 'Reload');
    reload.addEventListener('click', () => {
      asked = true;
      // The worker waiting now, not the one first seen: another identical
      // update may have superseded it.
      navigator.serviceWorker.getRegistration()
        .then((r) => (r && r.waiting) || worker)
        .catch(() => worker)
        .then((w) => w.postMessage({ type: 'SKIP_WAITING' }));
      // A worker too old to understand the message: reload anyway.
      setTimeout(() => location.reload(), 3000);
    });
    document.body.append(h('div', { class: 'update-toast', role: 'status' }, h('span', {}, 'New Version'), reload));
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => asked && location.reload());
  // A refresh (plain or hard) applies the waiting version as well: the
  // toast is for a page left open. The page the old worker served reloads
  // once more after controllerchange; a hard refresh has no controller.
  const refreshed = (performance.getEntriesByType('navigation')[0] || {}).type === 'reload';
  if (reg.waiting && refreshed) {
    asked = !!navigator.serviceWorker.controller;
    reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  } else if (reg.waiting && navigator.serviceWorker.controller) toast(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w) w.addEventListener('statechange', () => w.state === 'installed' && navigator.serviceWorker.controller && toast(w));
  });
  let last = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - last > 60000) {
      last = Date.now();
      reg.update().catch(() => {});
    }
  });
}
