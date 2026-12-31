# Release Exile Tray Test

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

The public release tag for this version is `v0.5.9`.

Releases are published manually. The GitHub Actions workflow in `.github/workflows/release.yml` is kept for later, but a token without workflow scope cannot push that file.

## Manual release

1. Install Node.js 22 and Git.
2. From the source tree:

```bash
npm ci
npm test
npm run dist:win
```

This source builds the test flavor by default. To build the stable flavor later, set `"flavor": "stable"` in `flavor.json` before `npm run dist:win`.

3. Confirm these files exist:

- `release/ExileTrayTest-0.5.9-win-x64.exe`
- `release/ExileTrayTest-0.5.9-win-x64.exe.blockmap`
- `release/ExileTrayTest-0.5.9-portable.exe`
- `release/latest.yml`
- `release/plugins/z-trade-expedition-0.5.9.zip`
- `release/plugins/z-trade-altars-0.5.9.zip`
- `catalog/plugins.json`

4. Run `node scripts/verify-catalog.mjs` and confirm it reports that the catalog checksums match.
5. Commit `catalog/plugins.json` if the checksums changed, and push that commit to `main` before publishing the release.
6. Create a GitHub Release named `v0.5.9` and upload the Setup exe, its blockmap, the portable exe, `latest.yml`, and both plugin zip files.
7. If the portable build also produced a `.blockmap`, upload that too. The Windows zip build can be uploaded as well.

`catalog/plugins.json` must be on the `main` branch. The app reads that file from `https://raw.githubusercontent.com/hzylola/exile-tray-test/main/catalog/plugins.json`. The checksums in that file must match the plugin zip files attached to the release.

The plugin zip files are packed with fixed timestamps so a rebuild can keep the same checksums. If a rebuild changes a checksum, update `catalog/plugins.json` before publishing.

Do not upload source maps, `win-unpacked`, or local test screenshots.

## After publishing

- The Setup build reads `latest.yml` from the latest GitHub Release and can update itself.
- The portable build only notifies and links to the release page.
- Plugin updates download the zip named in the catalog and install it only when the SHA-256 checksum matches.
- Awakened PoE Trade and Exiled Exchange 2 continue to come from their own official GitHub releases.
