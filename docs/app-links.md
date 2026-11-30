# Open web app links in the app

With universal links set up, a link to your hosted web app (the PWA in `web/app/`, served by the `shiori-web` image) opens the same view in Shiori on iPhone, iPad and Mac. Without the app, or on any other device, the link opens the web page as before.

It's off unless both sides are set up, and it only works on **development-signed builds**. Your web app's host is private (a tailnet, a LAN), so Apple's CDN can't fetch its association file. The entitlement uses developer mode (`applinks:<host>?mode=developer`), where the device asks your host itself. Apple honors developer mode only on development-signed builds, on devices with Developer Mode on. App Store, TestFlight and release builds carry no universal links.

## What opens where

The web app routes on the address's fragment (`https://<host>/#/<view>?…`). The app reads the same route (NogonKit's `AppLink`, tested on `scripts/app-link-cases.json`):

| Web app address | iPhone (tabs) | Mac and iPad (sidebar) |
|---|---|---|
| `#/`, `#/library?s=<pill>` | The Library, in that pill | The Library row, in that pill |
| `#/search?q=<words>&s=<pill>[&w=1]` | That search in that pill | That search, as the sidebar's current search |
| `#/list?q=label:<label>` or `?q=@<collection>` | The list, pushed over the Library | The label's or collection's sidebar row |
| `#/labels` | The Labels tab | The Library (the sidebar lists the labels) |
| `#/page?url=<address>` | The page's preview, pushed over the Library | The page in the preview pane (pushed over the results in two columns) |
| `#/settings` | The Settings tab | Settings (the Mac's Settings window) |

- A pill this device hides falls back to All. A view the web app doesn't have opens the Library, as it does on the web.
- A link never puts its search in Recent. It asks the web only with `w=1`, as on the web app: the web is asked only for a search run on purpose.
- `#/page` takes http(s) addresses only. A private vault's note previews from Kura, as anywhere else in the app.
- Nothing else on the host is claimed: its files, `/_shiori/`, `/searx/`, `/kura/`, the API paths and `/basic` stay in the browser.

## Set it up

**1. The web app** (whoever runs `shiori-web`): name the apps that may open its links. Use your team ID and the app's bundle ID (`<SHIORI_BUNDLE_PREFIX>.shiori`), comma-separated for more than one:

```bash
-e SHIORI_APPLE_APP_IDS=ABCDE12345.io.github.you.shiori
```

The web app's site then serves `https://<web app host>/.well-known/apple-app-site-association` as JSON, with no redirect and outside the sign-in (the device asks with no cookie). Unset, that address answers 404. `SHIORI_APP_URL` should be the web app's address. Check it:

```bash
curl -sI https://shiori.example.ts.net/.well-known/apple-app-site-association   # 200, application/json
```

**2. The build**: put the web app's host in your `local.yml` (no `https://`, no path):

```yaml
    SHIORI_APPLINKS_HOSTS: "shiori.example.ts.net"
```

Then build as usual (`scripts/deploy-device.sh`, `scripts/install-mac.sh`). Each run of XcodeGen writes the apps' entitlements to `Generated/` (gitignored), and `scripts/applinks-entitlements.py` adds `com.apple.developer.associated-domains` there only while this setting names a host. The host never goes into the repository. The app reads the same setting from its Info.plist (`ShioriAppLinkHosts`) and opens only links to those hosts. Empty, the build has no Associated Domains entitlement and needs no such capability, so it builds on any team, a free one included.

The first signed build with it needs `-allowProvisioningUpdates` (both install scripts pass it): Xcode turns on Associated Domains for the App ID and makes a profile with it. That needs a paid developer account. `scripts/build.sh macos` passes no such flag, so with the setting on it can stop at "No profiles" until an install script has made one.

**3. The iPhone or iPad**: turn on Developer Mode (Settings → Privacy & Security → Developer Mode; it restarts), then install the development build. If links still open in Safari, look in Settings → Developer for Associated Domains Development under Universal Links, and turn it on.

**4. The Mac**: turn on developer mode for associated domains once, then install the development build:

```bash
sudo swcutil developer-mode -e true
```

To see what the Mac fetched: `swcutil show` (look for your host), and `sudo swcutil reset` to start over.

Then a link to your web app (in Mail, Messages, Notes, or a page in Safari that links it) opens Shiori. A link typed into Safari's address bar, or one on the web app's own page, stays in Safari: universal links open the app only from another site or app. Long-press a link and choose Open in Shiori to go the other way. Safari remembers that choice.

## Turning it off

Empty `SHIORI_APPLINKS_HOSTS` in `local.yml` and build again: the entitlement goes. A release build (`scripts/release-mac.sh`, and later TestFlight) is made from the example's `local.yml`, so it has no hosts; `release-mac.sh` refuses a build that has them.

## Password AutoFill uses the same entitlement

`SHIORI_WEBCREDENTIALS_HOSTS` (your Nogon server's host) adds `webcredentials:<host>?mode=developer` to the same entitlement, so the app's sign-in fields offer the password you saved in Safari ([signing-in.md](signing-in.md#password-autofill-in-the-app)). It goes through the same script, needs the same Developer Mode steps, and is left out the same way. Its association file is on Nogon's host, not the web app's; a host that serves both has one file with both keys.
