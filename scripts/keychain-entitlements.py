#!/usr/bin/env python3
"""Keychain sharing on the Mac (docs/signing-in.md): adds the keychain-access-groups entitlement to the Mac targets'
entitlements, only when local.yml turns it on.

    keychain-entitlements.py [--local local.yml] --app ENTITLEMENTS [--extension ENTITLEMENTS ...]

XcodeGen runs it after every `xcodegen generate` (project.yml's `postGenCommand`), once it has written the Mac
targets' entitlements from project.yml into Generated/ (gitignored). With `SHIORI_KEYCHAIN_SHARING: "YES"` in
local.yml, the app gets

    keychain-access-groups: [$(AppIdentifierPrefix)$(SHIORI_BUNDLE_PREFIX).shiori.app,
                             $(AppIdentifierPrefix)$(SHIORI_BUNDLE_PREFIX).shiori.shared]

and each extension (Safari's, the share extension) only the `.shared` one, so the app and its extensions share the
Nogon and Machiya sign-ins in the data-protection keychain, and the AI keys and media tokens stay the app's
(`SharedKeychain`). The app's own group comes first: it's the default for an item added without a group. Unset or
anything else (a free team, an ad-hoc or release build) leaves the key out: the entitlement needs a provisioning
profile, and an ad-hoc build carrying it would not run. The app then keeps the login keychain, as before.
"""
import argparse
import os
import plistlib
import re
import sys

KEY = "keychain-access-groups"
SETTING = "SHIORI_KEYCHAIN_SHARING"
PREFIX = "$(AppIdentifierPrefix)$(SHIORI_BUNDLE_PREFIX).shiori"
APP_GROUPS = [PREFIX + ".app", PREFIX + ".shared"]
EXTENSION_GROUPS = [PREFIX + ".shared"]


def setting(text):
    """SHIORI_KEYCHAIN_SHARING's value in local.yml (a YAML scalar on one line), or ''."""
    for line in text.splitlines():
        m = re.match(rf"^\s*{SETTING}\s*:\s*(.*?)\s*$", line)
        if not m:
            continue
        value = m.group(1)
        if value[:1] in "\"'":
            end = value.find(value[0], 1)
            return value[1:end] if end > 0 else value[1:]
        return value.split(" #", 1)[0].strip()
    return ""


def enabled(value):
    """On for YES/yes/true/1; off for empty, NO and the rest."""
    return value.strip().lower() in ("yes", "true", "1")


def apply(path, groups):
    with open(path, "rb") as f:
        doc = plistlib.load(f)
    if groups:
        doc[KEY] = groups
    else:
        doc.pop(KEY, None)
    with open(path, "wb") as f:
        plistlib.dump(doc, f)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--local", default="local.yml")
    ap.add_argument("--app", required=True)
    ap.add_argument("--extension", nargs="*", default=[])
    a = ap.parse_args()
    try:
        with open(a.local, encoding="utf-8") as f:
            on = enabled(setting(f.read()))
    except FileNotFoundError:
        on = False
    files = [(a.app, APP_GROUPS)] + [(path, EXTENSION_GROUPS) for path in a.extension]
    for path, _ in files:
        if not os.path.exists(path):
            sys.stderr.write(f"error: {path} doesn't exist: run it after xcodegen has written the entitlements\n")
            return 1
    for path, groups in files:
        apply(path, groups if on else None)
    if on:
        print(f"Keychain sharing (data-protection keychain) in {len(files)} Mac entitlements file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
