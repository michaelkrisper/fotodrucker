# CLAUDE.md

Fotodrucker: installable web app that prints photos on an Instax Mini Link over Web
Bluetooth. Vanilla JS (ES modules), no framework, no build step: the files in the repo
root are served as they are. CI publishes to https://fotodrucker.krisperapps.de/.
UI German; code, comments and commit messages English.

## Commands

Node 26 (`.nvmrc`) and Google Chrome. **No dependencies, not even for development**
(owner's decision): no `npm install`, no lockfile, no linter.

```sh
npm run serve                  # http://localhost:8080 (Web Bluetooth needs localhost or HTTPS)
npm test                       # node:test, printer simulated by tests/fake-printer.js
npm run test:e2e -- shots/     # headless Chrome, also offline; optional screenshots
adb reverse tcp:8080 tcp:8080  # then open localhost:8080 on the phone, with the real printer
```

## Architecture

- `js/protocol.js`: packets, pure functions. `js/printer.js`: connection, transfer,
  printing. `js/crop.js`: photo position on the film, pure. `js/image.js`: decoding,
  drawing, JPEG. `js/app.js`: everything that touches the page.
- Preview and print use the same `draw()`. The JPEG is always 600 x 800; a landscape
  film is turned clockwise for it.
- `sw.js` precaches every file (`SHELL`; `tests/sw.test.mjs` fails if one is missing) and
  answers from the cache only. The deploy stamps the cache name with a content hash and
  `js/version.js` with the release tag; never edit either by hand.
- Share menu: Android posts the photo to `./teilen`, the service worker puts it into the
  cache `fotodrucker-geteilt` and redirects to `./?geteilt`, `openShared()` takes it out.

## Rules and pitfalls

- As few taps as possible: open, choose, adjust, print. Browsers open the file dialog only
  after a tap, so it cannot appear by itself on start.
- `requestDevice()` needs a fresh click: in the print handler `connect()` comes first,
  before the JPEG is made.
- Bluetooth writes over 182 bytes vanish without an error (MTU 185); missing replies are the
  only sign. `LINKS` in `printer.js` falls back to smaller writes.
- Once the print command is out, a lost reply is not a failure: retrying would waste film.
  The film counter decides, and the user is asked to look if it did not change.
- START answers status 1 while the printer sets up a new film pack: wait, do not fail.
- Autoconnect (`getDevices`, `watchAdvertisements`) does not exist in every Chrome; the app
  uses it where available and shows the device dialog otherwise.
- The web server sends a strict CSP (`default-src 'self'`, no inline code); the browser test
  uses the same one.

## Workflow

- Every change starts with a GitHub issue. Branch `<issue>-<slug>` from `main`,
  open a PR with `Closes #<issue>`. Never push to `main` directly.
- PRs auto-merge (squash) once CI and the "Linked ticket" check pass; drafts are not merged.
- Versions exist only as git tags `vX.Y.Z`. Every merge to `main` tags the next patch;
  never edit version numbers in files. Minor/major releases: Actions -> Release.
- Merging to `main` deploys to https://fotodrucker.krisperapps.de/ automatically.
- Details: CONTRIBUTING.md.
