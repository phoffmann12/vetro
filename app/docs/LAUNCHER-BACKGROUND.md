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

> **Note.** `shuffle` makes an outbound call to `picsum.photos` while it is on — the one place Vetro reaches a third‑party server by itself. It happens only while the shuffle background is switched on. Use a colour or a single image instead if you would rather Vetro make no such call.

## Files

- `dock/src/Program.cs` — the background window, the mode parsing (`--background`), the over‑the‑black‑screen check and the shuffle pick.
- `dock/res/backgrounds/` — the bundled fallback images (packaged under `native/dock/res/backgrounds/`; `app/build.cjs` ships `.jpg` from `dock/res` as well as `.png`/`.tsv`).
- `app/service/dock-backgrounds.js` — the picsum fetcher and the pool cap.
- `app/service/dock.js` — the `background` setting (read, status, `--background` argument, `setBackground`).
- `app/service/plugin-launcher.js` — the `background` dashboard action and the fetch on the supervision tick.

## Not tried on every TV

Developed and seen working on a Q80A (QN90A‑class, Tizen 6.0): the image shows behind the bar over the empty TV source and changes on each open. The over‑the‑black‑screen detection depends on `current_fullscreen_appid` naming the live‑TV viewer; on a model that names it differently the background would stay hidden (never shown over a real app, which is the safe side). EFL's JPEG loader is assumed present (the dock already loads PNG icons).
