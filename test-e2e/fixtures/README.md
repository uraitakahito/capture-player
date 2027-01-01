# e2e の見本

最初の表の見本は、BrowserHive が dev の一式（capture-fixtures のページ）で撮った WACZ を 2026-11-12 に保管庫から読んだ物と、
それを替えた物。後ろの節（合本・乱数の記録・撮った時の窓）の見本は、撮り方と日が違うので、由来を節ごとに書く。

| ファイル                         | 元                                                                                                                                                                                                                                                                                                  | 何を見るか                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `snapshots.wacz`                 | `409d7ff3-…_e895a212-….wacz`（`/plain-html`）                                                                                                                                                                                                                                                       | 写しの 2 行（after-load・after-behaviors）                        |
| `signed-der.wacz`                | `snapshots.wacz` の `datapackage-digest.json` を、wacz-signer v0.9.0 の DER の署名に替えた物                                                                                                                                                                                                        | DER の署名を照合できる                                            |
| `signed-tampered.wacz`           | `signed-der.wacz` の署名の 11 バイト目の 1 ビットを反転                                                                                                                                                                                                                                             | 照合に落ち、invalid に数える                                      |
| `truncated-document.wacz`        | `c1208b32-…__e2e.wacz`（BrowserHive の e2e。文書が `WARC-Truncated: length`・本文 0 バイト）                                                                                                                                                                                                        | 本文を残さなかった文書の帯                                        |
| `no-browserhive.wacz`            | `snapshots.wacz` の `datapackage.json` から `browserhive:capture` だけを抜いた物                                                                                                                                                                                                                    | BrowserHive の欄が出ない（BrowserHive WACZ でない WACZ の代わり） |
| `snapshots-capture-scripts.wacz` | `snapshots.wacz` の時点の名 `after-behaviors` を `after-capture-scripts` に、名乗るバージョンを WACZ Profile 1.30.0・WARC Profile 1.8.0 に替えた作り物（`node test-e2e/fixtures/derive-capture-scripts.ts` で作る。替えたレコードの長さと digest、索引、resources の hash は計り直す。CAPTURE-506） | 新しい名の写しの行も同じ題「Snapshot after capture scripts」      |

署名の証明書は、試験のためだけに `wacz-signer init --domain signer.example.invalid` で作った自己署名の CA の物。

## 署名の後に中身を替えた物と、署名した物の合本（`signed-changed-*.wacz`・`bucket/signed/`・CAPTURE-69）

`signature.test.ts` が使う。どれも `signed-der.wacz` から `node test-e2e/fixtures/derive-signed.ts` で作る（署名し直さない。
`datapackage-digest.json` はそのまま。変えないエントリは圧縮したバイト列をそのまま写すので、何度流しても同じバイト列）。

