---
title: Development
description: The layout of the capture-player repository, building the viewer, and the checks.
---

## Layout

| Path                                             | What                                                                                                                                                                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream/wabac.js/`, `upstream/replayweb.page/` | The two upstream repositories, imported with `git subtree --squash`, with capture-player's changes on top                                                                                                            |
| `src/`                                           | The server, copied from [replayweb-player](https://github.com/uraitakahito/replayweb-player): serves the viewer, proxies `/wacz/` out of an S3-compatible store, and answers page queries (`/q/`) for replay bundles |
| `scripts/build-viewer.sh`                        | Builds the viewer from `upstream/` on Node 24 into `public/`                                                                                                                                                         |
| `scripts/test-viewer.sh`                         | Runs the tests capture-player added under `upstream/wabac.js/test/`                                                                                                                                                  |
| `scripts/check-upstream.mjs`                     | Fails when a file changed under `upstream/` is missing from `NOTICE.md`                                                                                                                                              |
| `test/`                                          | The server's tests (vitest), against a stand-in store                                                                                                                                                                |
| `test-e2e/`                                      | The built viewer in headless Chrome, with BrowserHive WACZ files in `test-e2e/fixtures/`                                                                                                                             |
| `docs-site/`                                     | This site (Astro and Starlight)                                                                                                                                                                                      |

## Two Node versions

The server and the checks run on Node 26 (`.nvmrc`). The viewer builds on
Node 22–24, because upstream ReplayWeb.page's `engines` say `node <25`; each
upstream repository installs with its own yarn and lockfile, outside the pnpm
workspace.

```sh
pnpm install
NODENV_VERSION=24.15.0 pnpm run build:viewer   # the viewer, into public/
NODENV_VERSION=24.15.0 pnpm run test:viewer    # the tests capture-player added under upstream/
pnpm run check                                 # the server's checks (Node 26)
S3_BUCKET_URL=http://127.0.0.1:8333/browserhive node dist/main.js
```

`pnpm run check` runs, in order, what the `check` script in
[`package.json`](https://github.com/uraitakahito/capture-player/blob/main/package.json)
lists. It does not build the viewer.

## Browser tests

`pnpm run test:e2e` opens the built viewer (`public/`, from
`pnpm run build:viewer`) in headless Chrome. It uses `CHROME_PATH`, or else
Chrome for Testing 156 from the puppeteer cache (`~/.cache/puppeteer`). The
server and the tests run on Node 26.

## This site

```sh
pnpm run site:dev       # live preview
pnpm run site:check     # build, then check links and the en/ja pairs
```

Both serve under the base path: open `http://localhost:4321/capture-player/`.
Write links between pages as relative links (`../running/`); a link that starts
with `/` loses the base path. A page in English needs a page with the same file
name under `ja/`, and the other way round. `site:check` fails otherwise.

The viewer links to this site too: User Docs, About and the home screen use
`upstream/replayweb.page/src/capture-player-docs.ts`, and Archive Info links to
a heading. `site:check` finds every URL of this site written as a string in the
viewer's source and fails when it does not point to a built page, or to a
heading on it when it has `#`. Renaming a page or a heading the viewer links to
needs the viewer changed with it.

## CI

[`ci.yml`](https://github.com/uraitakahito/capture-player/blob/main/.github/workflows/ci.yml)
runs the server's checks, builds and tests the viewer, and builds the image and
probes a running container. `site.yml` runs `site:check`. `docs.yml` publishes
this site, and `release.yml` attaches the built viewer to a GitHub release, when
a `v*` tag is pushed.

## Merging an upstream pull

Pull requests that run `git subtree pull` must be merged with a merge commit,
not squashed: the next pull finds the previous import by the
`git-subtree-dir:` / `git-subtree-split:` lines in its commit message. The steps
are in [Following upstream](../upstream/).

## Releases

A release is a pull request titled `release: vX.Y.Z — summary` that also sets `version` in
`package.json` to `X.Y.Z`; `.github/workflows/release-version.yml` fails it when the two
differ. After it is merged, the merge commit on `main` gets the annotated tag `vX.Y.Z`.
Pushing the tag publishes this site and writes the GitHub release of that tag.

### The built viewer

[`release.yml`](https://github.com/uraitakahito/capture-player/blob/main/.github/workflows/release.yml)
builds the viewer from the tag on Linux and attaches two files to the release:

| File                                         | What                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `capture-player-viewer-vX.Y.Z.tar.gz`        | The six viewer files the server serves: `index.html`, `ui.js`, `sw.js`, `__version`, `SOURCE.txt`, `LICENSE` |
| `capture-player-viewer-vX.Y.Z.tar.gz.sha256` | The SHA-256 of the archive, as `sha256sum -c` reads it                                                       |

It is for programs that carry the viewer, such as
[capture-player-mac](https://github.com/uraitakahito/capture-player-mac). To check
what you took:

```sh
tag=vX.Y.Z
base=https://github.com/uraitakahito/capture-player/releases/download/$tag
curl -fLO "$base/capture-player-viewer-$tag.tar.gz" -O "$base/capture-player-viewer-$tag.tar.gz.sha256"
shasum -a 256 -c "capture-player-viewer-$tag.tar.gz.sha256"            # it arrived whole
tar -xzOf "capture-player-viewer-$tag.tar.gz" __version                # the tag, and in "revision" the start of the commit
git ls-remote https://github.com/uraitakahito/capture-player "refs/tags/$tag^{}"   # the commit of the tag
```

The hash shows that the archive arrived whole. It does not prove who built it: it
comes from the same place as the archive. Record it when you take the archive.

A tag without a release gets one when `release.yml` is started by hand from
`main` with the tag's name. The workflow never changes a release that exists. Releases
begin with v0.7.0; earlier tags have none.
