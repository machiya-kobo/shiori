# Backgrounds

The web app and Shiori Search (the hosted page and Safari's extension page) can draw a background behind the page:
an animated city at night, the rain over it, or a picture or video of your own. The iPhone, iPad and Mac apps have
them too (below: [In the apps](#in-the-apps)), without a video for now.

Pick one in Settings: the web app's **Appearance** page, or the search page's sheet under Appearance.

- **Background**: Off (the default), or a scene. Japan: Tokyo, Tokyo Alley, Osaka. Asia: Seoul, Hong Kong, Shanghai,
  Taipei, Singapore, Bangkok. Americas: San Francisco, Los Angeles, Chicago, Las Vegas. Films and Games: Los Angeles,
  2019, Neo-Tokyo, Walled City (with a Cat). Or **Your Picture or Video**.
- **Rain**: rain over the background, splashing on a scene's street.
- **Frosted Header** and **Frosted Results** (the web app: **Frosted Sidebar** and **Frosted List**): that part of the
  page takes the page's own frost instead of the dimmed glass, so more of the scene shows through (below). On the
  search page Frosted Header is clear: the header is the blurred scene alone, and its name, pills, time range and
  buttons each sit on the page's colour.
- **Your Picture or Video**: Choose… picks a file (a picture is scaled to 2,400 pixels; a GIF or a video, up to
  100 MB, plays silently on a loop). Remove takes it away.

As everywhere in Settings, a change previews at once and only Save keeps it; Cancel puts back what was there.

While a background shows, two buttons sit in the lower-right corner: **Rain**, and the eye, **Watch**, which hides the
page so you see the background alone. A tap anywhere or Escape brings the page back. On Shiori Search's results pages
that corner holds Home and Settings instead; the rain is in Settings → Background.

## What stays where

Backgrounds belong to the browser you set them in: `localStorage` (`shioriBackground`) holds the choice, and IndexedDB
(`shiori-background`) holds your picture or video. Nothing is uploaded, nothing follows you to another device, and
Safari's page doesn't pass them to the Shiori app.

The scenes are drawn on the device by `patches/shiori/bg.js`, which comes from annai (another Machiya app, under the
same license): no network, no libraries. Its signs show Shiori's own words (your pills' names; Shiori as 栞 or 시오리).
The hosted pages' Content Security Policy allows `media-src 'self' blob:` for your video; a picture is shown as a
`data:` image, which the policy already allows.

## Performance

Off draws nothing: no canvas, no timers, and `bg.js` isn't loaded. A scene is drawn once per window width; each frame
only flickers its signs, blinks its beacons and moves its few extras, at most 30 times a second, at no more than 1.5
device pixels per point, and not at all while the page is hidden. Where the browser has OffscreenCanvas, the drawing
runs in a worker (`bg.js` itself), off the page's own thread; without it, or if the worker fails, the page draws it. With Reduce Motion on, a scene and the rain are one
still frame and a video shows its first frame.

## Reading over it

Text keeps its 4.5:1 contrast over any background. In a dark theme the page's panels are glass: they dim what's
behind them before blurring it under half the panel's own colour, so a panel can only get darker, never brighter
than its theme. About a twelfth of the scene shows through; the rest shows around the panels. In a light theme, with
Reduce Transparency, or where the browser can't blur, the panels stay solid. `scripts/theme-contrast.test.mjs` holds
this against the brightest each scene gets under the blur, and against a white picture of your own.

**Frosted** trades some of that contrast for the look: the panel's colour at 70% over the blurred scene, not dimmed,
the frost the header has without a background. About a third of the scene shows through. Over the scenes' brightest
parts text stays at 3:1 in Tokyo Night (2.5:1 in every theme); over a bright picture of your own it can go lower.
The search page's Frosted Header goes further: no panel colour at all, only the blur, which works because nothing
on it is text on the glass (the field is solid, and every other piece of text carries the page's colour behind it).
Off Apple's browsers, while the background moves, Frosted keeps the plain glass.

Off Apple's browsers (Firefox and Chrome on Linux and Windows), while the background moves (a scene, the rain or a
video), the panels don't blur: the browser would blur the moving layers again for every frame, which took more than a
whole core in Firefox on Linux. They dim with black instead, letting the same twelfth through, sharp; at that
brightness it looks the same. There the scene also moves at 15 frames a second instead of 30. Safari on a Mac,
iPhone and iPad keeps the blur and 30 frames, and a picture of your own keeps the blur everywhere.

## In the apps

The iPhone, iPad and Mac apps have the same choices under Settings → Appearance → **Background**: Off (the
default), the same scenes in the same groups, and **Your Picture** (a photo on the iPhone and iPad, a file on the
Mac, kept scaled to 2,400 pixels). **Rain** goes over a scene or your picture. A video of your own, Frosted and the
corner's Rain and Watch buttons are the web pages' alone for now. The apps keep the choice on the device
(`backgroundScene`, `backgroundRain`) and your picture in their own Application Support: never in the settings that
follow you, never in the App Group, so Safari's extension never sees either.

The background spans the window behind the content: the columns on a Mac and iPad, the tabs on an iPhone. The
scenes are the same `bg.js`, in a web view nobody can tap, loaded from the app itself (`Shiori/Backdrop/`, a CSP
of `'self'`, no network); Off makes no web view at all. A scene moves at about 30 frames a second and holds a still
frame while the app isn't in front, in Low Power Mode and with Reduce Motion. There `bg.js` draws on its page's own
thread rather than its worker: a worker's canvas never reached the screen in a web view.

Over a background, the lists in a dark theme are the same glass as the web's: what's behind dimmed to 16% under half
the list's colour, so text keeps 4.5:1 over anything (NogonKit's `BackgroundsTests` holds it against the brightest
each scene gets and against white). Cards keep their own colours. A light theme's lists, and any with Reduce
Transparency, stay solid; the scene shows around them, as in an iPad's or a Mac's empty preview. Sheets keep the
theme's own colours, and the bars and tabs stay the system's.
