// Keychain sharing on the Mac (docs/signing-in.md): the keychain-access-groups entitlement comes only from local.yml's
// SHIORI_KEYCHAIN_SHARING, through scripts/keychain-entitlements.py, which XcodeGen runs after writing the Mac
// targets' entitlements to Generated/ (gitignored). The app gets its own group and the shared one, each extension
// only the shared one; without the setting there's no entitlement, and the Mac keeps the login keychain. The Swift
// side (which group holds what, the move) is ShioriTests' KeychainMoveTests.
// Run: node --test scripts/*.test.mjs

import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('..', import.meta.url));
const python = spawnSync('python3', ['--version']).error ? null : 'python3';
const skip = python ? false : 'no python3';

const BASE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>com.apple.security.app-sandbox</key>
\t<true/>
\t<key>com.apple.security.application-groups</key>
\t<array>
\t\t<string>$(SHIORI_APP_GROUP)</string>
\t</array>
</dict>
</plist>
`;
const APP = '$(AppIdentifierPrefix)$(SHIORI_BUNDLE_PREFIX).shiori.app';
const SHARED = '$(AppIdentifierPrefix)$(SHIORI_BUNDLE_PREFIX).shiori.shared';

function run(localYml) {
  const dir = mkdtempSync(join(tmpdir(), 'shiori-keychain-'));
  const files = ['Shiori-macOS', 'ShioriExtension-macOS', 'ShioriShare-macOS'].map((n) => join(dir, `${n}.entitlements`));
  for (const f of files) writeFileSync(f, BASE);
  const local = join(dir, 'local.yml');
  if (localYml !== null) writeFileSync(local, localYml);
  const r = spawnSync(python, ['scripts/keychain-entitlements.py', '--local', local, '--app', files[0], '--extension', files[1], files[2]],
    { cwd: repo, encoding: 'utf8' });
  return { r, read: (i) => readFileSync(files[i], 'utf8'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const groups = (plist) => {
  const m = plist.match(/<key>keychain-access-groups<\/key>\s*<array>([\s\S]*?)<\/array>/);
  return m ? [...m[1].matchAll(/<string>([^<]*)<\/string>/g)].map((x) => x[1]) : null;
};
const local = (value) => `settings:\n  base:\n    DEVELOPMENT_TEAM: ""\n    SHIORI_KEYCHAIN_SHARING: ${value}\n`;

test('on: the app gets its own group first, then the shared one; each extension only the shared one', { skip }, () => {
  for (const value of ['"YES"', 'yes', "'true'", '1   # a paid team']) {
    const x = run(local(value));
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      assert.deepEqual(groups(x.read(0)), [APP, SHARED], value);
      for (const i of [1, 2]) assert.deepEqual(groups(x.read(i)), [SHARED], value);
      // An extension never names the app's own group (the AI keys, the media tokens).
      for (const i of [1, 2]) assert.equal(x.read(i).includes('.shiori.app<'), false);
      for (const i of [0, 1, 2]) assert.match(x.read(i), /<string>\$\(SHIORI_APP_GROUP\)<\/string>/);
    } finally {
      x.cleanup();
    }
  }
});

test('off (empty, NO, unset, no local.yml): no keychain-access-groups at all, and an earlier one is removed', { skip }, () => {
  for (const yml of [local('""'), local('NO'), local("''"), 'settings:\n  base:\n    DEVELOPMENT_TEAM: ""\n', null]) {
    const x = run(yml);
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      for (const i of [0, 1, 2]) assert.equal(x.read(i), BASE, String(yml));
    } finally {
      x.cleanup();
    }
  }
});

test("project.yml: the Mac targets' entitlements are generated, and XcodeGen adds the groups after writing them", () => {
  const spec = readFileSync(join(repo, 'project.yml'), 'utf8');
  assert.match(spec, /&& python3 scripts\/keychain-entitlements\.py --app Generated\/Shiori-macOS\.entitlements --extension Generated\/ShioriExtension-macOS\.entitlements Generated\/ShioriShare-macOS\.entitlements/);
  for (const target of ['Shiori-macOS', 'ShioriExtension-macOS', 'ShioriShare-macOS']) {
    const start = spec.indexOf(`\n  ${target}:\n`);
    const block = spec.slice(start, spec.indexOf('\n\n', start));
    assert.match(block, new RegExp(`entitlements:\\s+path: Generated/${target}\\.entitlements`), target);
  }
  // iOS is untouched: its targets keep their entitlements and get no keychain groups.
  assert.doesNotMatch(spec, /^\s*keychain-access-groups:/m);
  assert.match(readFileSync(join(repo, 'local.yml.example'), 'utf8'), /^ {4}SHIORI_KEYCHAIN_SHARING: ""$/m);
  assert.doesNotMatch(spec, /^\s*SHIORI_KEYCHAIN_SHARING:/m);
  const tracked = execFileSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8' }).split('\n')
    .filter((f) => /\.entitlements$/.test(f) && existsSync(join(repo, f)));
  for (const f of tracked) assert.doesNotMatch(readFileSync(join(repo, f), 'utf8'), /keychain-access-groups/, f);
  // The ad-hoc release refuses a build with them.
  assert.match(readFileSync(join(repo, 'scripts/release-mac.sh'), 'utf8'), /keychain-access-groups/);
});