| ファイル                                           | 元                                                                                                                                                | 何を見るか                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `signed-changed-package.wacz`                      | `signed-der.wacz` の `datapackage.json` の `wacz_version` を 1.1.1 から 1.1.2 に替えた物                                                          | 署名した hash と実の hash が合わず、署名も invalid に数える                                                                   |
| `signed-changed-pages.wacz`                        | `signed-der.wacz` の `pages/pages.jsonl` の初めの `"title":"ok"` を `"OK"` に替えた物                                                             | pages.jsonl を invalid に数え、署名は有効のまま                                                                               |
| `signed-changed-digest.wacz`                       | `signed-der.wacz` の `datapackage-digest.json` の外側の `hash` の最後の字を替えた物                                                               | 署名した hash と合わず、「not signed」でなく署名を invalid に数える                                                           |
| `signed-no-package.wacz`                           | `signed-der.wacz` から `datapackage.json` を抜いた物                                                                                              | 署名が覆う物が無く、署名を invalid に数える                                                                                   |
| `signed-no-digest.wacz`                            | `signed-der.wacz` から `datapackage-digest.json` を抜いた物                                                                                       | not signed と数える                                                                                                           |
| `signed-broken-digest.wacz`                        | `signed-der.wacz` の `datapackage-digest.json` の JSON を崩した物（`"signedData"` の閉じる `"` を `\` に）                                        | 署名が読めず、not signed と数える                                                                                             |
| `signed-broken-cert.wacz`                          | `signed-der.wacz` の `datapackage-digest.json` の証明書の base64 の初めの 4 字を `!!!!` に替えた物                                                | 署名は読めるが照合で投げ、署名を invalid に数える                                                                             |
| `signed-no-pages.wacz`                             | `signed-der.wacz` から `pages/pages.jsonl` を抜いた物（`datapackage.json` は挙げたまま）                                                          | 無い file を「まだ」でなく「missing」と数える                                                                                 |
| `signed-other-domain.wacz`                         | `signed-der.wacz` の `datapackage-digest.json` の `signedData.domain` だけを `other.example.invalid` に替えた物（署名は hash だけを覆うので通る） | 名乗る名が証明書の CN と合わず、どちらの名も確かめた名として出さない                                                          |
| `bucket/signed/{a,b}.wacz`                         | `signed-der.wacz` の写し                                                                                                                          | 合本の正しい 2 本（`replay.json`）                                                                                            |
| `bucket/signed/tampered.wacz`                      | `signed-tampered.wacz` の写し                                                                                                                     | 合本の中の、署名を壊した 1 本（`mixed.json`）                                                                                 |
| `bucket/signed/other-domain.wacz`                  | `signed-other-domain.wacz` の写し                                                                                                                 | 包んだ file の見本の元                                                                                                        |
| `bucket/signed/no-pages.wacz`・`missing-file.json` | `signed-no-pages.wacz` の写しと、`a.wacz` と並べた JSON の合本                                                                                    | 欠けた file の在る WACZ を「Missing files in」に名指し、無効と言わない                                                        |
| `bucket/signed/changed-package.wacz`               | `signed-changed-package.wacz` の写し                                                                                                              | 合本の中の、datapackage.json を替えた 1 本（`mixed.json`）                                                                    |
| `signed-broken-pages.wacz`                         | `signed-der.wacz` の `pages/pages.jsonl` の初めのページの行の `"title":"ok"` を `"title":ok` に替えた物（JSON でない）                            | 取り込みが途中で落ちる（`bucket/signed/broken-pages.wacz` に写し、`a.wacz` と並べた `broken-pages.json` で使う。CAPTURE-590） |

## 元の WACZ を包んだ 1 つの file（`wrapped-*.multi.wacz`・CAPTURE-33）

`signature.test.ts` が使う。`bucket/signed/` の写しから `node test-e2e/fixtures/derive-wrapped.ts` で作る（capture-ledger
v0.133.0 の `GET /api/crawls/:id/replay-bundle/wacz` と同じ形: 中の WACZ はバイトのまま無圧縮・外の `datapackage.json` は
`profile: multi-wacz-package`・外の `datapackage-digest.json` は無い。時刻を決めて組むので、何度流しても同じバイト列）。

| ファイル                                                          | 元                                                                                                                                         | 何を見るか                                                                                        |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `wrapped-signed.multi.wacz`                                       | `bucket/signed/{a,b}.wacz` を包んだ物                                                                                                      | 外は署名していないと言い、中の署名を 2 of 2・署名の者を出す                                       |
| `wrapped-mixed.multi.wacz`                                        | `bucket/signed/{a,tampered}.wacz` を包んだ物                                                                                               | 中の署名を 1 of 2 と言い、壊れた物を中の名（tampered.wacz）で挙げる                               |
| `wrapped-outer-signed.multi.wacz`                                 | `bucket/signed/{a,b}.wacz` を包み、外に `a.wacz` の `datapackage-digest.json` を写した物                                                   | 外の署名は外の `datapackage.json` を覆わず無効。「not signed itself」と言わず、this file と名指す |
| `wrapped-other-domain.multi.wacz`                                 | `bucket/signed/other-domain.wacz` 1 本を包んだ物                                                                                           | 中の署名は通るが、名乗る名が証明書の CN と合わないので「signed by」に出さない（CAPTURE-69）       |
| `wrapped-unsigned.multi.wacz`・`wrapped-partly-signed.multi.wacz` | `bucket/signed/unsigned-{1,2}.wacz`（`snapshots.wacz` の写し）を包んだ物と、`a`・`tampered`・`unsigned-1` を包んだ物                       | 署名の無い WACZ を「有効でない」に数えず、署名の無い数を分けて言う                                |
| `bucket/signed/wrapped.multi.wacz`・`wrapped-in-json.json`        | `wrapped-signed.multi.wacz` の写しと、それと `tampered.wacz` を並べた JSON の合本                                                          | ふつうの WACZ を数から落とさず、包んだ file の署名の無さを not signed に数えない                  |
| `wrapped-cut-{boundary,middle,end}.multi.wacz`                    | `wrapped-signed.multi.wacz` を、中の `a.wacz` と `b.wacz` の境・`b.wacz` の途中・外の終わりの記録の中（末尾の 5 バイトを落とす）で切った物 | 落とすのが途中で切れた file。空の file として開かず、切れていると言う（`incomplete-zip.test.ts`） |

## 合本（`bucket/`・CAPTURE-245）

`frames.test.ts` が使う。`bucket/` を保管庫の代わりに配り（`startViewer(<配信>/bucket)`）、`/wacz/` と `/q/` を通す。

| ファイル                                                                                   | 元                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bucket/frames/*.wacz`（6 本）                                                             | capture-fixtures v0.35.0 の `/links/frameset`・`/links/iframe`・`/links/leaf/1`・`/links/leaf/3`・`/links/hub`・`/links/leaf/2` を、手元の BrowserHive（枝 `feat/c245-frame-links` の dist・Chrome for Testing 156）で 1 本ずつ撮った物。2026-11-12。ページは `127.0.0.1:18185` で配った |
| `bucket/org/test/crawls/00000000-0000-4000-8000-000000000245/r1/pages.json`・`replay.json` | capture-ledger が書く形（`pagesQueryUrl` つき・クロールの id は 1 つ・`isSeed` は frameset だけ）に、6 本から組んだ物。`initialPages` は CAPTURE-456 より前の形（文書の行だけ）のまま                                                                                                    |

