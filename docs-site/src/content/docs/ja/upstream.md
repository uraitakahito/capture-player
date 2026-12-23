---
title: 上流への追随
description: Webrecorder が ReplayWeb.page や wabac.js の新しい版を出したときに、upstream/ へ取り込み直す手順。
---

capture-player は、Webrecorder の [wabac.js](https://github.com/webrecorder/wabac.js) と[replayweb.page](https://github.com/webrecorder/replayweb.page) を `upstream/` の下に `git subtree --squash` で取り込み、直した物です。直したファイルの一覧は [NOTICE.md](https://github.com/uraitakahito/capture-player/blob/main/NOTICE.md) にあります。

## いまの版

| 上流           | 版                                                           | 置き場                     |
| -------------- | ------------------------------------------------------------ | -------------------------- |
| replayweb.page | v2.5.8                                                       | `upstream/replayweb.page/` |
| wabac.js       | v2.28.3（replayweb.page v2.5.8 の `yarn.lock` が固定する版） | `upstream/wabac.js/`       |

[replayweb-player](https://github.com/uraitakahito/replayweb-player)（改変していない ReplayWeb.page を配る、互換の再生）と同じ版にしてあります。2 つのリンクの見え方の差が、上流の版の差ではなく capture-player の直しだけになるようにするためです。

capture-player の直しには、見え方を変える物があります。BrowserHive WACZ が乱数の記録（`random/values.jsonl`）を持つとき、capture-player は頁のスクリプトに記録した値を返します（CAPTURE-378）。乱数で見せる物を選ぶ頁は、replayweb-player では撮った時と違う物を選び直し、capture-player では撮った時に選んだ物を選ぶことがあります。2 つのリンクで頁が違って見えるのは、この直しのためで、版の差ではありません。

もう 1 つ、capture-player は BrowserHive WACZ の頁を、撮った時の窓（`datapackage.json` の `browserhive:capture.settings` の `viewport` と `devicePixelRatios`）で開きます（CAPTURE-422）。窓の幅・高さ・DPR で絵の版を選ぶ頁は、replayweb-player では見る人の窓の版を求めて記録に無いことがあり、capture-player では撮った時の版を求めます。

頁の一覧の絵も違います（CAPTURE-440）。上流の一覧は絵を `urn:thumbnail:<頁の URL>` の名前だけで引きますが、BrowserHive WACZ に在るのは節目のスクリーンショット（`urn:browserhive:screenshot:<時点>:<文書の URL>`）です。replayweb-player（手元の dev の一式では 8899 番）の一覧には絵が出ず、capture-player（8897 番）では文書の行に after-load の絵、写しの行に同じ時点の絵が出ます。

写しの枠も違います（CAPTURE-147）。BrowserHive v31.2.0 からの写し（`urn:browserhive:snapshot:`）の中の `<frame>`・`<iframe>` は、`src` を元のまま残し、子フレームの写しの URI（`urn:browserhive:frame-snapshot:`）を `data-browserhive-snapshot` に持ちます（[BrowserHive WARC Profile 1.5.0](https://uraitakahito.github.io/browserhive-warc-spec/1.5.0/#frame-snapshot-references)）。replayweb-player は属性を読まず、枠に記録した元の文書（読み込んだ時の物）を出します。capture-player は枠を子の写しで開くので、capture scripts が枠の中に足した物は capture-player にだけ出ます。写しに capture scripts が足した要素（`data-capture-script`）が在れば、capture-player の再生の帯に「Elements added by capture scripts: N」と出ます。

同期の `XMLHttpRequest` で部品を読む頁（jQuery の `async: false` など）は、replayweb-player では部品が欠け、capture-player では出ることがあります（[上流から変えたこと](../what-it-changes/#同期の-xhr-で読む部品)）。

## 上流の `static/wombat*.js` は配っていない

`upstream/wabac.js/static/wombat.js` と `wombatWorkers.js` は、上流の wabac.js の repo に在る、前に build した写しです（`window.devicePixelRatio` を 1 に固定する古い版）。capture-player の build はこれを使いません。再生の頁に配る wombat は、`upstream/wabac.js/webpack.config.cjs` の `wombat` の組が npm の `@webrecorder/wombat`（いまは 3.11.6。下の手順 4 の patch を当てた物）から作り、`sw.js` に束ねます（`wbinfo.pixel_ratio` を `devicePixelRatio` に置く）。`scripts/build-viewer.sh` が配るのは `index.html`・`ui.js`・`sw.js` だけです。上流への追随のたびに消し直さなくて済むよう、写しは消さずに置いています（CAPTURE-421）。

## 新しい版が出たら

`.github/workflows/upstream.yml` が週に 1 回 npm の最新と比べ、新しければ issue を開きます。

1. worktree を切る（本体の checkout では作業しない）。
   ```sh
   git -C ~/projects/web-capture/capture-player fetch origin
   git -C ~/projects/web-capture/capture-player worktree add ~/projects/web-capture/tmp/cp-upstream -b chore/upstream-<版> origin/main
   ```
2. replayweb.page のその版の `yarn.lock` が固定する wabac の版を見る（`git show v<版>:yarn.lock` の `@webrecorder/wabac@npm:`）。
3. 2 つを取り込む。ぶつかったら、直しを載せ直す。
   ```sh
   git subtree pull --prefix upstream/wabac.js https://github.com/webrecorder/wabac.js v<wabac の版> --squash
   git subtree pull --prefix upstream/replayweb.page https://github.com/webrecorder/replayweb.page v<版> --squash
   ```
4. `upstream/replayweb.page/package.json` の `resolutions`（`portal:../wabac.js`）が残っているかを見て、Node 24 で `corepack yarn install` を、`upstream/wabac.js/`、`upstream/replayweb.page/` の順に流す。
   - `yarn.lock` がぶつかったら、上流の物を取る。main がもう上げていた版が戻ることがあるので、main の物と 1 件ずつ比べる。`sw.js`・`ui.js` に入る物と、勧告のために要る物は、main の版に戻す（`corepack yarn set resolution "<名>@npm:<範囲>" npm:<版>`）。2 つの版を 1 つに寄せてあった物は、`corepack yarn dedupe <名>` を流し直す。
   - `upstream/wabac.js/package.json` は、`@webrecorder/wombat` を、版を 1 つに決めた patch（`.yarn/patches/`）で取っている。上流が wombat を上げると、この行がぶつかる。新しい版で patch を作り直し（`corepack yarn patch @webrecorder/wombat`、直してから `patch-commit -s`）、path は `#~/…` でなく `#./.yarn/patches/…` と書く（`#~/` だと `upstream/replayweb.page/` の install が見つけられない）。build した `sw.js` に patch が入っていなければ、`scripts/build-viewer.sh` が止まる。
5. 直しを外した build が、npm のその版の `index.html`・`ui.js`・`sw.js` とバイトまで同じかを比べる（2026-11-12 の v2.5.0 では同じだった）。
6. `pnpm run check`（`check:upstream` を含む）と、ビューアの build（`NODENV_VERSION=24.15.0 pnpm run build:viewer`）。上流の依存の勧告は pnpm audit には出ない。実行時の依存（配る `ui.js`・`sw.js` の元）の勧告は `node scripts/audit-upstream.mjs` で見る（毎日の audit と同じ検査）。build の道具の勧告は、`upstream/*/` で `corepack yarn npm audit` を見る。
   - `upstream/*/src/` が読み込む package が、その `package.json` の `dependencies` に載っているかも見る。`audit-upstream.mjs` が見るのは `dependencies` から届く物だけで、載っていない物が束に入ると見落とす。
7. `NOTICE.md` と、この頁（`docs-site/src/content/docs/upstream.md` と `ja/upstream.md`）の版を直す。
8. **PR は merge commit で入れる（squash しない）。** `git subtree pull` は、前の取り込みの commit の文の `git-subtree-dir:`・`git-subtree-split:` を履歴から探す。squash すると、その文が main から消える。
9. リリース（minor）の後、capture-ledger の `.upstream/capture-player` を上げる。

## `upstream/` への Dependabot の PR

Dependabot は `upstream/wabac.js/yarn.lock` と `upstream/replayweb.page/yarn.lock` に security の PR を出します。PR は 1 本につき片方の directory だけを動かします。下は `upstream/wabac.js/` 向けの PR の扱いです。`upstream/replayweb.page/` 向けの PR の扱いは、まだ決めていません。

`upstream/wabac.js/` の package はビューア（`sw.js`）か、その build に入るので、`upstream/` のほかの直しと同じに扱います。

- `NOTICE.md` には `upstream/wabac.js/yarn.lock` と `upstream/replayweb.page/yarn.lock` が載っているので、`upstream/wabac.js/yarn.lock` だけを動かす PR は `check:upstream` を通ります。`NOTICE.md` の日付は、次に `upstream/` を直すときに進めます。
- `upstream/wabac.js/` 向けの PR は、`upstream/replayweb.page/yarn.lock` を動かしません。`upstream/wabac.js/package.json` も変える PR では、`upstream/replayweb.page/yarn.lock` も追わせます（`portal:` で wabac の依存を写している）。追わせないと、ビューアの build が `yarn install --immutable` で落ちます。Node 24 で `upstream/replayweb.page/` の `corepack yarn install` を流して、結果を commit します。
- 次に上流を取り込むとき、`yarn.lock` がぶつかることがあります。上流のファイルを取って `corepack yarn install` を流し、勧告のためにまだ要る所だけ新しい版を残します。

## 直しを上流へ返すなら

DER の署名を照合できない件は、上流でも役に立ちます（replayweb.page の issue #520 が近い症状）。上流の README は、PR の前に issue を立てるよう頼んでいます。外へ出す操作なので、出すかは利用者が決めます。
