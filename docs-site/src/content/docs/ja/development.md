---
title: 開発
description: capture-player の repo の置き場、ビューアの build、検査。
---

## 置き場

| path                                             | 何か                                                                                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream/wabac.js/`・`upstream/replayweb.page/` | 上流の 2 つの repo。`git subtree --squash` で取り込み、capture-player の直しを載せた物                                                                                             |
| `src/`                                           | [replayweb-player](https://github.com/uraitakahito/replayweb-player) から写した server。ビューアを配り、S3 互換の保管庫から `/wacz/` を中継し、合本のページの問い（`/q/`）に答える |
| `scripts/build-viewer.sh`                        | `upstream/` からビューアを Node 24 で `public/` に build する                                                                                                                      |
| `scripts/test-viewer.sh`                         | capture-player が `upstream/wabac.js/test/` に足した試験を流す                                                                                                                     |
| `scripts/check-upstream.mjs`                     | `upstream/` の下で変わったファイルが `NOTICE.md` に無ければ落ちる                                                                                                                  |
| `test/`                                          | server の試験（vitest）。代役の保管庫に当てる                                                                                                                                      |
| `test-e2e/`                                      | build したビューアを headless の Chrome で開く試験。BrowserHive WACZ は `test-e2e/fixtures/`                                                                                       |
| `docs-site/`                                     | このサイト（Astro と Starlight）                                                                                                                                                   |

## Node のバージョンは 2 つ

server と検査は Node 26 で動きます（`.nvmrc`）。ビューアは Node 22〜24 で build します。上流の ReplayWeb.page の `engines` が `node <25` だからです。上流の 2 つの repo は、それぞれ自分の yarn と lockfile で入れ、pnpm の workspace には入れません。

```sh
pnpm install
NODENV_VERSION=24.15.0 pnpm run build:viewer   # ビューアを public/ に
NODENV_VERSION=24.15.0 pnpm run test:viewer    # capture-player が upstream/ に足した試験
pnpm run check                                 # server の検査（Node 26）
S3_BUCKET_URL=http://127.0.0.1:8333/browserhive node dist/main.js
```

`pnpm run check` は、[`package.json`](https://github.com/uraitakahito/capture-player/blob/main/package.json) の `check` に並ぶ物を順に流します。ビューアは build しません。

## ブラウザの試験

`pnpm run test:e2e` は、build したビューア（`pnpm run build:viewer` の `public/`）を headless の Chrome で開きます。Chrome は `CHROME_PATH`、無ければ puppeteer の置き場（`~/.cache/puppeteer`）の Chrome for Testing 156 を使います。server と試験は Node 26 で動きます。

## このサイト

```sh
pnpm run site:dev       # 書きながら見る
pnpm run site:check     # build して、リンクと en・ja の対を照らす
```

どちらも base の下に出ます。`http://localhost:4321/capture-player/` を開いてください。ページどうしのリンクは相対で書きます（`../running/`）。`/` で始まるリンクは base が抜けます。英語のページには、`ja/` の下に同じファイル名のページが要り、逆も同じです。無いと `site:check` が落ちます。

ビューアもこのサイトを指します。User Docs・About・ホームの画面は `upstream/replayweb.page/src/capture-player-docs.ts` を使い、Archive Info は見出しを指します。`site:check` は、ビューアの source に字で書いたこのサイトの URL をみな拾い、建てたページを指していない時と、`#` があってそのページにその見出しが無い時に落ちます。ビューアが指すページや見出しの名を替える時は、ビューアも一緒に直します。

## CI

[`ci.yml`](https://github.com/uraitakahito/capture-player/blob/main/.github/workflows/ci.yml) は、server の検査、ビューアの build と試験、image の build と動いているコンテナへの問いを流します。`site.yml` は `site:check` を流します。`v*` のタグが push されると、`docs.yml` がこのサイトを公開し、`release.yml` が build したビューアを GitHub の release に添えます。

## 上流の取り込みの merge

`git subtree pull` を流す PR は、squash せず merge commit で入れます。次の取り込みは、前の取り込みの commit の文の `git-subtree-dir:`・`git-subtree-split:` の行で前の取り込みを探すためです。手順は[上流への追随](../upstream/)にあります。

## リリース

リリースは、題が `release: vX.Y.Z — 要約` の PR です。同じ PR で `package.json` の `version` を `X.Y.Z` に上げます。2 つが食い違うと `.github/workflows/release-version.yml` が赤にします。merge した `main` の commit に注釈タグ `vX.Y.Z` を打ちます。タグを push すると、このサイトが公開され、そのタグの GitHub の release が書かれます。

### build したビューア

[`release.yml`](https://github.com/uraitakahito/capture-player/blob/main/.github/workflows/release.yml) は、タグのソースからビューアを Linux で build し、release に 2 つのファイルを添えます。

| ファイル                                     | 何か                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `capture-player-viewer-vX.Y.Z.tar.gz`        | server が配るビューアの 6 つ（`index.html`・`ui.js`・`sw.js`・`__version`・`SOURCE.txt`・`LICENSE`） |
| `capture-player-viewer-vX.Y.Z.tar.gz.sha256` | 上の SHA-256。`sha256sum -c` が読む形                                                                |

[capture-player-mac](https://github.com/uraitakahito/capture-player-mac) のように、ビューアを中に持つプログラムのための物です。取った物は、次のように確かめます。

```sh
tag=vX.Y.Z
base=https://github.com/uraitakahito/capture-player/releases/download/$tag
curl -fLO "$base/capture-player-viewer-$tag.tar.gz" -O "$base/capture-player-viewer-$tag.tar.gz.sha256"
shasum -a 256 -c "capture-player-viewer-$tag.tar.gz.sha256"            # 壊れずに届いたか
tar -xzOf "capture-player-viewer-$tag.tar.gz" __version                # 元のタグと、commit の頭の字（revision）
git ls-remote https://github.com/uraitakahito/capture-player "refs/tags/$tag^{}"   # タグの commit
```

ハッシュで分かるのは、壊れずに届いたことです。誰が build したかの証明にはなりません（同じ所から取るため）。取った時に控えておいてください。

release の無いタグには、`release.yml` を `main` から手で起こし、タグの名を渡すと release が付きます。この workflow は、もう在る release を変えません。release は v0.7.0 からで、それより前のタグには在りません。