**並びが要。** 押す先の `leaf-2.wacz` は、`resources` では 6 番目、名前の順では 5 番目に在る。上流の wabac.js（`upstream/wabac.js/src/wacz/multiwacz.ts` の `getWACZFilesToTry`・:1408-1499）は、ページの問い（`pagesQueryUrl`）を使わない要求では、要求が名指す WACZ のクロールに起点のページ（`isSeed`）が在ればその WACZ を（:1480-1488）、無ければ WACZ の一覧の先頭 3 本（`maxFallbackLookups`・:107・:1491-1498）だけを探す。この 3 本は `resources` の順ではなく **WACZ の名前の順** で選ばれる。2026-11-14 に CAPTURE-245 の改変を外して確かめた: いまの見本は frameset・hub・iframe の 3 本を読んで Not Found／`leaf-2.wacz` を名前の順で先頭に来る名前にすると（`resources` では 6 番目のまま）見つかる／名前を替えずに `resources` の 1 番目に動かしても Not Found。同じ context で 2 度目に開いても同じ。`<frame>` の中の遷移は、実測ではこの先頭 3 本の道に入った。名前の順で 3 本以内に置くと直しが無くても見つかり、試験が反証にならない。

## 乱数の記録（`random-*.wacz`・CAPTURE-378）

`random.test.ts` が使う。4 本は BrowserHive の e2e が dev の一式（capture-fixtures の `/random/*`）で撮った本物
（BrowserHive v31.1.0 の build `ef8bf97e`・`datapackage.json` の `software` は `browserhive/31.0.0+5.gef8bf97e`・
WACZ Profile 1.26.0）。2026-11-14 に保管庫から写した（撮ったのは 08:47 UTC 頃）。ページは
`http://capture-fixtures-1-a.browserhive:8080/random/...`。残りの 2 本は `random-pick.wacz` から
`node test-e2e/fixtures/derive-random.ts` で作る（変えないエントリは圧縮したバイト列をそのまま写す。何度流しても
同じバイト列）。

