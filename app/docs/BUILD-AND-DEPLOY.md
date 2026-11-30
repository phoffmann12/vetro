# Build and deploy a fork build

[Back to Vetro](../../README.md) · [Install (upstream)](INSTALLATION.md)

How to build this fork from source and install it on a TV that already runs Vetro with root. This is the workflow used to ship the [launcher background](LAUNCHER-BACKGROUND.md) and other local changes. It assumes the TV is already rooted (Developer Mode on, Host PC IP `127.0.0.1`, root agent connected) and that Apps2Samsung has made a **Partner** certificate for the TV.

Vetro needs a **Partner‑level** signature for its root integration; a Public signature installs but does not get boot execution. Keep that in mind at every signing step below.

## Tooling

The launcher (`dock/`) is a **portable .NET Core 3.1 DLL** — not a native ARM binary — that calls EFL through P/Invoke on the TV. The TV's own `dotnet` runs it; the TV's runtime is **3.1** (seen in the root preflight), so the DLL must target `netcoreapp3.1`. Building needs only the .NET SDK and Node — no Tizen SDK, no cross‑compile.

On NixOS the toolchain comes from `nix-shell`. .NET 6 is marked insecure (EOL) in nixpkgs but builds 3.1 fine, so allow it for the one call:

```sh
export NIXPKGS_ALLOW_INSECURE=1   # for dotnet-sdk_6 only
```

## 1. Build the launcher DLL

```sh
cd dock
NIXPKGS_ALLOW_INSECURE=1 nix-shell -p dotnet-sdk_6 --run 'dotnet build -c Release Launcher.csproj'
cp bin/Release/netcoreapp3.1/tvlauncher-dotnet.dll \
   bin/Release/netcoreapp3.1/tvlauncher-dotnet.runtimeconfig.json \
   ../app/native/dock/
```

`dock/build.sh` does the same. The images in `dock/res/` (including `dock/res/backgrounds/`) are packaged from there by `app/build.cjs` at the next step. Skip this step if you changed only service (`app/service/*.js`) or rooting files.

## 2. Build the signed package

`rooting/build.cjs` assembles the app sources, the root payloads and the launcher DLL into one `.wgt` and signs it. First install its signing dependencies (once):

```sh
cd rooting/on-boot-probe
nix-shell -p nodejs git --run 'npm ci'
```

Then build, signing with the **Partner** certificate Apps2Samsung already made for the TV (it lives in the Apps2Samsung data folder with its own `password.txt`). Supply the paths and password through the environment so they never reach the command line or the repo:

```sh
cd /path/to/vetro
CERT="$HOME/.local/share/apps2samsung/data/Certificate/<profile> - Partner"
export AUTHOR_P12="$CERT/author.p12"
export DIST_P12="$CERT/distributor.p12"
export AUTHOR_PW="$(tr -d '\n\r' < "$CERT/password.txt")"
export DIST_PW="$AUTHOR_PW"
export OUT="$HOME/vetro.wgt"
nix-shell -p nodejs --run 'node rooting/build.cjs'
```

The result is a Partner‑signed `~/vetro.wgt`. (You can also leave signing to Apps2Samsung and sign on install instead; the TV ultimately needs the Partner signature either way.)

## 3. Install on the TV

With Host PC IP at `127.0.0.1` the TV answers SDB only through **TV‑Store's relay**, so Apps2Samsung sends the package to TV‑Store, which installs it after you confirm on the TV. The package arg must be a real file the Apps2Samsung sandbox can read — keep it in your home folder, not `/tmp`.

```sh
apps2samsung-cli install "$HOME/vetro.wgt" --tv <TV_IP> --partner --allow-root
```

Then **on the TV**: TV‑Store shows the file — press **Install**, choosing the **Partner sign** option. (TV‑Store signs with its own certificate; the Partner option is what keeps root working. Do not install it Public‑signed.)

This is an update of the running Vetro (same app id `vetrotvapp.app`): root and the Host PC IP stay, no restart or IP change is needed. The service restarts with the new code and relaunches the launcher with the new DLL.

### Alternative: direct SDB (no TV‑Store prompt)

If you would rather not press Install on the TV, install over SDB instead — but it needs Host PC IP pointed back at the computer:

1. On the TV: Apps → `12345` → set **Host PC IP** to the computer's address → restart the TV.
2. `apps2samsung-cli install "$HOME/vetro.wgt" --tv <TV_IP> --partner --allow-root` (now over direct SDB, Partner‑signed, no prompt).
3. On the TV: set **Host PC IP** back to `127.0.0.1` → restart the TV (so the root helper and the relay come back).

## 3b. Updates without TV‑Store (the fork's update key)

