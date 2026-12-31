---
title: Following upstream
description: Taking a new ReplayWeb.page or wabac.js release into upstream/.
---

capture-player imports Webrecorder's [wabac.js](https://github.com/webrecorder/wabac.js)
and [replayweb.page](https://github.com/webrecorder/replayweb.page) under
`upstream/` with `git subtree --squash`, and changes them. The files it changed
are listed in [NOTICE.md](https://github.com/uraitakahito/capture-player/blob/main/NOTICE.md).

## Current versions

| Upstream       | Version                                                        | Path                       |
| -------------- | -------------------------------------------------------------- | -------------------------- |
| replayweb.page | v2.5.8                                                         | `upstream/replayweb.page/` |
| wabac.js       | v2.28.3 (the version replayweb.page v2.5.8's `yarn.lock` pins) | `upstream/wabac.js/`       |

These are the same versions as in
[replayweb-player](https://github.com/uraitakahito/replayweb-player), which
serves the unmodified ReplayWeb.page as the compatibility replay. That way, a
difference between the two links comes only from capture-player's changes, not
from an upstream version difference.

Some of capture-player's changes change what a page looks like:

- When a BrowserHive WACZ holds the recorded random values
  (`random/values.jsonl`), capture-player gives the page's scripts the recorded
  values. A page that picks what to show at random may pick something else in
  replayweb-player, and what it picked at capture in capture-player.
- capture-player opens a BrowserHive WACZ page in the window it was captured in
  (`viewport` and `devicePixelRatios` in `browserhive:capture.settings` in
  `datapackage.json`). A page that picks image variants by the window's width,
  height, or DPR (device pixel ratio) asks, in replayweb-player, for the
  viewer's variants, which the archive may not hold; in capture-player it asks
  for the captured ones.
- The page list's images differ. Upstream's list looks images up only by the
  name `urn:thumbnail:<page URL>`, but a BrowserHive WACZ holds stage
  screenshots (`urn:browserhive:screenshot:<stage>:<document URL>`). The list
  in replayweb-player (port 8899 in the local dev stack) shows no image;
  capture-player (port 8897) shows the after-load screenshot on a document's row
  and the screenshot of the same stage on a snapshot's row.
- Frames in a snapshot differ. In a snapshot (`urn:browserhive:snapshot:`) from
  BrowserHive v31.2.0 on, a `<frame>` or `<iframe>` keeps its original `src` and
  holds the URI of its child frame's snapshot
  (`urn:browserhive:frame-snapshot:`) in `data-browserhive-snapshot`
  ([BrowserHive WARC Profile 1.5.0](https://uraitakahito.github.io/browserhive-warc-spec/1.5.0/#frame-snapshot-references)).
  replayweb-player does not read the attribute and shows the recorded document
  (as it loaded) in the frame. capture-player opens the frame on the child
  snapshot, so what a capture script added inside the frame appears only in
  capture-player. When a snapshot holds elements a capture script added
  (`data-capture-script`), capture-player's replay bar says
  "Elements added by capture scripts: N".
- A page that loads parts with a synchronous `XMLHttpRequest` (jQuery's
  `async: false`, for example) can miss those parts in replayweb-player and show
  them in capture-player (see
  [What it changes](../what-it-changes/#parts-a-page-loads-with-a-sync-xhr)).

## Upstream's `static/wombat*.js` is not served

`upstream/wabac.js/static/wombat.js` and `wombatWorkers.js` are prebuilt copies
kept in the upstream wabac.js repository (an old version that fixes
`window.devicePixelRatio` at 1). capture-player's build does not use them. The
wombat served to replayed pages is built by the `wombat` entry of
`upstream/wabac.js/webpack.config.cjs` from `@webrecorder/wombat` on npm
(3.11.6 now, with a patch; see step 4 below) and bundled into `sw.js` (it sets `devicePixelRatio` from
`wbinfo.pixel_ratio`). `scripts/build-viewer.sh` serves only `index.html`,
`ui.js` and `sw.js`. The copies are left in place so that they need not be
deleted again on every upstream pull.

## When a new version is out

`.github/workflows/upstream.yml` compares with the latest on npm once a week and
opens an issue when there is a newer version.

1. Make a worktree (do not work in the main checkout).
   ```sh
   git -C ~/projects/web-capture/capture-player fetch origin
   git -C ~/projects/web-capture/capture-player worktree add ~/projects/web-capture/tmp/cp-upstream -b chore/upstream-<version> origin/main
   ```
2. Find the wabac version that replayweb.page's `yarn.lock` pins in that version
   (`@webrecorder/wabac@npm:` in `git show v<version>:yarn.lock`).
3. Pull both. On conflicts, put the changes back on top.
   ```sh
   git subtree pull --prefix upstream/wabac.js https://github.com/webrecorder/wabac.js v<wabac version> --squash
   git subtree pull --prefix upstream/replayweb.page https://github.com/webrecorder/replayweb.page v<version> --squash
   ```
4. Check that `resolutions` (`portal:../wabac.js`) is still in
   `upstream/replayweb.page/package.json`, run `corepack yarn install` on
   Node 24 in `upstream/wabac.js/` and then in `upstream/replayweb.page/`.
   - For a conflict in `yarn.lock`, take upstream's file. It can bring back
     older versions that `main` had already moved past, so compare it with
     `main`'s entry by entry. Put back what goes into `sw.js` or `ui.js`, or
     what an advisory needs, at the version `main` has
     (`corepack yarn set resolution "<name>@npm:<range>" npm:<version>`), and run
     `corepack yarn dedupe <name>` where two versions had been merged into one.
   - `upstream/wabac.js/package.json` takes `@webrecorder/wombat` through a
     patch of one exact version (`.yarn/patches/`). When upstream moves wombat,
     that line conflicts: make the patch again for the new version
     (`corepack yarn patch @webrecorder/wombat`, then `patch-commit -s`), and
     write its path as `#./.yarn/patches/…`, not `#~/…`, or the install in
     `upstream/replayweb.page/` cannot find it. The patch makes three changes:
     it removes the `return;` that stops a sync XHR (t-xm8s); it treats an
     iframe whose `src` attribute is the empty string as blank in
     `initIframeWombat` (CAPTURE-578); and it reloads also when a page reads the
     `status` of a sync XHR, does not keep a response that is not a success, and
     stops after 4 reloads in a row (`src/syncxhr.js` and `src/wombat.js`,
     CAPTURE-615). `corepack yarn patch` without a flag gives the package
     without any of them, so a `patch-commit -s` after editing one place drops
     the others. For the same version, run
     `corepack yarn patch @webrecorder/wombat@npm:<version>`, apply the current
     patch file in the folder it gives with `patch -p1`, then edit (`-u` is
     meant to apply the current changes, but on 2026-12-26 it did not; if you
     use it, check that the wombat source in that folder holds every
     `capture-player:` change). On a new version, make the changes
     that do not apply by hand. After `patch-commit -s`, check that the patch
     file holds a hunk for every change. Carry all three into the new version, or drop
     one when upstream has made the same change (and drop its check in
     `scripts/build-viewer.sh` with it). `scripts/build-viewer.sh` stops when the
     built `sw.js` does not hold all three changes.
5. Compare a build without capture-player's changes byte for byte with
   `index.html` and `ui.js` of that `replaywebpage` version on npm, and with
   `dist/sw.js` of that `@webrecorder/wabac` version (they were the same for
   v2.5.0 on 2026-11-12, and for v2.5.8 with wabac.js v2.28.3 on 2026-12-24).
   The `sw.js` inside `replaywebpage` is minified once more, so it differs.
6. Run `pnpm run check` (it includes `check:upstream`) and the viewer build
   (`NODENV_VERSION=24.15.0 pnpm run build:viewer`). Advisories for upstream's
   dependencies do not show in `pnpm audit`. For the runtime dependencies (what
   the shipped `ui.js` and `sw.js` are built from), run
   `node scripts/audit-upstream.mjs` (the same check as the daily audit). For
   the build tools, run `corepack yarn npm audit` in `upstream/*/`.
   - Also check that every package `upstream/*/src/` imports is listed under
     `dependencies` in its `package.json`. `audit-upstream.mjs` only sees what
     `dependencies` reach, so a bundled package that is not listed there would
     be missed.
7. Update the versions in `NOTICE.md` and on this page
   (`docs-site/src/content/docs/upstream.md` and `ja/upstream.md`).
8. **Merge the pull request with a merge commit (do not squash).**
   `git subtree pull` looks for the `git-subtree-dir:` and
   `git-subtree-split:` lines of the previous import's commit message in the
   history. Squashing removes them from `main`.
9. After the release (minor), move capture-ledger's `.upstream/capture-player`
   forward.

## Advisories for dependencies in `upstream/`

Advisories for the two lockfiles in `upstream/` (`upstream/wabac.js/yarn.lock`
and `upstream/replayweb.page/yarn.lock`) are not fixed through Dependabot pull
requests. Dependabot security updates are turned off for this repository
(2026-12-23). Dependabot alerts stay on, so the advisories show on the
repository's Security page.

- Advisories for the **runtime dependencies** (what the shipped `ui.js` and
  `sw.js` are built from) turn the daily audit red
  (`scripts/audit-upstream.mjs`, run by `.github/workflows/audit.yml`). When it
  is red, fix it by hand, like any other change under `upstream/`.
  - If the lockfile already holds a fixed version, run
    `corepack yarn dedupe <name>` in that directory.
  - If `upstream/wabac.js/package.json` changes too, make
    `upstream/replayweb.page/yarn.lock` follow (it mirrors wabac's dependencies
    through `portal:`). Otherwise the viewer build fails at
    `yarn install --immutable`. Run `corepack yarn install` in
    `upstream/replayweb.page/` on Node 24 and commit the result.
  - List the changed files in `NOTICE.md`. The two lockfiles and
    `upstream/wabac.js/package.json` already have rows; move their dates and
    descriptions forward.
  - Only an advisory that cannot be fixed here and has been checked not to
    reach what is shipped goes into the exceptions in
    `scripts/audit-upstream-rules.mjs`, with why and when to remove it (for
    example, what electron-updater pulls in: only the Electron app, which is not
    shipped, uses it).
- Advisories for the **build and test tools** (`devDependencies`) are not in
  what is shipped. The audit does not look at them. They stay as alerts and are
  looked at when upstream is pulled.
- The next time upstream is pulled, `yarn.lock` may conflict: see step 4 above.

Security updates were turned off for three reasons.

- Dependabot's pull requests were almost all for build tools (of the 38 opened in
  the six weeks from 2026-11-11, three were for runtime dependencies).
- For dependencies it could not update, the `Dependabot Updates` run kept failing
  after pushes that changed a lockfile and after new advisories. The 17 pairs of
  dependency and directory that failed in `upstream/` never succeeded once in
  those six weeks (in 16 a parent dependency holds an old range; in one, yarn
  failed on `portal:`).
- GitHub's documentation shows no setting that reliably leaves out `upstream/`
  alone. According to it, `exclude-paths` in `dependabot.yml` only applies to
  version updates.

The setting covers the whole repository, so no security pull requests come for
the root `pnpm-lock.yaml` either. The same audit watches the root dependencies
with `pnpm audit`.

The Dependabot pull requests that were open at that time were closed by hand.
Turning the setting back on is expected to bring the pull requests and the runs
back for the open alerts. A version whose pull request was closed does not come
back unless that pull request is reopened.

## Sending a change upstream

The DER signatures that do not verify would help upstream too (replayweb.page
issue #520 is a close symptom). Upstream's README asks for an issue before a
pull request. Sending one is an outward action, so the maintainer decides.