| ファイル               | 元                                                                                                                                                                                         | 何を見るか                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `random-pick.wacz`     | `e2e-146.wacz`（`/random/pick`。document の行 1 つ・`pick.js` の `Math.random` の draw 1 つ・値 0.9604632342795921）                                                                       | 960463 を選び、その絵が出る。再生の帯に印                         |
| `random-frame.wacz`    | `e2e-150.wacz`（`/random/frame` と、同じサイトの iframe の `/random/pick`。draw は frame の文書（`document` 1・`frame: "frame"`）の物・値 0.70543710049348）                               | iframe の中で 705437。帯の数に入る                                |
| `random-twice.wacz`    | `e2e-153.wacz`（`devicePixelRatios` [1, 2] で `/random/pick` を 2 度読んだ物。document の行 2 つ（dpr 1・2、record と date が別）・値 0.3193780804432035 と 0.8710058479768352）           | 2 つ目の文書の時刻（`20261114084739`）で 871005、1 つ目で 319378  |
| `random-bytes.wacz`    | `e2e-148.wacz`（`/random/bytes`。`crypto.getRandomValues` の draw 1 つ・`bytes` 4・値 `AOvwqQ==`）                                                                                         | 4 バイトを `Uint32Array` で読んだ数の下 6 桁 138304               |
| `random-none.wacz`     | `random-pick.wacz` から `random/values.jsonl`・`random/recorder.js` と、その `resources` の行と、`browserhive:capture.random` を抜いた物。`datapackage-digest.json` の hash は合わなくなる | 今までどおり wombat の固定の種の 712229。挿し込みに script が無い |
| `random-tampered.wacz` | `random-pick.wacz` の `random/values.jsonl` の値の最後の 1 字を変えた物（0.9604632342795921 → …922。JSON のまま、n は同じ）。`resources` の hash はそのまま                                | hash が合わないので使わない（712229）                             |

乱数の記録が無いときに wombat の固定の種（種は文書の記録の時刻の秒）が出す数は、`random.test.ts` の「見本の前提」が
計算し、乱数の記録から決まる数と違うことを確かめる。

## 撮った時の窓（`viewport-*.wacz`・`bucket/viewport/`・CAPTURE-422）

`viewport.test.ts` が使う。capture-fixtures v0.37.0 の `/viewport/*`（窓の幅・高さ・DPR で絵の候補を選ぶページ。どの絵も自分の名前を
描いた SVG）を、手元で起こした capture-fixtures（`127.0.0.1:19461`）と、手元の BrowserHive（v31.1.0 のタグから build した写し。
`datapackage.json` のバージョンは `31.1.0+local`。ループバックを撮れるように 1 行だけ替えた。Chrome for Testing 156）で、2026-11-14 12:00 UTC
頃に 1 本ずつ撮った物。保管庫もコンテナも使っていない。ページは `http://127.0.0.1:19461/viewport/...`。

| ファイル                       | 撮り方                                                                 | 記録に在る絵       |
| ------------------------------ | ---------------------------------------------------------------------- | ------------------ |
| `viewport-picture-width.wacz`  | `/viewport/picture-width`・1280×800・DPR [1]                           | `width-l-1x`       |
| `viewport-picture-height.wacz` | `/viewport/picture-height`・1280×800・DPR [1]                          | `height-tall-1x`   |
| `viewport-js-dpr.wacz`         | `/viewport/js-dpr`・1280×800・DPR [1]                                  | `js-1x`            |
| `viewport-js-height.wacz`      | `/viewport/js-height`・1280×800・DPR [1]                               | `jsheight-tall`    |
| `viewport-image-set.wacz`      | `/viewport/image-set`・1280×800・DPR [1]                               | `set-1x`・`res-1x` |
| `viewport-js-dpr-twice.wacz`   | `/viewport/js-dpr`・1280×800・DPR [1, 2]（乱数の記録なし）             | `js-1x`・`js-2x`   |
| `viewport-narrow.wacz`         | `/viewport/picture-width`・1000×700・DPR [1]（窓の決め打ちを見分ける） | `width-m-1x`       |

