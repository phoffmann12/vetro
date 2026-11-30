# Launcher background

[Back to Vetro UI](VETRO-UI.md) · [Build and deploy this fork](BUILD-AND-DEPLOY.md)

A TV with no antenna or cable signal shows Samsung's live‑TV app (`org.tizen.tv-viewer`) as a **black screen**. Because the Vetro launcher is a glass bar drawn over whatever app is on screen, pressing Home on such a TV leaves that black behind the bar. The **launcher background** fills it: while the launcher sits over the empty live‑TV screen, a colour or an image is drawn behind the bar instead of black. Over a real app (Netflix, an HDMI input, Samsung Home) the launcher stays transparent, so the app is still visible.

Off by default: without it nothing changes.

## What it does

- **Its own window.** The background is a separate full‑screen window, one layer below the launcher's, with `focus_skip` set so it never takes a remote key. The launcher's glass bar is drawn on top of it.
- **Only over the black screen.** When the launcher opens, it reads `memory/appfw/current_fullscreen_appid` and `memory/system/source_type`. The background is shown only when nothing is in front, or the live‑TV viewer is on the **TV tuner** (`source_type` 0, or unreadable). The same app also shows the HDMI inputs (13–16): an HDMI picture is never covered, and over any other app the background stays hidden. The check runs after the bar is already on screen, so it never slows the launcher coming up.
- **It follows the screen.** The check is repeated 1, 2 and 3 s after the launcher opens, while it is still on screen: when the launcher's Home guard closes Samsung's Home behind the dock (a Home press, or the power‑on takeover), the background comes up as soon as the live‑TV screen is underneath.
- **It goes with the bar.** When the launcher closes, the background hides too, so the live‑TV screen (or whatever is behind) comes back unchanged.
- **Custom launcher mode draws none of this**, like the rest of the dock.

## Modes

The value is the dock's `--background` start argument, set from the dashboard (`POST /dock {"action":"background","value":"…"}`) and kept in the launcher's state. A running launcher is restarted to apply it; a failed start puts the previous value back.

| Value | What is drawn |
| --- | --- |
| `off` / empty | No background (the default). |
| `shuffle` | A different royalty‑free image on each open (see below). |
| `#rrggbb` (or `rrggbb`) | A solid colour. |
| an absolute image path on the TV | That single image (jpg/png/gif/bmp), loaded once. |

## Shuffle: a different image each time

In `shuffle` mode the launcher picks a random image on **every open**, never the one shown last. The set is read fresh each time from two folders, so new images appear without a restart:

- **`native/dock/res/backgrounds/`** — images that ship in the package (an offline fallback, so the background is never empty even with no network). Three 1920×1080 royalty‑free photos ship by default.
- **`/home/owner/share/vetro/backgrounds/`** — images Vetro's service fetches at run time.

### The fetched pool (`app/service/dock-backgrounds.js`)

While the shuffle background is on, the launcher's supervision calls the fetcher on its slow tick. The fetcher:

- downloads a random image from **`https://picsum.photos/3840/2160`** (4K; the compositor renders at 1080 on the tested TVs, so it is smooth‑scaled down on screen), at most once every **20 minutes**;
- writes it atomically (`.tmp` then rename), so the launcher never reads a half‑written file;
- keeps only the **newest 10** images and deletes the rest, so the pool never grows without bound (≈20–50 MB of 4K JPEGs at most). Stray temp files are cleaned up too.

A failed fetch (no network, picsum down) leaves the pool as it was; the bundled images alone are then used.

> **Note.** `shuffle` makes an outbound call to `picsum.photos` while it is on. It happens only while the shuffle background is switched on. Use a colour or a single image instead if you would rather Vetro make no such call. (The weather below is the other third‑party call, to Open‑Meteo, only while a place is set.)

## Clock and weather on the background (fork addition, 2026-11-30)

A big clock with the date at the top left, and the weather at the top right: the temperature with a picture, the place and the sky in words, today's highest and lowest, and the next three days. It is drawn on the background's own window, above the image, so it shows exactly when the background shows (over the empty live‑TV screen) and never over an app. A soft dark band at the top keeps the white text readable on any photo. The texts are German.

```sh
curl -X POST http://<TV_IP>:8099/dock -H 'Content-Type: application/json' -d '{"action":"clock","on":true}'
curl -X POST http://<TV_IP>:8099/dock -H 'Content-Type: application/json' -d '{"action":"weather","city":"Köln"}'
```

- **`clock`** (`on`: true / false, off by default) adds the dock's `--clock <weather file>` start argument; the launcher is restarted to apply it. It needs a background (any mode): without one there is nothing to draw it on.
- **`weather`** sets the place: `{"city":"Köln"}` is looked up once with Open‑Meteo's geocoding (the best match is kept as `{name, lat, lon}` in the launcher's state), `{"name":"…","lat":…,"lon":…}` sets it directly, `{"city":null}` removes it (the clock then stands alone). The answer is the launcher status with `weather` and `weatherLast` (`{at, ok, error?, place}`, the last fetch).
- **The forecast** (`app/service/dock-weather.js`) comes from `https://api.open-meteo.com/v1/forecast` (no account, no key) with the place's coordinates, at most every **30 minutes** while the clock is on and a place is set, again after **5 minutes** when a fetch failed. It is written atomically to `/home/owner/share/vetro/weather.tsv` (`at`, `place`, `now`, up to four `day` lines, tab separated). A failed fetch keeps the last file; the launcher hides a forecast older than **3 hours**, so a TV without network shows the clock alone and never an old forecast.
- **The launcher** (`dock/src/Ui/InfoOverlay.cs`, words and file in `dock/src/Core/WeatherInfo.cs`) brings the clock to the minute and re‑reads the file when it changes, on each show and every 5 s while shown. Clock and date use the TV's own time zone (the same clock as the dock's small one). The weather pictures are drawn by `dock/tools/weather_icons.py` into `dock/res/weather/` (sun, moon, partly cloudy by day and night, cloud, fog, drizzle, rain, snow, thunder) with `dock/res/info_shade.png`, the band behind the text.


## Files

- `dock/src/Program.cs` — the background window, the mode parsing (`--background`), the over‑the‑black‑screen check and the shuffle pick.
- `dock/res/backgrounds/` — the bundled fallback images (packaged under `native/dock/res/backgrounds/`; `app/build.cjs` ships `.jpg` from `dock/res` as well as `.png`/`.tsv`).
- `app/service/dock-backgrounds.js` — the picsum fetcher and the pool cap.
- `app/service/dock.js` — the `background` setting (read, status, `--background` argument, `setBackground`).
- `app/service/plugin-launcher.js` — the `background` dashboard action and the fetch on the supervision tick; the `clock` and `weather` actions and the weather fetch (fork).
- `app/service/dock-weather.js`, `dock/src/Ui/InfoOverlay.cs`, `dock/src/Core/WeatherInfo.cs`, `dock/tools/weather_icons.py`, `dock/res/weather/` — the clock and weather (fork).

## Not tried on every TV

Developed and seen working on a Q80A (QN90A‑class, Tizen 6.0): the image shows behind the bar over the empty TV source and changes on each open. The over‑the‑black‑screen detection depends on `current_fullscreen_appid` naming the live‑TV viewer; on a model that names it differently the background would stay hidden (never shown over a real app, which is the safe side). EFL's JPEG loader is assumed present (the dock already loads PNG icons).
