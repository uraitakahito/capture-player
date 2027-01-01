---
title: 上流への追随
description: Webrecorder が ReplayWeb.page や wabac.js の新しいバージョンを出したときに、upstream/ へ取り込み直す手順。
---

capture-player は、Webrecorder の [wabac.js](https://github.com/webrecorder/wabac.js) と[replayweb.page](https://github.com/webrecorder/replayweb.page) を `upstream/` の下に `git subtree --squash` で取り込み、直した物です。直したファイルの一覧は [NOTICE.md](https://github.com/uraitakahito/capture-player/blob/main/NOTICE.md) にあります。

## いまのバージョン

| 上流           | バージョン                                                           | 置き場                     |
| -------------- | -------------------------------------------------------------------- | -------------------------- |
| replayweb.page | v2.5.8                                                               | `upstream/replayweb.page/` |
| wabac.js       | v2.28.3（replayweb.page v2.5.8 の `yarn.lock` が固定するバージョン） | `upstream/wabac.js/`       |

[replayweb-player](https://github.com/uraitakahito/replayweb-player)（改変していない ReplayWeb.page を配る、互換の再生）と同じバージョンにしてあります。2 つのリンクの見え方の差が、上流のバージョンの差ではなく capture-player の直しだけになるようにするためです。

capture-player の直しには、見え方を変える物があります。BrowserHive WACZ が乱数の記録（`random/values.jsonl`）を持つとき、capture-player はページのスクリプトに記録した値を返します（CAPTURE-378）。乱数で見せる物を選ぶページは、replayweb-player では撮った時と違う物を選び直し、capture-player では撮った時に選んだ物を選ぶことがあります。2 つのリンクでページが違って見えるのは、この直しのためで、バージョンの差ではありません。

もう 1 つ、capture-player は BrowserHive WACZ のページを、撮った時の窓（`datapackage.json` の `browserhive:capture.settings` の `viewport` と `devicePixelRatios`）で開きます（CAPTURE-422）。窓の幅・高さ・DPR で絵の候補を選ぶページは、replayweb-player では見る人の窓に合う絵の候補を求めて記録に無いことがあり、capture-player では撮った時の窓に合う絵の候補を求めます。

ページの一覧の絵も違います（CAPTURE-440）。上流の一覧は絵を `urn:thumbnail:<ページの URL>` の名前だけで引きますが、BrowserHive WACZ に在るのは節目のスクリーンショット（`urn:browserhive:screenshot:<時点>:<文書の URL>`）です。replayweb-player（手元の dev の一式では 8899 番）の一覧には絵が出ず、capture-player（8897 番）では再生したページの行に after-load の絵、スナップショットの行に同じ時点の絵が出ます。

スナップショットの枠も違います（CAPTURE-147）。BrowserHive v31.2.0 からのスナップショット（`urn:browserhive:snapshot:`）の中の `<frame>`・`<iframe>` は、`src` を元のまま残し、子フレームのスナップショットの URI（`urn:browserhive:frame-snapshot:`）を `data-browserhive-snapshot` に持ちます（[BrowserHive WARC Profile 1.5.0](https://uraitakahito.github.io/browserhive-warc-spec/1.5.0/ja/#frame-snapshot-references)）。replayweb-player は属性を読まず、枠に記録した元の文書（読み込んだ時の物）を出します。capture-player は枠を子のスナップショットで開くので、capture scripts が枠の中に足した物は capture-player にだけ出ます。スナップショットに capture scripts が足した要素（`data-capture-script`）が在れば、capture-player の再生の帯に「Elements added by capture scripts: N」と出ます。

同期の `XMLHttpRequest` で部品を読むページ（jQuery の `async: false` など）は、replayweb-player では部品が欠け、capture-player では出ることがあります（[上流から変えたこと](../what-it-changes/#同期の-xhr-で読む部品)）。

## 上流の `static/wombat*.js` は配っていない

`upstream/wabac.js/static/wombat.js` と `wombatWorkers.js` は、上流の wabac.js の repo に在る、前に build した写しです（`window.devicePixelRatio` を 1 に固定する古いバージョン）。capture-player の build はこれを使いません。再生のページに配る wombat は、`upstream/wabac.js/webpack.config.cjs` の `wombat` の組が npm の `@webrecorder/wombat`（いまは 3.11.6。下の手順 4 の patch を当てた物）から作り、`sw.js` に束ねます（`wbinfo.pixel_ratio` を `devicePixelRatio` に置く）。`scripts/build-viewer.sh` が配るのは `index.html`・`ui.js`・`sw.js` だけです。上流への追随のたびに消し直さなくて済むよう、写しは消さずに置いています（CAPTURE-421）。

## 新しいバージョンが出たら

`.github/workflows/upstream.yml` が週に 1 回 npm の最新と比べ、新しければ issue を開きます。

1. worktree を切る（本体の checkout では作業しない）。
   ```sh
   git -C ~/projects/web-capture/capture-player fetch origin
   git -C ~/projects/web-capture/capture-player worktree add ~/projects/web-capture/tmp/cp-upstream -b chore/upstream-<バージョン> origin/main
   ```
2. replayweb.page のそのバージョンの `yarn.lock` が固定する wabac のバージョンを見る（`git show v<バージョン>:yarn.lock` の `@webrecorder/wabac@npm:`）。
3. 2 つを取り込む。ぶつかったら、直しを載せ直す。
   ```sh
   git subtree pull --prefix upstream/wabac.js https://github.com/webrecorder/wabac.js v<wabac のバージョン> --squash
   git subtree pull --prefix upstream/replayweb.page https://github.com/webrecorder/replayweb.page v<バージョン> --squash
   ```
4. `upstream/replayweb.page/package.json` の `resolutions`（`portal:../wabac.js`）が残っているかを見て、Node 24 で `corepack yarn install` を、`upstream/wabac.js/`、`upstream/replayweb.page/` の順に流す。
   - `yarn.lock` がぶつかったら、上流の物を取る。main がもう上げていたバージョンが戻ることがあるので、main の物と 1 件ずつ比べる。`sw.js`・`ui.js` に入る物と、勧告のために要る物は、main のバージョンに戻す（`corepack yarn set resolution "<名>@npm:<範囲>" npm:<バージョン>`）。2 つのバージョンを 1 つに寄せてあった物は、`corepack yarn dedupe <名>` を流し直す。
   - `upstream/wabac.js/package.json` は、`@webrecorder/wombat` を、バージョンを 1 つに決めた patch（`.yarn/patches/`）で取っている。上流が wombat を上げると、この行がぶつかる。新しいバージョンで patch を作り直し（`corepack yarn patch @webrecorder/wombat`、直してから `patch-commit -s`）、path は `#~/…` でなく `#./.yarn/patches/…` と書く（`#~/` だと `upstream/replayweb.page/` の install が見つけられない）。patch の直しは 3 か所: 同期の XHR を送らない `return;` を外す（t-xm8s）・`initIframeWombat` で `src` の属性が空の字の iframe を空の枠と判じる（CAPTURE-578）・同期の XHR の `status` を読んでも読み直し、成功でない答えを取り置かず、続けての読み直しを 4 度までにする（wombat の syncxhr.js と wombat.js。CAPTURE-615）。新しいバージョンでも 3 か所とも載せる。`corepack yarn patch` は旗が無いと直しの無い元の package を出すので、そこに 1 か所だけ直して `patch-commit -s` すると、ほかの直しが消える。同じバージョンを直す時は、`corepack yarn patch @webrecorder/wombat@npm:<バージョン>` で出し、出た folder で今の patch の file を `patch -p1` で当ててから直す（`-u` は今の直しを当てて出すはずの旗だが、2026-12-26 には当たらなかった。使ったら、出た folder の wombat の source に `capture-player:` の直しが全て在るかを見る）。新しいバージョンで当たらない所は手で直す。`patch-commit -s` の後、patch の file に直しの hunk が全て在ることを見る。上流が同じ直しを入れたら、その 1 か所を外し、`scripts/build-viewer.sh` のその検査も外す。build した `sw.js` に 3 か所の直しが入っていなければ、`scripts/build-viewer.sh` が止まる。
5. 直しを外した build が、npm の `replaywebpage` のそのバージョンの `index.html`・`ui.js` と、`@webrecorder/wabac` のそのバージョンの `dist/sw.js` とバイトまで同じかを比べる（2026-11-12 の v2.5.0 と、2026-12-24 の v2.5.8・wabac.js v2.28.3 では同じだった）。`replaywebpage` の中の `sw.js` は、もう 1 度縮めてあるので違う。
6. `pnpm run check`（`check:upstream` を含む）と、ビューアの build（`NODENV_VERSION=24.15.0 pnpm run build:viewer`）。上流の依存の勧告は pnpm audit には出ない。実行時の依存（配る `ui.js`・`sw.js` の元）の勧告は `node scripts/audit-upstream.mjs` で見る（毎日の audit と同じ検査）。build の道具の勧告は、`upstream/*/` で `corepack yarn npm audit` を見る。
   - `upstream/*/src/` が読み込む package が、その `package.json` の `dependencies` に載っているかも見る。`audit-upstream.mjs` が見るのは `dependencies` から届く物だけで、載っていない物が束に入ると見落とす。
7. `NOTICE.md` と、このページ（`docs-site/src/content/docs/upstream.md` と `ja/upstream.md`）のバージョンを直す。
8. **PR は merge commit で入れる（squash しない）。** `git subtree pull` は、前の取り込みの commit の文の `git-subtree-dir:`・`git-subtree-split:` を履歴から探す。squash すると、その文が main から消える。
9. リリース（minor）の後、capture-ledger の `.upstream/capture-player` を上げる。

## `upstream/` の依存の勧告

`upstream/` の 2 つの lockfile（`upstream/wabac.js/yarn.lock`・`upstream/replayweb.page/yarn.lock`）の勧告は、Dependabot の PR では直しません。この repo の Dependabot security updates は、無効にしてあります（2026-12-23）。Dependabot alerts は有効のままで、勧告は repo の Security の画面に出ます。

- **実行時の依存**（配る `ui.js`・`sw.js` の元）の勧告は、毎日の audit が赤にします（`.github/workflows/audit.yml` が流す `scripts/audit-upstream.mjs`）。赤になったら、`upstream/` のほかの直しと同じに、人が直します。
  - lockfile に直ったバージョンが既に在るなら、その directory で `corepack yarn dedupe <名>` を流して寄せます。
  - `upstream/wabac.js/package.json` も変えるときは、`upstream/replayweb.page/yarn.lock` も追わせます（`portal:` で wabac の依存を写している）。追わせないと、ビューアの build が `yarn install --immutable` で落ちます。Node 24 で `upstream/replayweb.page/` の `corepack yarn install` を流して、結果を commit します。
  - 変えたファイルは `NOTICE.md` に載せます。lockfile 2 本と `upstream/wabac.js/package.json` の行は在るので、日付と中身を進めます。
  - 直せず、配る物に届かないと確かめた勧告だけ、`scripts/audit-upstream-rules.mjs` の除外の表に、訳と外す条件を書いて置きます（例: 配っていない Electron 版だけが使う electron-updater の下の物）。
- **build・試験の道具**（`devDependencies`）の勧告は、配る物に入りません。audit は見ないので、alert に残し、上流を取り込むときに見ます。
- 次に上流を取り込むとき、`yarn.lock` がぶつかることがあります。解き方は上の手順 4 です。

無効にした訳は 3 つです。

- Dependabot の PR は、ほとんどが build の道具の依存でした（2026-11-11 からの 6 週で来た 38 本のうち、実行時の依存は 3 本）。
- 上げられない依存では、`Dependabot Updates` の回が、lockfile を変えた push や新しい勧告の後に落ち続けました。`upstream/` で落ちた依存と directory の 17 組は、6 週で 1 度も通っていません（16 組は親の依存が古い範囲に留め、1 組は `portal:` の所で yarn が落ちた）。
- `upstream/` だけを確実に外す設定が、GitHub の文書に見つかりませんでした。`dependabot.yml` の `exclude-paths` は、文書ではバージョンを上げる PR にだけ効きます。

設定は repo の全体に効くので、根の `pnpm-lock.yaml` にも security の PR は来ません。根の依存は、同じ audit の `pnpm audit` が見ます。

無効にした時に開いていた Dependabot の PR は、手で閉じました。設定を有効に戻すと、開いている alert に、PR と回がまた来る見込みです。閉じた PR と同じバージョンは、その PR を reopen しないと来ません。

## 直しを上流へ返すなら

DER の署名を照合できない件は、上流でも役に立ちます（replayweb.page の issue #520 が近い症状）。上流の README は、PR の前に issue を立てるよう頼んでいます。外へ出す操作なので、出すかは利用者が決めます。