`bucket/viewport/picture-width.wacz`・`narrow.wacz` は上の 2 本の写しで、
`bucket/org/test/crawls/00000000-0000-4000-8000-000000000422/r1/` の `pages.json`・`replay.json` が束ねる（同じ URL を別の窓で
撮った 2 本。capture-ledger が書く形）。

## ページの一覧の絵（CAPTURE-440）

`thumbnails.test.ts` が使う。上の 3 本は capture-workbench v0.54.0 の `sandbox/samples/` から 2026-11-15 に写した物
（BrowserHive v30.2.0 の e2e が capture-fixtures を 2026-11-13 に撮った WACZ。撮り方は capture-workbench の
`sandbox/samples/SOURCE.md` の「BrowserHive の e2e の取り込みの 3 本」）。sha256 は SOURCE.md の値と照らした。
`thumbnail-only.wacz` と `bucket/thumbnails/pick-no-shot.wacz` は `random-pick.wacz` から
`node test-e2e/fixtures/derive-random.ts` で作る（「乱数の記録」と同じ作り方）。

| ファイル                              | 元                                                                                                                                                                                                                                                                                      | 何を見るか                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `with-screenshots.wacz`               | `/marked/search/public` を検索するスクリプトつきで撮った物。節目のスクリーンショットが 2 枚（after-load は検索の前・after-behaviors は検索の後で、文書の URL も違う）。sha256 `abe9294e…`                                                                                               | 文書の行に after-load、写しの行に同じ時点の絵。1280×800 の絵を歪めない         |
| `without-screenshots-secret.wacz`     | `/plain-html` をシークレットつきで撮った物。どの時点の絵も残していない（`skipped: secret`）。sha256 `5c6c28c2…`                                                                                                                                                                         | 絵の無い行は今までどおりの代わりの箱                                           |
| `without-screenshots-withheld.wacz`   | `/marked/text/secret` を content-type の方針で伏せた物。絵を残していない（`skipped: withheld`）。sha256 `2db7f5a6…`                                                                                                                                                                     | 同上                                                                           |
| `thumbnail-only.wacz`                 | `random-pick.wacz` の after-load の絵のレコードを写して `WARC-Target-URI` だけを `urn:thumbnail:<ページの url>` に替えた物を WARC の後ろに足し、索引の絵の行をそれを指す行に替えた物。wabac.js は索引の url とレコードの `WARC-Target-URI` が違うと読まないので、索引だけは替えられない | 上流の名前の絵だけを持つ WACZ では、それを出す。並べ替えても絵が自分の行に付く |
| `bucket/thumbnails/pick.wacz`         | `random-pick.wacz` の写し                                                                                                                                                                                                                                                               | 合本で、同じ URL の別の回                                                      |
| `bucket/thumbnails/twice.wacz`        | `random-twice.wacz` の写し                                                                                                                                                                                                                                                              | 同上                                                                           |
| `bucket/thumbnails/pick-no-shot.wacz` | `random-pick.wacz` の索引から絵の行を抜いた物（WARC は替えない）                                                                                                                                                                                                                        | 合本で、絵の無い回                                                             |

合本は 2 つ。どちらも capture-ledger が CAPTURE-456 より前に書いた形（`initialPages` は文書の行だけ）に、手で組んだ物
（いまの capture-ledger は写しの行も `initialPages` に入れる。この 2 つは直していない）:

- `bucket/org/test/crawls/00000000-0000-4000-8000-000000000440/r1/`: `pick.wacz`・`twice.wacz`（同じ URL を 2 回撮った 2 本。
  絵も違う）
- `bucket/org/test/crawls/00000000-0000-4000-8000-000000000441/r1/`: `twice.wacz`・`pick-no-shot.wacz`（同じ URL の、絵の在る回と
  無い回）

