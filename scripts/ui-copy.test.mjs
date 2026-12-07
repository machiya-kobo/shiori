// The interface's words stay plain (docs/voice.md; the "LLM UI smells" review):
// no emoji or sparkles, no marketing verbs, and footers of at most two short
// sentences that say what to do, not how Shiori works inside.
// Run: node --test scripts/

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir, ext) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path, ext) : path.endsWith(ext) ? [path] : [];
  });
}

const SWIFT = walk(join(ROOT, 'Shiori'), '.swift');
const WEB = ['web/app/app.js', 'patches/shiori/search.js', 'patches/shiori/search.html',
  'patches/shiori/options.js', 'patches/shiori/options.html'].map((p) => join(ROOT, p));

/** A file's code with comments blanked (lines kept, so line numbers hold). */
function code(path) {
  const text = readFileSync(path, 'utf8');
  if (path.endsWith('.html')) return text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .split('\n').map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1')).join('\n');
}

/** String literals with their line numbers: Swift "…", JS '…' "…" `…`, and HTML text between tags. */
function literals(path) {
  const src = code(path);
  const out = [];
  const lineOf = (i) => src.slice(0, i).split('\n').length;
  const re = path.endsWith('.html') ? />([^<>]*[A-Za-z][^<>]*)</g
    : path.endsWith('.swift') ? /"((?:[^"\\\n]|\\.)*)"/g
      : /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  for (const m of src.matchAll(re)) {
    const text = m[1] ?? m[2] ?? m[3] ?? '';
    if (text.trim()) out.push({ text, line: lineOf(m.index), index: m.index });
  }
  return out;
}

const where = (path, line) => `${relative(ROOT, path)}:${line}`;

// Emoji, and the sparkle glyphs that stand for "AI" (a word or a plain icon does).
const DECORATION = /\p{Emoji_Presentation}|[✦✧✨❇⭐]/u;
// Words that sell instead of saying what happens.
const MARKETING = /\b(elevate|supercharge|unleash|streamline|empower|seamless(ly)?|cutting-edge|next-generation|effortless(ly)?|game-chang\w*|revolutioni[sz]e\w*)\b/i;
// How Shiori works inside: a footer says what to do instead.
const PLUMBING = /\b(keychain|app group|api keys?|json|localstorage|indexeddb|endpoint|openai-compatible|user agent)\b/i;

test('interface strings carry no emoji, sparkles or marketing words', () => {
  const found = [];
  for (const path of [...SWIFT, ...WEB]) {
    for (const { text, line } of literals(path)) {
      // SVG path data and selectors aren't words.
      if (/^[MmLlHhVvCcSsQqTtAaZz0-9 .,\-]+$/.test(text)) continue;
      if (DECORATION.test(text)) found.push(`${where(path, line)}: decoration in "${text.slice(0, 60)}"`);
      if (MARKETING.test(text)) found.push(`${where(path, line)}: "${text.match(MARKETING)[0]}" in "${text.slice(0, 60)}"`);
    }
  }
  assert.deepEqual(found, []);
});

/** Sentences in a footer, a Swift interpolation counting as words. */
function sentences(text) {
  const plain = text.replace(/\\\([^)]*(\([^)]*\))*[^)]*\)/g, 'x').replace(/\$\{[^}]*\}/g, 'x').trim();
  return plain.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((s) => /[A-Za-z]/.test(s));
}

/**
 * The footers: in Swift, the strings inside a Section's `footer: { … }` and in
 * properties named …Footer (or `roles`, the media services' footers); on the
 * web pages, a Settings group's foot (app.js `group(…, foot)`, search.js's
 * SETTINGS_ROWS), `footnote` / `group-foot` paragraphs and the Safari page's notes.
 */
function footers() {
  const out = [];
  for (const path of SWIFT) {
    const src = code(path);
    const spans = [];
    for (const m of src.matchAll(/footer:\s*\{|(?:var|func|let)\s+(?:\w*Footer|roles)\b[^{=]*[{=]/g)) {
      // To the brace that closes it (a `let … =` runs to its closing bracket the same way).
      let depth = 0;
      let i = m.index + m[0].length - 1;
      const open = src[i] === '=' ? null : '{';
      if (!open) { i = src.indexOf('[', i); }
      const [o, c] = src[i] === '[' ? ['[', ']'] : ['{', '}'];
      for (; i < src.length; i++) {
        if (src[i] === o) depth++;
        else if (src[i] === c && --depth === 0) break;
      }
      spans.push([m.index, i]);
    }
    for (const lit of literals(path)) {
      if (spans.some(([a, b]) => lit.index > a && lit.index < b) && /[a-z] [a-z]/.test(lit.text)) out.push({ path, ...lit });
    }
  }
  for (const path of WEB) {
    const lines = code(path).split('\n');
    for (const lit of literals(path)) {
      const line = lines[lit.line - 1] || '';
      const isFoot = /class(Name)?[:=] ?['"](footnote|group-foot|note)\b/.test(line)
        || /\], (\(\) => )?\(?['`]/.test(line) || /^\s*[?:] ['`]/.test(line) || /\bgroup\('[^']+', .*\], '/.test(line)
        || (/^\s*(histerSignedIn|machiya) /.test(line));
      if (isFoot && /[a-z] [a-z]/.test(lit.text)) out.push({ path, ...lit });
    }
  }
  return out;
}

test('footers are at most two sentences and say what to do, not how it works', () => {
  const all = footers();
  assert.ok(all.length > 30, `found only ${all.length} footers: the finder lost them`);
  const found = [];
  for (const { path, line, text } of all) {
    const n = sentences(text).length;
    if (n > 2) found.push(`${where(path, line)}: ${n} sentences in "${text.slice(0, 70)}"`);
    if (PLUMBING.test(text)) found.push(`${where(path, line)}: "${text.match(PLUMBING)[0]}" in "${text.slice(0, 70)}"`);
  }
  assert.deepEqual(found, []);
});

test('the checks catch what they should', () => {
  assert.ok(DECORATION.test('✦ AI Answer'));
  assert.ok(DECORATION.test('🚀 Fast'));
  assert.ok(!DECORATION.test('★ 4'), 'a rating star is a value, not decoration');
  assert.ok(MARKETING.test('Supercharge your search'));
  assert.ok(PLUMBING.test("It stays in this device's Keychain."));
  assert.equal(sentences('One. Two. Three.').length, 3);
  assert.equal(sentences('Your last \\(SharedSettings.recentLimit) searches. Done.').length, 2);
  assert.equal(sentences('Bangs like !w still go to DuckDuckGo.').length, 1);
});
