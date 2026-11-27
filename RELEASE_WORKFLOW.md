# Releasing Nick's VTT

Double-click `Publish-VTT-Update.bat` here, or `Release-VTT-Update.bat` in the adjacent `VTT App` folder. Choose check-only, patch, minor, major, a specific version, or retry of a built installer.

The publisher checks GitHub `main`, the public app and update feed, runs backend tests and client checks, builds the Windows installer, copies desktop source into this repository, commits and pushes selected source files, then uploads the installer and update manifest to R2. It asks for `RELEASE` immediately before the push and publication. The check-only option makes no source changes; the retry option republishes the already built release.

Requirements: Git, Node.js/npm, Docker CLI, the adjacent `VTT App` folder, R2 settings in this repository's ignored `.env`, and permission to push to `https://github.com/Maxingitout/NicksVTT.git`. The script does not commit `.env`, `server/data`, `node_modules`, generated installers, or the machine-only password file.

After publishing, test an installed older app with **Updates → Check for updates**, accept the download, restart, and verify login, map, character sheet, and token movement. The check-only option verifies the current public feed but cannot simulate installing a newer version when no newer version exists.

The live backend is a separate deployment. Rebuild it with `docker compose -f docker-compose.live.yml up -d --build` and verify the public service before releasing a desktop update that depends on new API behavior. Keep the Cloudflare tunnel running. If publishing fails after Git push, use the retry option to upload the already built installer without creating another version or commit.
