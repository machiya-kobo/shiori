#!/usr/bin/env python3
"""Associated Domains for the Apple apps: universal links (docs/app-links.md) and password AutoFill in the app's own
sign-in fields (docs/signing-in.md). Adds the entitlement to the app's entitlements only when local.yml names hosts.

    applinks-entitlements.py [--local local.yml] ENTITLEMENTS...

XcodeGen runs it after every `xcodegen generate` (project.yml's `postGenCommand`), once it has written the apps'
entitlements from project.yml into Generated/ (gitignored). Two settings in local.yml, each a list of hosts
("shiori.example.ts.net", comma- or space-separated):

    SHIORI_APPLINKS_HOSTS        the hosted web app's host       -> applinks:<host>?mode=developer
    SHIORI_WEBCREDENTIALS_HOSTS  Nogon's host, where you sign in -> webcredentials:<host>?mode=developer

Each file gets them in one list, `com.apple.developer.associated-domains`. With both unset or empty (a public clone,
a release build) the key is left out, so the build needs no Associated Domains capability and builds on any team.
The hosts stay out of the repository: they're only in local.yml and in the generated, gitignored files.
`?mode=developer` because the hosts are private (a tailnet): Apple's CDN can't fetch their
apple-app-site-association, so only a development-signed build on a device in Developer Mode (a Mac with
`swcutil developer-mode -e true`) asks the host itself.
"""
import argparse
import os
import plistlib
import re
import sys

KEY = "com.apple.developer.associated-domains"
# Each setting and the service its hosts get, in the entitlement's order.
SETTINGS = (("SHIORI_APPLINKS_HOSTS", "applinks"), ("SHIORI_WEBCREDENTIALS_HOSTS", "webcredentials"))
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
HOST_RE = re.compile(rf"^{LABEL}(?:\.{LABEL})+(?::[0-9]{{1,5}})?$")


def setting(text, name="SHIORI_APPLINKS_HOSTS"):
    """The setting's value in local.yml (a YAML scalar on one line), or ''."""
    for line in text.splitlines():
        m = re.match(rf"^\s*{name}\s*:\s*(.*?)\s*$", line)
        if not m:
            continue
        value = m.group(1)
        if not value or value.startswith("#"):
            return ""
        if value[0] in "\"'":
            end = value.find(value[0], 1)
            return value[1:end] if end > 0 else value[1:]
        return value.split(" #", 1)[0].strip()
    return ""


def hosts(value, name="SHIORI_APPLINKS_HOSTS"):
    """The hosts, lowercased; ValueError names one that isn't a host name (no scheme, path or wildcard)."""
    out = []
    for raw in re.split(r"[\s,]+", value.strip()):
        if not raw:
            continue
        host = raw.lower().rstrip(".")
        if not HOST_RE.match(host) or (":" in host and not 0 < int(host.rsplit(":", 1)[1]) < 65536):
            raise ValueError(f"{name}: {raw!r} is not a host name (no https://, no path), e.g. shiori.example.ts.net")
        if host not in out:
            out.append(host)
    return out


def domains(text):
    """Every setting's hosts as the entitlement's entries, and a count per service for the log (never the hosts)."""
    entries, counts = [], []
    for name, service in SETTINGS:
        names = hosts(setting(text, name), name)
        entries += [f"{service}:{h}?mode=developer" for h in names]
        if names:
            counts.append(f"{service} for {len(names)} host(s)")
    return entries, counts


def apply(path, entries):
    with open(path, "rb") as f:
        doc = plistlib.load(f)
    if entries:
        doc[KEY] = entries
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
            text = f.read()
    except FileNotFoundError:
        text = ""
    try:
        entries, counts = domains(text)
    except ValueError as e:
        sys.stderr.write(f"error: {e} (local.yml)\n")
        return 1
    for path in a.files:
        if not os.path.exists(path):
            sys.stderr.write(f"error: {path} doesn't exist: run it after xcodegen has written the entitlements\n")
            return 1
        apply(path, entries)
    if counts:
        print(f"Associated Domains (developer mode): {', '.join(counts)} in {len(a.files)} entitlements file(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