合本の一覧は、日付の見出しを押しても並びが変わらない（2026-11-15 に確かめた。一覧の並べ替え（`pages.ts`）は上流のまま）。並べ替えの試験は 1 本の WACZ で見る。

## 子フレームの写し（`frame-snapshots*.wacz`・`bucket/frame-snapshots/`・CAPTURE-147）

`frame-snapshots.test.ts` が使う。capture-fixtures v0.38.0 のページを、手元で起こした capture-fixtures（v0.38.0 のタグから build・
`127.0.0.1:19471`）と、手元の BrowserHive（v31.2.0 のタグから build した写し。`datapackage.json` のバージョンは `31.2.0+local`。
ループバックを撮れるように 1 行だけ替えた。Chrome for Testing 156）で、2026-11-14 20:47〜20:52 UTC に 1 本ずつ撮った物。
保管庫もコンテナも使っていない。ページは `http://127.0.0.1:19471/...`。どれも 1280×800・DPR [1]・WACZ Profile 1.27.0。

取り込みには、その場のスクリプトを 1 本（id `marker`）付けた。枠を前順にたどり、名前が `right` の枠の文書の body に
`<p data-capture-script="marker">frame snapshot marker</p>` を、`menu`・`left` の枠の文書に
`<p data-capture-script="menu-marker">menu snapshot marker</p>` を足す。印は after-behaviors の子の写しにだけ在り、記録した
元の文書（response）と after-load の写しには無い。スクリプトの中身は各 WACZ の `behaviors/custom.jsonl` に残っている。

| ファイル                                                            | ページ                   | 子の写し（after-behaviors）                                                                 |
| ------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| `frame-snapshots.wacz`・`bucket/frame-snapshots/portrait.wacz`      | `/portrait/`             | 1 `menu.htm`（menu-marker）・2 `top.htm`（marker。絵 `mona.jpg` を参照）                    |
| `frame-snapshots-nested.wacz`・`bucket/frame-snapshots/nested.wacz` | `/links/frameset-nested` | 1 `/links/frameset`・2 `/links/frame/menu`（menu-marker）・3 `/links/frame/empty`（marker） |
| `frame-snapshots-iframe.wacz`・`bucket/frame-snapshots/iframe.wacz` | `/links/iframe`          | 1 `/links/frame/menu`（iframe・menu-marker）                                                |
| `bucket/frame-snapshots/frameset.wacz`                              | `/links/frameset`        | 1 `/links/frame/menu`（menu-marker）・2 `/links/frame/empty`（marker）                      |

4 本とも wacz-validator v0.51.0 の `--profile browserhive` で failed 0（`browserhive/frame-snapshots` を含む）。子の写しの
metadata の `document-record` は、どれも同じ WARC の子の文書の response の `WARC-Record-ID` を名指す。

`bucket/org/test/crawls/00000000-0000-4000-8000-000000000147/r1/` の `pages.json`・`replay.json` が 4 本を束ねる（capture-ledger が
書く形に、4 本の `pages/pages.jsonl` から組んだ物）。名前の順で `portrait.wacz` は 4 番目。

- `pages.json` は 12 行（4 本の文書の行と、写しの行 8 つ）。写しの行は `keys` が空なので、`/q/?url=` では見つからない。
- `replay.json` の `initialPages` も 12 行で、写しの行を含む（2026-11-15・CAPTURE-456 で、capture-ledger の新しい形に合わせて
  `pages.json` から組み直した。それまでは文書の行 4 つだけ）。並びは問い無しの `/q/` と同じ深さ → 時刻 → `id`（4 本とも深さ 0
  なので時刻の順。portrait・nested・frameset・iframe）。`isSeed` は写しの行も同じページの文書の行と同じ true、`filename` は WACZ の名前。
- 写しの行の WACZ は、`initialPages` の行の `filename` で決まる。一覧の行のリンクは `filename` から付いた `waczhash` を持ち、押すと
  その WACZ を名指して開く。`waczhash` を付けずに URL で開いても、手元の IndexedDB の行（wabac.js の `getPagesByUrl`）に当たって
  同じ WACZ が開く。`filename` が無ければ、`waczhash` を付けずに URL で開くと名前の順の先頭 3 本しか探さず、portrait の写しは
  見つからない。
