# Signing in

Two sign-ins can apply, each only when the server side has it on:

- **Nogon's users** ([Nogon](https://nogon.eu/docs/user-handling), Hister v0.20.0+, with `app.user_handling: true`, and
  Machiya's sign-in helper, nogon-login): one sign-in for Nogon and every
  room. Below.
- **Machiya's identity file**, for rooms that run with it: [Signing in to
  Machiya](#signing-in-to-machiya), further down.

With neither, Shiori sends nothing more than before, and none of this shows.

## Sign in to Nogon

No sign-in while Nogon has no users (the default). When it has them (`app.user_handling`, v0.20.0+, with Machiya's sign-in helper on Nogon's host), sign in once on each:

- **iPhone, iPad and Mac:** Settings → Account → Sign in to Nogon, shown only while Nogon has users. When Nogon offers its OIDC sign-in it's one button, **Sign In with Tailscale**; **Other Ways to Sign In** shows **Sign In with Saved Password** (the sign-in page on Nogon's host, where your saved password is offered) and a name and password, which are the only ways without it. In a build set up for it, the name and password fields offer your saved password too ([Password AutoFill](#password-autofill-in-the-app)). The app keeps the sign-in in the Keychain.
- **Safari's extension:** uses the app's sign-in for Kura and Konbini. For Nogon itself it needs your Nogon user's token. Signed in as an administrator, the app reads your account's own token (never a new one) and keeps it for the extension, so there's nothing to do. Anyone else pastes it into the app once per device (Settings → Safari → Safari Extension Token, shown only while Nogon has users).
- **The hosted pages** send you to Nogon's sign-in and back.
- **Linux:** `shiori sign-in` (a small window) and `shiori sign-out`, or `"histerToken"` in config.json.
- **Haiku:** Settings → Sign In…, or `"histerToken"` in config.json.

The session goes only to your Nogon. When you're signed in, Kura and Konbini get an opaque id, else the token, so they know who's asking. [Nogon's users](#nogons-users) has the details.

## Sign in to Machiya

No sign-in unless Machiya's identity file is on (off by default). Then Kura and Konbini ask who's calling, and each Shiori signs in once:

- **With a pairing code** (easiest): on the server, `python3 -m vaultkit.identity pair <you> --label iPhone` shows a one-time code for ten minutes. Type it into Shiori, which trades it with Kura for a device token.
- **Or with a token** from `python3 -m vaultkit.identity token mint <you> --label iPhone`, pasted in.

Where to enter it:

- **iPhone, iPad and Mac:** Settings → Account → Sign in to Machiya, shown only when Kura asks for it (a 401 that doesn't name Nogon's sign-in) or a token is kept. With Nogon's users it never shows: that one sign-in covers the rooms. The app keeps it in the Keychain; Safari's extension asks the app.
- **Linux:** `"machiyaToken"` in `~/.config/shiori/config.json`. `shiori pair <code>` prints it.
- **The hosted pages** use Kura's own `/signin` cookie.

The token goes only to the configured Kura and Konbini, never to Nogon or SearXNG. Sign Out deletes it from the device; revoke it on the server. [Signing in to Machiya](#signing-in-to-machiya) has the details, and [Machiya's identity guide](https://github.com/machiya-kobo/machiya/blob/main/docs/identity.md) sets up the server side.

## Password AutoFill in the app

The app's own **Name** and **Password** fields (Settings → Account → Sign in to Nogon) can offer the password you saved in Safari, and offer to save a new one, on iPhone, iPad and Mac. Like [universal links](app-links.md), it needs the Associated Domains entitlement, here `webcredentials:`, so it's off unless both sides are set up, and it works only on **development-signed builds** on devices in Developer Mode: your Nogon host is private, Apple's CDN can't fetch its association file, so the entitlement uses developer mode (`webcredentials:<host>?mode=developer`). Without it, **Sign In with Saved Password…** is the way to your saved password.

**Which host.** Your Nogon server's (the host of `SHIORI_SERVER_URL`, e.g. `nogon.example.ts.net`). Every page you sign in on is there: Nogon's own sign-in page, and the sign-in helper's `/machiya/signin`, which the hosted pages and Sign In with Saved Password open. So that's the site Safari saved your password for, and the fields post to that host's `/api/login`. The hosted web app's host doesn't take passwords: it sends you to Nogon's.

**1. Nogon's host** (whoever runs it): serve `https://<Nogon host>/.well-known/apple-app-site-association` as `application/json`, with no redirect and outside any sign-in (the device asks with no cookie). Use your team ID and the app's bundle ID (`<SHIORI_BUNDLE_PREFIX>.shiori`), one entry per app:

```json
{
  "webcredentials": {
    "apps": ["<TEAMID>.<bundle prefix>.shiori"]
  }
}
```

If that host also serves universal links (your web app on the same host), it's one file with both keys, `applinks` and `webcredentials`. Check it:

```bash
curl -sI https://nogon.example.ts.net/.well-known/apple-app-site-association   # 200, application/json
```

**2. The build**: put Nogon's host in your `local.yml` (no `https://`, no path):

```yaml
    SHIORI_WEBCREDENTIALS_HOSTS: "nogon.example.ts.net"
```

`scripts/applinks-entitlements.py` (run by XcodeGen) adds `webcredentials:<host>?mode=developer` to the apps' generated entitlements, beside any universal links, only while this names a host. Empty, the build has no Associated Domains entitlement and builds on any team. The first signed build with it needs `-allowProvisioningUpdates`, as for universal links (both install scripts pass it).

**3. The devices**: Developer Mode on the iPhone or iPad, `sudo swcutil developer-mode -e true` on the Mac, then install the development build ([app-links.md](app-links.md), steps 3 and 4). `swcutil show` on the Mac lists what it fetched for the host.

Then:

- **iPhone and iPad:** tap Name, and the bar above the keyboard offers the saved login for Nogon's host (or Passwords to pick another). After a sign-in with a typed name and password, iOS offers to save or update it. The app keeps the password in the field until the fields go, since that's when iOS reads them.
- **Mac:** the fields offer the saved login for the host from the AutoFill menu, or Passwords. macOS offers to save a new one where it supports that for apps; if it doesn't ask, save it in the Passwords app under Nogon's host.

A release build (`scripts/release-mac.sh`) has no hosts, and the script refuses one that has the entitlement.

## Nogon's users

Nogon keeps **one access token per user** (making a new one breaks every
holder at once), and sessions for browsers and apps. The sign-in helper
sits on Nogon's own host under `/machiya/` (its sign-in page, sessions
page and app flow) and turns a Nogon session into an opaque id,
`mhs_…`, that the rooms accept. Shiori uses each where it fits:

| Shiori | How it signs in | What it sends |
|---|---|---|
| iPhone, iPad, Mac | Settings → Account → **Sign in to Nogon**: first **Sign In with Saved Password** (the helper's `/machiya/signin?app=1&return=shiori://signed-in` in a private web session, back with `#sid=…&nogon=…` (`hister=` from a helper before nogon-login 0.9.0); Safari's AutoFill offers the saved login there; the app's own fields offer it only in a build with `SHIORI_WEBCREDENTIALS_HOSTS`, see [Password AutoFill](#password-autofill-in-the-app)), or a name and password (Hister's `POST /api/login`, then the helper's `POST /machiya/api/app-session` trades the session for an id). Shown only while the helper's `/machiya/healthz` says Nogon has users, or while signed in. | `Cookie: hister=<session>` to Nogon (NogonKit keeps cookies off and sets it itself), `Authorization: Bearer mhs_…` to the rooms. Kept in the Keychain, service `Nogon` (`NogonKeychain`; the app carries an item over from `Hister`, the service's old name): this device only, shared with the share extension. |
| Safari extension | The app's sign-in. For Nogon, the token: an administrator's is read by the app after signing in (`GET /api/profile`, then `GET /api/users/{id}/token`, which never rotates it) when none is kept; anyone else pastes it in Settings → Safari → **Safari Extension Token**, once per device and again after a rotation | To Nogon, `X-Access-Token`, handed over by native messaging (`hister`; a browser extension can't set `Cookie`), kept in the background's memory a minute, never stored; the extension's own pages ask the background for it, never a content script. To the rooms, the app's own id `Authorization: Bearer mhs_…` (native messaging, `machiya`), never Nogon's token. |
| Hosted search page and web app | The helper's sign-in page: a 401 or 403 from Nogon's routes sends the page to `<hister>/machiya/signin?return=<the page>` (at most once in 30 s), and back through the page's own host (`/machiya/start`, `/machiya/callback`) | Nothing of their own: the host's room cookie (`__Host-machiya_sso_shiori`, a room session `mhr_…` the helper sets for that host) goes to this host, whose nginx asks the helper and adds Nogon's session on its own hop, and passes it on to `/kura/` and `/konbini/` (machiya docs/services/nogon-login.md). **Sign Out** (Settings → Account) posts to `/machiya/signout` on the page's own origin; **Sessions…** is the helper's page for other devices. |
| Linux | `shiori sign-in` (a small window, name and password) | The session and id in `$XDG_DATA_HOME/shiori/sign-in.json` (0600, tied to the server's origin); `histerToken` in config.json for Nogon. Not signed in, the rooms get a room token, `"roomToken": "mht_…"` (made on the helper's sessions page), else the identity file's token. `shiori sign-out`, `shiori status`. |

The apps send that token beside their sign-in too. Nogon reads the
session first, so a signed-in app needs no token of its own: the token is
the Safari extension's, which can't send a session, and the app's only
while signed out. After a token rotation, only devices with the Safari
extension need the new one pasted.

**Where they go.** The session only to the configured Nogon server, by
origin. The rooms (Kura, Konbini) get the app's `mhs_` id, or on Linux a
room token (`mht_`), under the same host rule as Machiya's token (below);
neither ever goes to Nogon. Nogon's token goes to Nogon alone: no
Shiori sends it to a room. Not signed in, a room in Nogon sign-in mode
answers 401 and Shiori says to sign in. Nothing
follows a redirect to another origin with any of them, none is ever in a
URL or a log, and the offline capture queue stores none (its replays read
the token afresh).

**Signed out.** Nogon answers 403 (and nginx 401) without a valid
credential. The apps say "Nogon wants you to sign in" and never retry it;
pages waiting in the outbox stay until the device signs in again. The
hosted pages go to the sign-in. A 500 from the hosted pages' sign-in check
means sign-in is unavailable, said in a line, never an error page.

**Signing out.** In the apps Sign Out posts the id to the helper's
`/machiya/signout`, which ends the Nogon session and every id on it, then
forgets both. A browser signs out on the helper's `/machiya/sessions` page
(it lists every browser and app, with Sign Out for one or all). The token
is separate: make a new one in Nogon (`nogon user update <you>
--regen-token`, Hister 0.20's `hister update-user`) and every holder needs the new one.

**Another server.** The apps' sign-in and token belong to the server they
were made for (`CredentialServer`: scheme, host and port). Setting another
ends the session at the first one and forgets both before anything is sent
to the new address; an empty or half-typed address changes nothing. The app
tells Safari's extension whose the token is, and the extension sends it
there alone.

**Testing.** Never against a live Nogon: a sign-in writes a session.
NogonKit's `NogonUsersLiveTests` run against a throwaway Nogon with
users (`HISTER_USERS_URL`, `HISTER_USERS_NAME`, `HISTER_USERS_PASSWORD`,
and optionally `HISTER_USERS_TOKEN`); the stubs cover the helper.

# Signing in to Machiya

When the Machiya rooms run with Machiya's identity file
(`MACHIYA_IDENTITY_FILE`, Machiya's `docs/identity.md`), Kura,
Konbini and Niwa ask who is calling: a request without a proof gets **401**,
one whose principal has no grant **403**. Without the file they behave as
before, and none of this is needed.

Shiori proves who you are with a **token**, sent as
`Authorization: Bearer <token>`:

- `mch_…`, a stored token, made on the server with
  `identity token mint <you> --label "iPhone"` and pasted into Shiori;
- `mcd_…`, a device token, from **pairing**: `identity pair <you> --label
  "iPhone"` shows a one-time code (eight letters and digits, ten minutes),
  and Shiori posts it to Kura's `POST /api/pair`. Type it as shown;
  spaces, dashes and case don't matter. Five wrong tries per address in
  ten minutes and the room says to wait.

Each device has its own token. Nogon and SearXNG never get it (Hister
has its own sign-in, above).

## Where it goes

Only to **exactly the configured Kura and Konbini** (and Niwa, where one is
configured; Shiori fetches nothing from Niwa today), compared by origin:
scheme, host and port. An address with a user or password in it, a
lookalike host, another port or `http://` where `https://` is configured
gets nothing. A room on Nogon's or SearXNG's origin gets nothing either:
give it its own. A request carrying the token never follows a redirect to
another origin (the browsers' fetch refuses any redirect; the apps drop the
header; Linux follows none). The rule is one function with twins:
search-core's `machiyaRooms` / `mayCarryMachiyaToken` and NogonKit's
`Machiya.rooms` / `mayCarryToken`, with the same cases in
`scripts/machiya.test.mjs` and `MachiyaTests`.

## Where it lives

| Shiori | Signing in | The token |
|---|---|---|
| iPhone, iPad, Mac | Settings → Account → Sign in to Machiya: a code or a token | The Keychain, service `Machiya` (`MachiyaKeychain`); on iOS this device only, never in a backup, shared with the Safari extension through the App Group; on the Mac see [The Keychain on the Mac](#the-keychain-on-the-mac). Never UserDefaults. |
| Safari extension | In the app | Asked from the app over native messaging (`machiya`), kept in the background's memory a minute, never stored. |
| Hosted search page and web app | Kura's own `/signin` (the web app: Settings → Account → Machiya) | No token: the browser's `machiya_session` cookie (with `MACHIYA_COOKIE_DOMAIN` covering Shiori's host), passed on only to `/kura/` and `/konbini/` (web/README.md). A 401 shows a Sign In link. |
| Linux | `"machiyaToken"` in `~/.config/shiori/config.json`; `shiori pair <code>` prints it | That file, `chmod 600` (docs/linux.md). |

The extension's fetches keep `credentials: 'omit'`; the token is a header.
The offline capture queue (Hister's `api/add`) strips `authorization`,
`cookie` and `x-access-token` before anything is stored, and its replays
carry none of them.

## The Keychain on the Mac

Where the Mac keeps Nogon's token and sign-in (`NogonKeychain`), the Machiya
sign-in (`MachiyaKeychain`), the AI keys (`AIKeychain`) and the media tokens
(`MediaKeychain`) depends on the build:

- **With keychain sharing** (`SHIORI_KEYCHAIN_SHARING: "YES"` in local.yml, for
  a team whose Mac builds get a provisioning profile): the data-protection
  keychain, this Mac only (`AfterFirstUnlockThisDeviceOnly`), never synced.
  Nogon's and Machiya's items are in the keychain group
  `<team>.<prefix>.shiori.shared`, which the app, Safari's extension and the
  share extension share. The AI keys and media tokens are in
  `<team>.<prefix>.shiori.app`, the app's alone: no extension is entitled to
  it. The App Group isn't used: on the Mac it has the app's own name, and the
  extensions are in it.
- **Without it** (a free team, an ad-hoc or release build): the login
  keychain, where an item belongs to the program that made it. The app reads
  its own; an extension's read may be refused, and then it has none.

The first time the app with keychain sharing reads an item, it moves it out
of the login keychain: the item is written to its group, and the old one is
deleted only after that write succeeded. A read the Keychain refuses (a locked
login keychain) moves and deletes nothing. A save, a sign-out or a removed key
also deletes any old item, so nothing forgotten comes back. Until the app has
moved an item, the extensions read the old one and leave it in place: it
belongs to the app. Nogon's items still under the service's old name,
`Hister`, move first, then carry over to `Nogon`.

To check a build: `codesign -d --entitlements - Shiori.app` lists both groups,
and each `.appex` in `Contents/PlugIns` only `.shared`. In Keychain Access the
moved items are gone from the login keychain (the data-protection keychain
doesn't show there).

## Signing out and revoking

**Sign Out** deletes the token from the device (Linux: delete the line).
That doesn't make it invalid: revoke it on the server with the identity
CLI, `identity device revoke <name> <device id>` for a paired device (all of a
person's devices: `identity epoch bump <name>`), or `identity token revoke <id>`
for a stored token. A revoked token gets 401, and Shiori says to sign in
again.
