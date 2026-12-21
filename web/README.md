# Shiori's results page on the web

The page Safari's extension shows for an address-bar search, served as an
ordinary web page, so any browser on your network can use it, and Firefox
(or anything that reads OpenSearch) can add it as a search engine without
an extension. It's the same `patches/shiori/search.*`; `web/shim.js`
stands in for the few extension APIs it uses.

## Build

    scripts/build-web.sh OUT_DIR https://<the page's host>/ [https://<status page>]
    scripts/build-pwa.sh OUT_DIR [https://<status page>]

`OUT_DIR/index.html` is the page, and its files are under
`OUT_DIR/_shiori/` (with `opensearch.xml`, which is the only file that needs
the host name). Both builds also write `_shiori/status.json`,
`{"version", "build", "built", "hister"}` (Shiori's version, the commit,
the time in UTC, the Nogon release it's built against; nothing else), for
the house's status page. The optional last address is a status
page: the search page links it in its footer, the web app in its sidebar
and Settings. Without it there is no link. Rebuild after pulling a new
Shiori.

## What the host must route

One host serves everything, so the page's requests are all same-origin
(SearXNG sends no CORS headers, and Nogon's writes only accept its own
origin):

| Path | Goes to |
|---|---|
| `/` (with any `?q=…`), `/_shiori/*`, and for the web app `/sw.js` and `/manifest.webmanifest` | the built files (`/` is `index.html`) |
| `/basic` | Basic Search, for a browser without JavaScript (below). The image's nginx renders it; another host can leave it out, and it then reaches Nogon |
| `/searx/*` | SearXNG, `/searx` removed (the page asks for `search?format=json` and the image proxy, `image` or `image_proxy`) |
| `/konbini/*` | Konbini, `/konbini` removed (only `api/cards`) |
| `/kura/api/search`, `/kura/api/recent`, `/kura/api/note`, `/kura/api/vaults`, `/kura/api/prefs`, `/kura/feed.xml` | Kura, `/kura` removed: your notes, and (signed in) your theme, appearance and text size. **Only these**: anything else under `/kura/` should be a 404, never Kura's reader (below) |
| `/smallweb/*` | the small-web gateway, `/smallweb` removed (`api/search`, `api/save`): Gemini and Gopher, and the web app's Add Page (any http(s), gemini or gopher page; its `SMALLWEB_ORIGINS` must include this host's origin) |
| `/jellyfin/*`, `/plex/*`, `/koito/*`, `/movary/*` | the media services ([docs/media.md](../docs/media.md)), the prefix removed, **GET only and only the read paths Shiori asks for** (configure.py's `MEDIA` lists them), with the host's own token added and the browser's cookies and `Authorization` dropped. The browser never holds a media token |
| anything else | the Nogon host as it is: Nogon's API (`/search`, `/api/*`, `/preview`), and the optional `/shiori/feed` and `/shiori/ai/*` (Machiya's [shiori-feed](https://github.com/machiya-kobo/machiya/blob/main/docs/services/shiori-feed.md) and [shiori-ai](https://github.com/machiya-kobo/machiya/blob/main/docs/services/shiori-ai.md), the reference compose's `shiori` profile; the pages ask for `/shiori/ai/*` only when built with `SHIORI_AI=1`) |

Pass requests through **unchanged**. Do not add `Origin: nogon://` (or its old name, `hister://`): Nogon
lets a same-origin browser write (`Sec-Fetch-Site: same-origin`) and
refuses a cross-site one (403), and that check is what keeps other sites
from, say, deleting pages through this host. Keep the host private (your
network or VPN), like Nogon itself.

**Signing in (Hister's users).** When Nogon has users (Hister's
`app.user_handling`, with Machiya's sign-in helper, nogon-login, on
Nogon's own host), this host signs every Nogon call in for the browser:
the browser holds only the helper's opaque `machiya_sso` cookie, and nginx
asks the helper (`auth_request`) for Nogon's session on its own hop:

```nginx
location = /_machiya_auth {
    internal;
    proxy_pass http://nogon-login:8081/v1/nginx;   # the helper's internal port
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header X-Machiya-Session $cookie_machiya_sso;
}
location / {                                        # Hister's routes, /shiori/ai/ and /shiori/ too
    auth_request /_machiya_auth;
    auth_request_set $nogon_cookie $upstream_http_x_nogon_cookie;
    proxy_set_header Cookie $nogon_cookie;          # replaces the browser's whole Cookie header
    proxy_hide_header Set-Cookie;                   # Hister re-sends its session on every answer
    # … the existing proxy_pass and websocket lines
}
```

- `/v1/nginx` answers 200 with `X-Nogon-Cookie: hister=<session>`, or 401
  (nogon-login 0.9.0 and later; before, it also sent `X-Hister-Cookie`).
  The session travels only nginx → Nogon, never to the browser: hence the
  `Cookie` replacement **and** `proxy_hide_header Set-Cookie`.
- `/kura/` and `/konbini/` get `Cookie: machiya_sso=$cookie_machiya_sso`
  only; the rooms check it themselves.
- The cookie's name is the helper's default. If you rename it
  (`MACHIYA_SSO_COOKIE`), nginx's variable follows the name:
  `$cookie_<name>` in both places above.
- The pages: a 401 (nginx) or 403 (Hister) from Nogon's routes sends the
  page to `<hister>/machiya/signin?return=<the page>` (the `hister` entry
  of `SHIORI_ROOMS` at build time; without it they just fail as before);
  a 500 from the check is "sign-in is unavailable", in a line. Sign-out is
  the helper's sessions page (`<hister>/machiya/sessions`), linked from
  the web app's Settings once a sign-in has been needed: the helper takes
  sign-out posts only from its own origin.
- Without users nothing changes: Nogon answers as before and the pages
  never go to the sign-in.

**Kura's reader pages stay at Kura's own address.** Kura gives a work
vault's note an address starting `/v/<vault>/n/`, and Shiori (the
extension's capture included) keeps such a page out of Nogon, AI and
caches by that `/v/` at the start of the path. Under `/kura/` the same
page would read as any other, so pass only the API paths above.

**Signing in (Machiya's identity file).** When Kura and Konbini run with
Machiya's identity file they ask who is calling, and these pages carry no
token: they use the browser's `machiya_session` cookie, from the room's
own sign-in page (`<kura>/signin`) with `MACHIYA_COOKIE_DOMAIN` covering
this host too. So the host must:

- pass `Cookie` through to `/kura/` and `/konbini/` unchanged, and their
  `Set-Cookie` back (a session is renewed on use);
- take `machiya_session` out of the `Cookie` header on every other route
  (Hister, SearXNG, the gateway): only the rooms read it. The same for
  the Nogon sign-in helper's `machiya_sso` (above): on Nogon's routes
  nginx replaces the whole `Cookie` header, and it never goes to SearXNG
  or the gateway. Two cookies, two sign-ins: `machiya_session` is the
  rooms' own (the identity file), `machiya_sso` the helper's (Hister's
  users).

The pages only read the rooms, with one exception: signed in, the web app
keeps your theme (one of the rooms' ten), appearance and text size in step with the rooms through Kura's
`/api/prefs` (read on launch, `PUT` on a change, as the rooms' machiya.js
does; any failure is silent and the device's own choice stays). Kura
accepts that `PUT` only from its own origin (`KURA_PUBLIC_URL`), so through
this host it is refused (403) unless Kura accepts this host's origin too;
reading still works. When Kura answers 401, the Notes list (and All) says
so with a Sign In link to Kura's own sign-in page, and the web app's
Settings → Account → Machiya shows whether you're signed in, with Sign In
(Kura's `/signin`) or Sign Out (Kura's Settings: its sign-out is a form
on Kura's own origin).

`web/dev-server.py` does exactly this routing locally, for testing.

## In a container

`ghcr.io/machiya-kobo/shiori-web` serves the search page (port 8080) and the web app (port 8081) behind nginx, and
proxies Nogon, SearXNG and the optional services same-origin, as the table above describes. One image for every
deployment: the settings are read **when the container starts** (nothing is baked in), checked, and stamped into the
pages. It runs as a non-root user, works with `--read-only --tmpfs /tmp`, and logs no query string.

```bash
docker run -d --name shiori -p 8080:8080 -p 8081:8081 \
  -e SHIORI_NOGON_URL=http://nogon.example:4433 \
  -e SHIORI_SEARXNG_URL=http://searxng.example:8080 \
  ghcr.io/machiya-kobo/shiori-web
```

Without `SHIORI_NOGON_URL` and `SHIORI_SEARXNG_URL` it refuses to start and says so. The `SHIORI_NOGON_…` settings were `SHIORI_HISTER_…` before Nogon; an old name set alone stops the start and names the new one. The start-up log names what is on
and off and says plainly if Nogon isn't answering or SearXNG refuses JSON results; `/_shiori/config.json` on either
port shows the same (the sign-in mode and which services are on), and `/healthz` answers 200.

| Setting | Meaning | Default |
|---|---|---|
| `SHIORI_NOGON_URL` | **Required.** Nogon, as this container reaches it (`http(s)://host[:port]`, no path) | none |
| `SHIORI_SEARXNG_URL` | **Required.** SearXNG, with `formats: [html, json]` on | none |
| `SHIORI_KURA_URL` | Kura (notes): only its API paths and feed are routed | off: the Notes tab is hidden, `/kura/` answers 404 |
| `SHIORI_KONBINI_URL` | Konbini (project cards) | off |
| `SHIORI_SMALLWEB_URL` | The small-web gateway (Gemini, Gopher): its API only | off |
| `SHIORI_FEED_URL` | shiori-feed, behind Subscribe | off: no feed links |
| `SHIORI_AI_URL` | shiori-ai, behind Summarize and AI Answer | off |
| `SHIORI_JELLYFIN_URL`, `SHIORI_PLEX_URL`, `SHIORI_KOITO_URL`, `SHIORI_MOVARY_URL` | The media services ([docs/media.md](../docs/media.md)): each needs its token too, `SHIORI_<NAME>_TOKEN` or a file named by `SHIORI_<NAME>_TOKEN_FILE` (a Docker secret; it must be readable by the container's user, uid 101 unless you set `user:`, say to the uid that owns 0600 secret files: the image writes only to `/tmp`, so it runs as any uid). The token goes only into nginx's request to that service (its config file is readable by its own user alone), never into a page. Give each a token of its own, read-only where the service has such a thing | off: no Media pill, the routes answer 404 |
| `SHIORI_JELLYFIN_PUBLIC_URL`, `SHIORI_PLEX_PUBLIC_URL`, `SHIORI_KOITO_PUBLIC_URL`, `SHIORI_MOVARY_PUBLIC_URL` | Each media service's address for people's browsers ("Open in Jellyfin"). Movary's must be the address Movary itself writes into its poster links (its `APPLICATION_URL`) | the addresses above |
| `SHIORI_LOGIN_URL` | nogon-login, for one sign-in across Machiya's apps; `SHIORI_LOGIN_AUTH_URL` is its nginx auth address (default: the same host, port 8081) and `SHIORI_ROOM_COOKIE` this host's room cookie (default `__Host-machiya_sso_shiori`) | unset: Nogon's own sign-in |
| `SHIORI_SEARCH_PORT`, `SHIORI_APP_PORT` | The ports inside the container (1024 and up) | 8080, 8081 |
| `SHIORI_SEARCH_PAGE_URL`, `SHIORI_APP_URL` | The sites' own addresses, as a browser reaches them (OpenSearch, the room cookie's origin) | `http://localhost:8080/`, `http://localhost:8081/` |
| `SHIORI_KURA_PUBLIC_URL`, `SHIORI_KONBINI_PUBLIC_URL`, `SHIORI_NOGON_PUBLIC_URL`, `SHIORI_SEARXNG_PUBLIC_URL`, `SHIORI_ROOMS` | Addresses people click (the Rooms menu, links to Kura and Konbini) when a browser reaches them differently from this container. In `SHIORI_ROOMS` Nogon's room is `nogon=` (or `hister=`) | the Kura and Konbini addresses above |
| `SHIORI_NOGON_HOST` | The `Host` Nogon expects, if it isn't the address above | the address above |
| `SHIORI_NOGON_VERSION` | The Nogon release `/_shiori/status.json` names (as `nogon`, and `hister` beside it), when it isn't the one the image was built against | the image's |
| `SHIORI_UPSTREAM_TLS_VERIFY` | `0` to accept an https upstream's certificate unchecked | `1` |
| `SHIORI_TIMING_LOG` | A file (for example `/tmp/timing.log`) that gets one line per request for a metrics collector: `<epoch.ms> <host> <bucket> <status> <seconds>`. The bucket is one of `/searx/search`, `/searx/autocompleter`, `/search`, `/api/search`, `/api/preview`, `/kura/api/search`, `/kura/api/note`, `/smallweb/api/search`, `/shiori/ai`, `/media`, `/basic` or `other`: never a query string, a search word or a client address. Rotate it with `mv`, then `nginx -c /opt/shiori/nginx.conf -s reopen` | off |
| `SHIORI_APPLE_APP_IDS` | Universal links ([docs/app-links.md](../docs/app-links.md)): the apps, as `<team ID>.<bundle ID>`, comma-separated, that open the web app's addresses (`#/search?…`, `#/page?…` and its other views) in place of the browser. The web app's site then serves `/.well-known/apple-app-site-association` as JSON, outside the sign-in; nothing else on the host is claimed | off: that address answers 404 |
| `SHIORI_OBSIDIAN_VAULT`, `SHIORI_SOURCE_URL`, `SHIORI_STATUS_URL`, `SHIORI_FRONTENDS` | As in the build configuration (CLAUDE.md) | empty |

**Signing in.** Without `SHIORI_LOGIN_URL` the sign-in is Nogon's own: Nogon's `/auth` page is proxied on this origin,
its `hister` cookie goes to Nogon and to nothing else, and the pages open if Nogon has no users. With it, nogon-login's
shared flow takes over, as in the table above. A browser's other cookies are never forwarded: Nogon gets its own
session, Kura and Konbini the rooms' session cookie, SearXNG and the rest none. `Origin` and the `Sec-Fetch-*` headers
pass through untouched and are never added, so Nogon's same-origin check still protects it.

Over http, Nogon's `base_url` doesn't have to match the address you open Shiori at. Over https it does matter: an https
`base_url` makes Nogon's cookie Secure, so Shiori must be served over https too. To make a Nogon user, run
`nogon user create` (Hister 0.20's `hister create-user`) on a terminal: it asks for the password there.

**Verify the image** (each release is signed by its workflow, no key to fetch):

```bash
cosign verify ghcr.io/machiya-kobo/shiori-web:<version> \
  --certificate-identity-regexp '^https://github.com/machiya-kobo/shiori/' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Build it yourself with `docker build -f docker/shiori-web/Dockerfile -t shiori-web .` from the repository root, and test
it with `tools/container-test`.

**After upgrading SearXNG or Nogon**, run `tools/check-services`: a service
can be healthy and still break Shiori (SearXNG 2026.10 moved its image proxy,
and every picture was a 404). It's read-only, one Python file with nothing to
install, and exits 1 when something Shiori needs is missing:

```bash
tools/check-services --searxng https://searxng.example.com/ \
  --nogon https://nogon.example.com/ --nogon-token-command 'pass show nogon-token'
```

## Basic Search (no JavaScript)

With JavaScript off, the search page's `<noscript>` refreshes to `/basic`,
and the web app shows a line linking it. `/basic?q=` is plain HTML: All
(your top five pages and notes, then the web), Pages, Notes and Web, with
paging; no script, no image but Shiori's mark, never cached. The search
typed into the search page comes along: the page can't put its address
into the refresh, so `/basic` reads it from the Referer when that is this
host's own `/?q=…` (and it isn't when a browser sends no Referer: the
field is then empty). Notes are the default vault's, as All's on the
pages. Settings kept in the browser (web results off, a vault) don't
apply; the house's theme and palette cookies do.

[web/basic.mjs](basic.mjs) renders it. The shiori-web image runs it in
nginx's njs (`js_engine qjs`, [docker/shiori-web/basic-njs.mjs](../docker/shiori-web/basic-njs.mjs)),
and its searches go back through nginx on loopback as full requests, so
each route's sign-in and cookie rules apply as they do for the pages (a
subrequest would skip `auth_request`). Nogon's refusal links its sign-in;
Kura's links Kura's. `web/dev-server.py` renders it with Node
(`scripts/basic-dev.mjs`).

## Add Page and the share target (the web app)

With `SHIORI_SMALLWEB_URL` set at build time, the web app saves pages
through the small-web gateway: **Add Page** (the + beside Library in the
sidebar, the Add Page tab on a phone) takes an address and an optional
title and sends `POST /smallweb/api/save {url, title}`. Before sending,
it refuses anything but http, https, gemini and gopher, an address with a
user name or password, and any note: a Kura note's address, and any
address whose path (with a leading `//` folded and `%XX` decoded, so
`/%76/` too) starts with `/v/<vault>/`. The gateway answers 202 at once
and fetches in the background, so the app says "Saving… it'll be in your
pages shortly"; 400 (an address it won't take), 403 (not allowed: this
origin isn't in its `SMALLWEB_ORIGINS`), 429 (20 saves waiting) and no
answer each get a line of their own in the sheet.

The manifest's `share_target` (`GET /?url=&title=&text=`) puts the
installed app in the system's share menu where the browser supports it
(Chrome and Edge, Android and desktop; not Safari). A share opens Add Page
filled in: the shared `url`, else the first http(s) address in `text`,
and the `title`. Nothing is saved until Save is tapped. It works from a
cold start (the service worker serves `/` for any query), and the query
is dropped at once, so a reload never shares again. Without
`SHIORI_SMALLWEB_URL` the build has neither, and the manifest no
`share_target`.

## What it keeps where

- Themes: Settings → Theme offers the Machiya rooms' ten (Tokyo Night,
  Solarized, Nord, Dracula, Catppuccin, Gruvbox, Rosé Pine, Kanagawa,
  Everforest, Ayu) and Mode (System, Light, Dark), shared with the
  rooms like the text size (cookie `machiya_palette`, the account's
  `palette`). `web/app/palettes.css` is made by `node scripts/palettes.mjs`
  from `web/app/palettes.json`, the rooms' table from machiya's
  `vaultkit/palettes.py` (the script's header says how to refresh it); the
  search page loads the same file.

- Settings: this browser's localStorage, changed in the page's gear (the
  web app's Settings). Signed in, the Shared ones (theme, appearance, text
  size, pills) and Shiori's own options follow the person through the
  account (`/machiya/api/prefs`, the Nogon sign-in helper on this host:
  route `/machiya/` to it; machiya docs/contracts/prefs.md). Addresses,
  AI and this browser's own text size (the `machiya_textSizeDevice`
  cookie) stay here. Some start from the build, from the
  environment of `build-web.sh` and `build-pwa.sh` (all optional):
  - `SHIORI_KURA_URL` (Kura's address; `SHIORI_NIWA_URL`, its older name, still works), `SHIORI_KONBINI_URL`: the notes' homes;
  - `SHIORI_OBSIDIAN_VAULT`: the vault notes open in, in Obsidian;
  - `SHIORI_ROOMS`: the Rooms menu, as `key=url,…` (shiori, konbini, niwa,
    kura, hister, searxng, and machiya for the house's front door:
    "Machiya · home", last before Settings);
  - `SHIORI_SMALLWEB_URL`: the small-web gateway's address; set, the web
    app offers Add Page and its manifest a share target (above). The pages
    still reach the gateway at `/smallweb/` on their own host;
  - `SHIORI_SOURCE_URL`: where your build's source is, linked in About
    (AGPL-3.0 section 13: if you change Shiori and serve it to others, they
    get its source). A plain http(s) address; anything else shows nothing.
  - `SHIORI_AI=1`: the host has the AI companion service (`/shiori/ai/*`,
    docs/ai.md), so the pages ask its status and offer Summarize and AI
    Answer when it says it's on. Unset (or anything but `1`), they never
    request `/shiori/ai/` and show no AI.
- Recent searches and the page's back/forward cache: this browser's
  localStorage.
- No extension means no DuckDuckGo hand-off: it's opened directly
  (`/?q=…`), or as the browser's search engine.