- ただし一覧を開いた後は、写しの行の `filename` を消しても、押すと portrait の写しが開く（2026-11-15 に確かめた）。portrait の
  文書の行の `filename` も消し、`pages.json` の文書の行の `keys` も空にすると開かない。一覧の中の何かの要求（見当: 行の絵の
  `urn:browserhive:screenshot:…` で、URL の http の部分を `/q/?url=` で問う）が文書の行の `keys` に当たり、`portrait.wacz` を
  読み込むと見ている（要求までは追っていない）。だから一覧の試験（「合本のページの一覧に写しの行が並び…」）は、押した結果に加えて、行のリンクの `waczhash` が
  `portrait.wacz` の hash であることを見る。

## Resources の Download（`download.wacz`・CAPTURE-24）

`resources-download.test.ts` が使う。本物の撮りではなく、`node test-e2e/fixtures/make-download.ts` が手で組む WACZ
（時刻と record の id を決めて組むので、同じ環境の Node なら何度流しても同じバイト列）。host は `fixture.test`、外を指す転送の先は
`outside.invalid`（どちらも名前の解けない試験の名。漏れても外へは繋がらない）。WACZ の中の file は圧縮しない
（STORED）。wabac.js は WARC の record を ZIP の中から範囲で読むので、ZIP で圧縮すると記録が引けない。

| 記録（`http://fixture.test` の下） | 答え                                    | 何を見るか                                          |
| ---------------------------------- | --------------------------------------- | --------------------------------------------------- |
| `/file.txt`                        | 200・`hello download`                   | 本文が落ち、画面は残る                              |
| `/redirect`                        | 302・相対の `Location: /file.txt`       | 転送の先（記録に在る）が落ちる                      |
| `/outside`                         | 302・`https://outside.invalid/canary`   | 外へ要求が出ず、`outside.not-in-archive.txt`        |
| `/loop`・`/loop-a`・`/loop-b`      | 302 で自分を指す・`/loop-a` ⇄ `/loop-b` | 画面は残り、`.not-in-archive.txt`                   |
| `/missing`                         | 404・HTML の本文                        | 本文が `missing.status-404.html` の名で落ちる       |
| `/missing.js`                      | 500・JavaScript の本文                  | 本文が `missing.status-500.js` の名で落ちる         |
| `/`                                | 200・HTML                               | ページの一覧の 1 行（Resources を開くためのページ） |

本文を残さなかった行は、前からある `truncated-document.wacz` の `redirect-target` の行で見る。

## 同期の XHR で読む部品（`sync-xhr.wacz`・t-xm8s、`sync-xhr-guards.wacz`・CAPTURE-615）

`sync-xhr.test.ts` が使う。`node test-e2e/fixtures/make-sync-xhr.ts` が手で組む WACZ（組み方は `download.wacz` と同じで、
どちらも `pack-wacz.ts` を使う）。`sync-xhr.wacz` では、`http://fixture.test/` のページが、同期の XHR で `/part.txt` を読んで
差し込む。読み方は jQuery の `$.ajax({ async: false })` と同じ（送った後に `readyState` が 4 なら `responseText` を必ず読む）。

`sync-xhr-guards.wacz` は、読み方の違うページを 1 つずつ持つ。どのページも `#part` に結果を書く（読めたら `loaded:<中身>`、
状態が 200 でなければ `status:<番号>`）。「読み込み」は再生の枠が読み込まれた数（1 は読み直し無し）。
`/poll.txt?n=` の値はページの実の時刻（`performance.timeOrigin`）で、読み込みごとに必ず変わる。wabac は query の違う記録
`/poll.txt?n=1` に寄せて 200 で答えるが、取り置きは URL で探すので見つからない。

