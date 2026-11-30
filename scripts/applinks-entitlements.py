#!/usr/bin/env python3
"""Universal links for the Apple apps (docs/app-links.md): adds the Associated Domains entitlement to the app's
entitlements, only when local.yml names the web app's hosts.

    applinks-entitlements.py [--local local.yml] ENTITLEMENTS...

XcodeGen runs it after every `xcodegen generate` (project.yml's `postGenCommand`), once it has written the apps'
entitlements from project.yml into Generated/ (gitignored). With `SHIORI_APPLINKS_HOSTS` set in local.yml
("shiori.example.ts.net", comma- or space-separated), each file gets

    com.apple.developer.associated-domains: [applinks:<host>?mode=developer, ...]

and with it unset or empty (a public clone, a release build) the key is left out, so the build needs no Associated
Domains capability and builds on any team. The hosts stay out of the repository: they're only in local.yml and in
the generated, gitignored files. `?mode=developer` because the hosts are private (a tailnet): Apple's CDN can't fetch
their apple-app-site-association, so only a development-signed build on a device in Developer Mode (a Mac with
`swcutil developer-mode -e true`) asks the host itself.
"""
import argparse
import os
import plistlib
import re
import sys

KEY = "com.apple.developer.associated-domains"
SETTING = "SHIORI_APPLINKS_HOSTS"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HOST_RE = re.compile(rf"^{LABEL}(?:\.{LABEL})+(?::[0-9]{{1,5}})?$")


def setting(text):
    """SHIORI_APPLINKS_HOSTS's value in local.yml (a YAML scalar on one line), or ''."""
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


def hosts(value):
    """The hosts, lowercased; ValueError names one that isn't a host name (no scheme, path or wildcard)."""
    out = []
    for raw in re.split(r"[\s,]+", value.strip()):
        if not raw:
            continue
        host = raw.lower().rstrip(".")
        if not HOST_RE.match(host) or (":" in host and not 0 < int(host.rsplit(":", 1)[1]) < 65536):
            raise ValueError(f"{SETTING}: {raw!r} is not a host name (no https://, no path), e.g. shiori.example.ts.net")
        if host not in out:
            out.append(host)
    return out


def apply(path, names):
    with open(path, "rb") as f:
        doc = plistlib.load(f)
    if names:
        doc[KEY] = [f"applinks:{h}?mode=developer" for h in names]
    else:
        doc.pop(KEY, None)
    with open(path, "wb") as f:
        plistlib.dump(doc, f)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--local", default="local.yml")
    ap.add_argument("files", nargs="+")
    a = ap.parse_args()
    try:
        with open(a.local, encoding="utf-8") as f:
            value = setting(f.read())
    except FileNotFoundError:
        value = ""
    try:
        names = hosts(value)
    except ValueError as e:
        sys.stderr.write(f"error: {e} (local.yml)\n")
        return 1
    for path in a.files:
        if not os.path.exists(path):
            sys.stderr.write(f"error: {path} doesn't exist: run it after xcodegen has written the entitlements\n")
            return 1
        apply(path, names)
    if names:
        print(f"Universal links (developer mode) for {len(names)} host(s) in {len(a.files)} entitlements file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