Once a TV runs a package built from this fork (installed once as above), later versions go on **without TV‑Store and without pressing anything on the TV**. Vetro's own self‑updater replaces its files as root, restarts, and puts the old files back by itself if the new version does not come up (`app/docs/UPDATING.md`). It takes only bundles signed with the key in `app/service/update-key.js`, which in this fork is the fork's own:

```sh
# build the launcher DLL first if dock/ changed (step 1); service and rooting files are taken from the tree as they are
nix-shell -p nodejs --run 'node rooting/fork-update.cjs <TV_IP> --check'   # what would change, nothing sent
nix-shell -p nodejs --run 'node rooting/fork-update.cjs <TV_IP>'           # send it and wait for the confirmation
```

- **The private key** is `~/.local/share/vetro-fork/update-private.pem` (or `VETRO_UPDATE_KEY`), made once with `node rooting/release.cjs keygen ~/.local/share/vetro-fork`. It is never committed. **Keep a backup of it**: without it, the next version must go through TV‑Store again with a new key pair.
- **Version numbers:** each bundle gets the next fork build of the release in `app/package.json`: 0.7.2 → 0.7.201, 0.7.202 … 0.7.299; after a merge of upstream 0.7.3, 0.7.301. Only `build-info.js` carries it (`VETRO_VERSION`); the committed version stays the release. The updater takes only a newer version.
- **Still through TV‑Store:** a change to `config.xml` (privileges, service flags; raise `shell` in `build-info.js`), or a TV that still has another update key (the script says so: *The TV refused the signature*).
- **Pairing:** with dashboard pairing on, give a script key from the dashboard as `VETRO_API_KEY`.
- **Upstream's updates** are refused by a TV with this build (other key). They come into the fork by merging upstream, then go out with this script.

## 4. Verify and configure

```sh
curl -s http://<TV_IP>:8099/status   # "agent":{"connected":true,"uid":0}
curl -s http://<TV_IP>:8099/dock     # fields of your build, e.g. "background":null
```

Settings added by a build are driven from the dashboard or its API, for example the launcher background:

```sh
curl -X POST http://<TV_IP>:8099/dock -H 'Content-Type: application/json' \
     -d '{"action":"background","value":"shuffle"}'
```

## Tests

Run the suites for what you touched before building:

```sh
nix-shell -p nodejs --run 'node app/tests/run.cjs'                     # the service/app
nix-shell -p nodejs --run 'node rooting/tests/run.cjs'                 # the root integration
nix-shell -p dotnet-sdk_10 --run 'dotnet run --project dock/tests'     # the launcher's pure logic (Core/), on the desktop
```

On NixOS **13 suites fail in the unchanged upstream tree too** (seen 2026-11-28 at 2ee0456): they run shell scripts with a hard‑coded `PATH=/usr/bin:/bin` (where NixOS has no `sed` or `head`), need `openssl`, or expect temporary paths a `nix-shell` moves. Adding tools to `nix-shell -p` does not help for the ones that set `PATH` themselves. To tell your failures from these, run the same files on the base commit in a worktree and compare:

```sh
git worktree add /tmp/vetro-base 2ee0456
ln -s "$PWD/rooting/on-boot-probe/node_modules" /tmp/vetro-base/rooting/on-boot-probe/node_modules
# run each tests/*.test.cjs in both trees and diff the FAIL lines; only the new ones are yours
git worktree remove /tmp/vetro-base
```

The 13: `app/tests/` `diagnostic-firmware`, `dock-home-picture`, `hbbtv-link`, `home-cleanup`, `key-guides`, `leftovers`, `tvstore-onboot`, `youtube-flow`, `youtube-plugin`, `youtube-proxy`, `youtube-tile`, and `rooting/tests/` `injection`, `root-preflight-capture`.

## Pill pictures

The launcher's pills (`dock/res/icons/*.png`, 232×48) are drawn by `dock/tools/system_icons.py` in Helvetica Bold. Where Helvetica is missing, give a compatible font; TeX Gyre Heros Bold reproduces the shipped pills to the pixel:

```sh
cd dock/tools
nix-shell -p "python3.withPackages(ps: [ps.pillow])" gyre-fonts --run '
  export PILL_FONT=$(find /nix/store -maxdepth 6 -iname texgyreheros-bold.otf | head -1)
  python3 -c "import system_icons as s; s.render(\"picture\", \"../res/icons/picture.png\")"'
```

## Checking what runs on the TV

- `/dock` and `/status` show the fields a build adds (for example `background`, `pictureRefresh`), so a missing field means the old build still runs.
- Rebuilding from the same tree gives the same package: compare `unzip -Z1` lists and file contents (signatures differ every time).
- .NET keeps string literals in UTF‑16, so look for one in the launcher DLL with `grep -caP 't\x00a\x00k\x00e\x00...'`, not a plain `grep`.