| ページ          | 読み方                                                         | 何を見るか                                        |
| --------------- | -------------------------------------------------------------- | ------------------------------------------------- |
| `/status`       | 状態の番号だけを見る（200 でなければ中身を読まない）           | `loaded:part`・読み込み 2                         |
| `/race`         | 中身を読む `/a.txt` の 800 ms 後に、状態だけを見る `/part.txt` | `loaded:part`・読み込み 3（取り合いで欠けた形）   |
| `/missing`      | 記録に無い `/nothing.txt` を、中身を読んでから状態で見る       | `status:404`・読み込み 1（取り置かない）          |
| `/ignored`      | 送るが結果を読まない                                           | 読み込み 1（読み直さない）                        |
| `/count-reader` | 読み込みごとに変わる `/poll.txt?n=` を中身で読む               | 読み込み 5（4 度で止まる）。30 秒空けると数え直す |
| `/count-status` | 同じく変わる URL を状態だけで見る                              | `status:404`・読み込み 5（直しで増える読み直し）  |

## ページのスクリプトが見た言語（`language*.wacz`・CAPTURE-585）

`language.test.ts` が使う。`node test-e2e/fixtures/make-language.ts` が `pack-wacz.ts` で手で組む WACZ（4 本）。
`http://fixture.test/` のページの script は、`navigator.language` の頭の 2 字が `ja` か `ko` なら、記録に無い `/ja/`・`/ko/` へ
移る。子の枠 `/frame` は、ページの JS が見た `navigator.language` と `navigator.languages` を字に書く。`pack-wacz.ts` は
`requestHeaders` を渡すと応答の記録の直後に対の要求の記録（`WARC-Concurrent-To`）を書き、`capture` を渡すと
`datapackage.json` に `browserhive:capture` を置く（どちらも渡さなければ、組む WACZ は前と同じバイト列）。

| ファイル                   | 組み方                                                                 | 何を見るか                                                                         |
| -------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `language.wacz`            | 要求の記録の `accept-language: en-US,en;q=0.9`・`settings` は窓だけ    | 日本語・韓国語・英語のブラウザで撮った時のページが開き、子の枠も `en-US`。帯に言語 |
| `language-no-window.wacz`  | 要求の記録は `language.wacz` と同じ・`settings` が空（窓の記録が無い） | 言語は返し、帯は窓の無い形（No capture window recorded）で言語も出す               |
| `language-no-request.wacz` | 要求の記録が無い                                                       | 上流のまま（日本語で `/ja/` へ移り Not Found・帯に言語が無い）                     |
| `language-asked.wacz`      | 要求の記録の `accept-language: ja`・`settings.acceptLanguage: "ja"`    | 上流のまま（頼んだ見出しは、ページの JS が見た言語ではないので読まない）           |

## src が空の枠を、ページのスクリプトが移す（`empty-src-frame.wacz`・CAPTURE-578）

`empty-src-frame.test.ts` が使う。`node test-e2e/fixtures/make-empty-src-frame.ts` が `pack-wacz.ts` で手で組む WACZ。
`http://fixture.test/` のページに枠が 2 つ在り、IntersectionObserver が見えた枠に
`contentWindow.location.replace(dataset.src)` を打つ（ニコニコ大百科の `nicopedia_pc_defer.js` と同じ形）。

| 枠       | 書き方                                                  | 移し先の記録         | 見る物                                                                                                                           |
| -------- | ------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `#blank` | `<iframe src="" data-src="…/child?frame=blank">`        | `/child?frame=blank` | 再生の URL（`…/http://fixture.test/child?frame=blank`）に移って `child loaded` が出る。wombat の patch が外れると CSP に遮られる |
| `#nosrc` | `<iframe data-src="…/child?frame=nosrc">`（src が無い） | `/child?frame=nosrc` | 対照。上流の wombat のままでも出る                                                                                               |

2026-12-26 に、直しの無い v0.13.0 のビューア（release の `capture-player-viewer-v0.13.0.tar.gz` を `public/` に置いた）で
流し、`#nosrc` は出て `#blank` だけが移らずに落ちることを確かめた。
