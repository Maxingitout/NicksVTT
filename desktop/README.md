# Nick's VTT desktop app

This folder packages the existing React/Pixi VTT interface as a Windows desktop application. The installed app contains the player interface and connects to the existing secured backend. R2 credentials remain on the backend and are never included in the app.

## Development

```powershell
npm install
npm run app
```

The default backend is `https://vtt.nicks-vtt.com`. Override it for a test run with:

```powershell
$env:VTT_SERVER_URL='http://localhost:8080'
npm run app
```

You can also launch the executable with `--server-url=https://your-vtt-host.example`.

## Build a Windows installer

```powershell
npm run package:win
```

The installer is written to `release`. It creates Start menu and optional desktop shortcuts.

## Automatic updates

Installed builds check for updates ten seconds after startup and every six hours. Players can also select **Updates → Check for updates** from the visible application menu. When an update downloads, the app offers to restart and install it or install it on exit.

Each release build generates these files in `release`:

- `latest.yml`
- `Nick's VTT Setup <version>.exe`
- `Nick's VTT Setup <version>.exe.blockmap`

Upload all three files to the public R2 prefix exposed at `https://assets.nicks-vtt.com/app-updates/windows/`. Keep older installers available until clients have completed their updates. Before producing an update, increase `version` in `package.json`; for example, change `0.1.0` to `0.1.1`, then run `npm run package:win`.

For the normal end-of-segment release, use the automated workflow:

```powershell
npm run release:r2
```

To publish an update, double-click `Publish-VTT-Update.bat` in the adjacent `VTT-DnD-Docker` Git repository. It asks for confirmation, shows build stages and live upload progress, and leaves the window open with a clear success or failure result.

This increments the patch version, builds the NSIS release, uploads and verifies the installer and blockmap, then publishes `latest.yml` last. Use `npm run release:r2 -- minor`, `-- major`, or `-- 1.2.3` when a different version change is required. It reads R2 credentials directly from `D:\Projects\VTT-DnD-Docker\.env`; credentials are not copied into this project or packaged application. The VTT launcher and Docker do not need to be running.

If an upload is interrupted after a successful build, run `npm run release:r2 -- retry`. This republishes the existing build without increasing its version again.

The updater feed can be overridden in the per-user `config.json` with an `updateUrl` field or for testing with the `VTT_UPDATE_URL` environment variable. Production releases should be Authenticode signed before public distribution.

The installed app stores its non-secret server setting in Electron's per-user application-data directory. Use **VTT → Server configuration** to locate it, edit `serverUrl`, and restart the app.

## Architecture

- `src`: the packaged React/Pixi user interface
- `electron/main.cjs`: locked-down desktop window and local API proxy
- Existing remote Node service: authentication, authorization, campaign state, and R2 access
- Cloudflare R2: map/token assets and encrypted backups

No backend `.env`, R2 key, database, or campaign backup is packaged into the player installer.
