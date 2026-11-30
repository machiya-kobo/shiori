// Universal links (docs/app-links.md) and password AutoFill (docs/signing-in.md) in the Apple apps: the Associated
// Domains entitlement comes only from local.yml's SHIORI_APPLINKS_HOSTS and SHIORI_WEBCREDENTIALS_HOSTS, through
// scripts/applinks-entitlements.py, which XcodeGen runs after writing the apps' entitlements to Generated/
// (gitignored). The hosts never reach the repository; without them there's no entitlement at all. The web app's side is shiori-web.test.mjs; the address-to-view reading is NogonKit's AppLink.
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
\t<key>com.apple.security.application-groups</key>
\t<array>
\t\t<string>$(SHIORI_APP_GROUP)</string>
\t</array>
</dict>
</plist>
`;

function run(localYml) {
  const dir = mkdtempSync(join(tmpdir(), 'shiori-applinks-'));
  const files = [join(dir, 'Shiori.entitlements'), join(dir, 'Shiori-macOS.entitlements')];
  for (const f of files) writeFileSync(f, BASE);
  const local = join(dir, 'local.yml');
  if (localYml !== null) writeFileSync(local, localYml);
  const r = spawnSync(python, ['scripts/applinks-entitlements.py', '--local', local, ...files], { cwd: repo, encoding: 'utf8' });
  return { r, read: (i) => readFileSync(files[i], 'utf8'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const domains = (plist) => [...plist.matchAll(/<string>((?:applinks|webcredentials):[^<]*)<\/string>/g)].map((m) => m[1]);
const local = (value) => `settings:\n  base:\n    DEVELOPMENT_TEAM: ""\n    SHIORI_APPLINKS_HOSTS: ${value}\n`;
const both = (applinks, webcredentials) =>
  `settings:\n  base:\n    DEVELOPMENT_TEAM: ""\n    SHIORI_APPLINKS_HOSTS: ${applinks}\n    SHIORI_WEBCREDENTIALS_HOSTS: ${webcredentials}\n`;

test('with hosts in local.yml: both apps get applinks:<host>?mode=developer, and the App Group stays', { skip }, () => {
  for (const [value, want] of [
    ['"shiori.example.ts.net"', ['applinks:shiori.example.ts.net?mode=developer']],
    ["'Shiori.Example.ts.net.'   # the web app", ['applinks:shiori.example.ts.net?mode=developer']],
    ['shiori.example.ts.net, b.example.com:8443 shiori.example.ts.net', ['applinks:shiori.example.ts.net?mode=developer', 'applinks:b.example.com:8443?mode=developer']],
  ]) {
    const x = run(local(value));
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      for (const i of [0, 1]) {
        assert.deepEqual(domains(x.read(i)), want, value);
        assert.match(x.read(i), /<key>com\.apple\.developer\.associated-domains<\/key>/);
        assert.match(x.read(i), /<string>\$\(SHIORI_APP_GROUP\)<\/string>/);
      }
      // The log says how many, never which.
      assert.doesNotMatch(x.r.stdout, /example/);
    } finally {
      x.cleanup();
    }
  }
});

test('with Nogon\'s host for AutoFill: webcredentials:<host>?mode=developer, alone or after the universal links', { skip }, () => {
  for (const [yml, want] of [
    [both('""', '"nogon.example.ts.net"'), ['webcredentials:nogon.example.ts.net?mode=developer']],
    [both("''", "'Nogon.Example.ts.net.'   # where you sign in"), ['webcredentials:nogon.example.ts.net?mode=developer']],
    ['settings:\n  base:\n    SHIORI_WEBCREDENTIALS_HOSTS: "nogon.example.ts.net, nogon.example.ts.net"\n', ['webcredentials:nogon.example.ts.net?mode=developer']],
    [both('"shiori.example.ts.net"', '"nogon.example.ts.net"'),
      ['applinks:shiori.example.ts.net?mode=developer', 'webcredentials:nogon.example.ts.net?mode=developer']],
    // The same host may carry both.
    [both('"shiori.example.ts.net"', '"shiori.example.ts.net"'),
      ['applinks:shiori.example.ts.net?mode=developer', 'webcredentials:shiori.example.ts.net?mode=developer']],
  ]) {
    const x = run(yml);
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      for (const i of [0, 1]) {
        assert.deepEqual(domains(x.read(i)), want, yml);
        assert.equal((x.read(i).match(/<key>com\.apple\.developer\.associated-domains<\/key>/g) || []).length, 1);
        assert.match(x.read(i), /<string>\$\(SHIORI_APP_GROUP\)<\/string>/);
      }
      assert.match(x.r.stdout, /webcredentials for 1 host\(s\)/);
      assert.doesNotMatch(x.r.stdout, /example/);
    } finally {
      x.cleanup();
    }
  }
});

test('a webcredentials value that is not a host name stops the generate, by its own name', { skip }, () => {
  for (const bad of ['"https://nogon.example.ts.net/"', '"nogon.example.ts.net/machiya/signin"', '"*.example.ts.net"']) {
    const x = run(both('"shiori.example.ts.net"', bad));
    try {
      assert.equal(x.r.status, 1, bad);
      assert.match(x.r.stderr, /SHIORI_WEBCREDENTIALS_HOSTS: .* is not a host name/, bad);
      assert.equal(x.read(0), BASE);
    } finally {
      x.cleanup();
    }
  }
});

test('without hosts (empty, unset, no local.yml): no Associated Domains entitlement at all', { skip }, () => {
  for (const yml of [local('""'), local("''"), both('""', '""'), both("''", ''), both('# none', '   # none'), 'settings:\n  base:\n    DEVELOPMENT_TEAM: ""\n', null]) {
    const x = run(yml);
    try {
      assert.equal(x.r.status, 0, x.r.stderr);
      for (const i of [0, 1]) {
        assert.equal(x.read(i).includes('associated-domains'), false, String(yml));
        assert.equal(x.read(i), BASE);
      }
    } finally {
      x.cleanup();
    }
  }
});

test('a value that is not a host name stops the generate, by name, and writes nothing', { skip }, () => {
  for (const bad of ['"https://shiori.example.ts.net/"', '"shiori.example.ts.net/x"', '"*.example.ts.net"', '"localhost"', '"a b?mode=x"', '"shiori.example.ts.net:99999"']) {
    const x = run(local(bad));
    try {
      assert.equal(x.r.status, 1, bad);
      assert.match(x.r.stderr, /SHIORI_APPLINKS_HOSTS: .* is not a host name/, bad);
      assert.equal(x.read(0), BASE);
    } finally {
      x.cleanup();
    }
  }
});

test("project.yml: the apps' entitlements are generated, and XcodeGen adds universal links after writing them", () => {
  const spec = readFileSync(join(repo, 'project.yml'), 'utf8');
  assert.match(spec, /postGenCommand: python3 scripts\/applinks-entitlements\.py Generated\/Shiori\.entitlements Generated\/Shiori-macOS\.entitlements/);
  for (const target of ['Shiori', 'Shiori-macOS']) {
    const block = spec.slice(spec.indexOf(`\n  ${target}:\n`), spec.indexOf('\n\n', spec.indexOf(`\n  ${target}:\n`)));
    assert.match(block, new RegExp(`entitlements:\\s+path: Generated/${target}\\.entitlements`), target);
  }
  // The app reads the hosts it answers from Info.plist, from the same build setting.
  assert.match(spec, /ShioriAppLinkHosts: \$\(SHIORI_APPLINKS_HOSTS\)/);
  assert.match(readFileSync(join(repo, 'Shiori/Info.plist'), 'utf8'), /<key>ShioriAppLinkHosts<\/key>\s*<string>\$\(SHIORI_APPLINKS_HOSTS\)<\/string>/);
  assert.match(readFileSync(join(repo, '.gitignore'), 'utf8'), /^\/Generated\/$/m);
  for (const name of ['SHIORI_APPLINKS_HOSTS', 'SHIORI_WEBCREDENTIALS_HOSTS']) {
    assert.match(readFileSync(join(repo, 'local.yml.example'), 'utf8'), new RegExp(`^ {4}${name}: ""$`, 'm'), name);
    // project.yml never sets it (local.yml's value would lose to it).
    assert.doesNotMatch(spec, new RegExp(`^\\s*${name}:`, 'm'), name);
  }
  // No committed file holds the entitlement.
  const tracked = execFileSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8' }).split('\n')
    .filter((f) => /\.(entitlements|plist|yml)$/.test(f) && existsSync(join(repo, f)));
  for (const f of tracked) assert.doesNotMatch(readFileSync(join(repo, f), 'utf8'), /associated-domains|applinks:|webcredentials:/, f);
});

test("the Mac release is checked for no Associated Domains, universal links or AutoFill (its local.yml is the example's)", () => {
  const script = readFileSync(join(repo, 'scripts/release-mac.sh'), 'utf8');
  assert.match(script, /grep -q associated-domains/);
  assert.match(script, /SHIORI_WEBCREDENTIALS_HOSTS/);
});

test('the sign-in fields are AutoFill fields: a name and a password, kept until they leave so the system can offer to save', () => {
  const view = readFileSync(join(repo, 'Shiori/NogonSignInSection.swift'), 'utf8');
  assert.match(view, /TextField\("Name"[^\n]*\n\s*\.textContentType\(\.username\)/);
  assert.match(view, /SecureField\("Password"[^\n]*\n\s*\.textContentType\(\.password\)/);
  // A successful sign-in must not empty the password before the fields go: iOS reads them as they leave.
  const success = view.slice(view.indexOf('private func signInWithPassword'), view.indexOf('private func signInWithBrowser'));
  assert.doesNotMatch(success.slice(success.indexOf('if problem == nil'), success.indexOf('} else')), /password = ""/);
  assert.doesNotMatch(success.slice(success.indexOf('} catch')), /\n {12}password = ""/, 'not after the do/catch either');
  assert.match(view, /\.onDisappear \{ password = "" \}/);
});
