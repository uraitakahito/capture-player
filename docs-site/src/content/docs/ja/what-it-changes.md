---
title: 上流から変えたこと
description: capture-player が ReplayWeb.page 2.5.8 と wabac.js 2.28.3 から変えた所の全部。
---

`upstream/` の下で変えたファイルは、変えた日と一緒に [NOTICE.md](https://github.com/uraitakahito/capture-player/blob/main/NOTICE.md) に載っています。このページは、その直しが何をするかを書きます。

## 署名

capture-player は、[wacz-signer](https://github.com/uraitakahito/wacz-signer) や authsign が作る DER（Distinguished Encoding Rules、ASN.1 のバイナリの形）の ECDSA 署名を照合します。上流はこれを WebCrypto にそのまま渡していたので一度も合わず、それでも署名を「検証済み」と数えていました。capture-player は、合ったかどうかで署名を数え、署名の無いアーカイブは「not signed」と数えます。

署名は hash で `datapackage.json` を覆い、`datapackage.json` はほかの file の hash を持ちます。capture-player は、まるごと読む file でこの鎖を照らします。`datapackage.json`・`pages/pages.jsonl`・索引の hash を計り、あるはずの hash と比べます。上流は、そう頼まれた時（`useHashCheck=1`）だけ照らすので、署名の後に変えたアーカイブも、変えていない物と同じ数に見えました。署名を有効と数えるのは、署名が合い、しかもアーカイブの中の `datapackage.json` を覆う時だけです。`datapackage.json` が無いか署名した物でない時、`datapackage-digest.json` の hash が署名した物でない時、署名を照合できない時（証明書が崩れているなど）は、capture-player は署名を無効と数えます。上流は、これらを有効と、「not signed」と、または数えずにいました。読める `datapackage-digest.json` の無いアーカイブは「not signed」と数えます。

Archive Info の Validation の行（「4 hashes verified, 1 invalid」）は、照らした物だけを数えます。署名と、hash を比べた file です。まだ照らしていない file は数えません。上流はそれを無効と数えたので、正しく署名したアーカイブでも「1 invalid」と出て、合本ではどのアーカイブも無効の数を足しました。索引はアーカイブの初めのページを読む時に照らすので、その後に数が増えることがあります。それまでは、まだ照らしていない file の数を行に添えます。3 本の索引を照らした後に「11 hashes verified, 1 invalid」と出す合本は、その前は「8 hashes verified, 1 invalid, 3 not checked yet」と出します。Archive Info は、開くたびに数を読み直します。

合本では、Archive Info は、いくつのアーカイブを照らしたか（「Checked 2 of 5 archives」）と、無効の記録の在るアーカイブの名（「Invalid in: …」）も出します。ページの索引（`pagesQueryUrl`。capture-ledger が書く合本の形）の在る合本は、開く時に全部のアーカイブを読まず、上流はどれも照らしていませんでした。capture-player は、アーカイブの索引を初めて読む時（そのアーカイブのページか、ページの一覧の行を出す時）に、そのアーカイブの `datapackage-digest.json` と `datapackage.json` だけを読んで照らします。それまでのアーカイブは数えず、残りの数を行が言います。「8 hashes verified」と「Checked 2 of 5 archives」は、残りの 3 本が正しいとは言いません。読めなかったアーカイブは、30 秒より後にその索引を引く時に照らし直し、取り込めなかったアーカイブは、数に入れて「could not be checked」と言います。照らしが落ちても、再生は止まりません。埋め込んだビューア（`replay-with-info`）の receipt にも、同じ行が出ます。

WACZ を包んだ 1 つの file（`multi-wacz-package`。capture-workbench がクロールの行から落とす `.multi.wacz`）は、ふつうはそれ自体を署名していません。WACZ を入れた物で、署名は中の WACZ がそれぞれ持ちます。上流は外の file の署名の無さを数えたので、中の WACZ がみな署名していても「not signed」と出し、外の file もアーカイブの 1 本に数えていました。capture-player は外の file を数えず、まず外が自分の署名を持つかを言います（「This file is not signed itself. It holds 2 WACZ files; each one's own signature is checked below.」）。外が署名を持つ file は、ほかのアーカイブと同じく照らして数え、その署名が有効か無効かを行が言い、無効なら「this file」と名指します。続けて、中の署名のうち合った数（「Signatures inside: 1 of 2 valid」）と、証明書で照らした署名なら、その証明書の名（「signed by …」。署名が名乗るだけの名は出しません）を出し（署名の無い中の WACZ は、合わなかった物に数えません。署名の無い物が在る時は、署名した物を分けて数え（「1 of 2 signed WACZ files valid; 1 not signed」。署名を読めなかった物は「1 not checked」）、どれも署名していない時はそう言います（「none of the 5 WACZ files is signed」））、無効の物は file の中の名で挙げます。中の WACZ が元のバイトのままかは、ビューアは照らしません。それを言うのは file を作った側（capture-ledger）で、中の署名がそれぞれを示します。包んだ file をほかの WACZ と並べた JSON の合本では、包んだ file の中のアーカイブとほかの WACZ を同じに数えます。

Archive Info は、署名した者（Observed By と証明書へのリンク）・署名した hash（Package Hash）・署名者の公開鍵を、署名が照合に通った時だけ出します。通らない時は、名の代わりに「Not verified: the signature did not verify」と出し、hash も鍵も出しません。署名が通っても、署名が名乗る名（`signedData.domain`）が証明書の名（TLS のクライアントと同じ照らし方で、wacz-validator とも同じです: 証明書に subjectAltName の DNS 名が在ればそれを、無ければ subject の CN を見ます。大文字と小文字は区別しません。ワイルドカードは左端のラベルの頭か終わりに在る時だけで、「_.example.com」は「a.example.com」を覆い「example.com」を覆わず、「b_.example.com」は「buzz.example.com」を覆います）と合わない時は、「Not verified: no certificate for this name signed it」と出し、どちらの名も出しません。証明書が無く公開鍵だけで署名した物は名を名乗らないので、Observed By を出しません。包んだ file の中の署名の者（「signed by …」）も同じです。

`datapackage.json` が挙げるのにアーカイブに無い file は、まだ照らしていない物でなく、無い物と数えます（「2 hashes verified, 1 missing」）。照らす物が無いためです。無効とも言わず、合本では、file の欠けたアーカイブを名指します（「Missing files in: …」）。取り込みが途中で落ちたアーカイブは、落ちる前に署名を照らしていても、照らせなかった物に数えます。ページの索引の在る合本で開けなかったアーカイブも、後で開いて照らせるまでは同じに数えます。

WARC の file は hash を計りません。ビューアは、ページに要るレコードだけを読み、file のまるごとは読みません。署名の後に変えたレコードはここでは見つからないので、アーカイブ全体は、すべての file の hash を計る [wacz-validator](https://github.com/uraitakahito/wacz-validator) で確かめます。Archive Info は、1 本でも合本でも、Validation の数の下にそう書き（「WARC files not checked」）、この節へのリンクを出します。

## 途中で切れた file

途中で切れた file（`.multi.wacz` の落としが途中で止まった時など）は、「This file is incomplete: its zip directory does not end where the end record says. It may have been cut short while it was downloaded or copied; get it again.」と断ります。上流は、そうした file をページの無いアーカイブとして開いた（「0 pages」）ので、空のクロールに見えました。切れた file の末尾には、中に入れた WACZ の終わりの記録が残っていることが多く、上流はそれを読むか、記録が無ければ中央ディレクトリを当て推量で探していました。capture-player は、zip の中央ディレクトリが、終わりの記録の言う所（ZIP64 なら ZIP64 の終わりの記録の始まり）でちょうど終わるかを確かめます。欠けの無い zip ならどれも合い、後ろに余りの在る zip も合います。合わない時と、終わりの記録が無い時に断ります。URL で開く時（範囲で読む）も、手元の file を選んで開く時も同じです。

## ページの一覧のスナップショット

ページの一覧で、BrowserHive のスナップショットは `urn:` の代わりに、時点（「Snapshot after load」）と元の文書の URL を出します。Capture scripts の後の時点は、BrowserHive WACZ Profile 1.30.0 から `after-capture-scripts`、それより前は `after-behaviors` で、どちらも「Snapshot after capture scripts」と出ます。

## スナップショットの中の枠

BrowserHive のスナップショットは、枠を BrowserHive がその枠を撮ったスナップショットで開きます（[BrowserHive WARC Profile 1.5.0](https://uraitakahito.github.io/browserhive-warc-spec/1.5.0/ja/#frame-snapshots)・[BrowserHive WACZ Profile 1.27.0](https://uraitakahito.github.io/browserhive-specs/wacz-profile/1.27.0/ja/#snapshot-frames)）。スナップショットの中の `<frame>`・`<iframe>` は、元の `src` を残し、子のスナップショット（`urn:browserhive:frame-snapshot:`）を `data-browserhive-snapshot` で名指します。

改変していない ReplayWeb.page はこの属性を読まず、枠に記録した文書を出します。そのため枠には、スナップショットを撮った時ではなく、読み込んだ時のページが出ます。capture-player は枠を子のスナップショットで開き、子のスナップショットの中の枠も同じように開きます。記録した文書（スナップショットでない物）の枠は、上流と同じに開きます。

合本では、スナップショットはページの一覧の行（WACZ を名指す）から開き、子のスナップショットは同じ WACZ から読みます。

## Capture scripts が足した要素

スナップショットか、その枠の子のスナップショットに、capture scripts が足した要素（`data-capture-script`。[capture-scripts](https://github.com/uraitakahito/capture-scripts) の capture scripts が足した物に付ける属性）が在ると、再生の帯に「Elements added by capture scripts: N」と出ます。capture script ごとの数は、hover と click で出ます。

## ページの一覧の絵

ページの一覧に、BrowserHive の節目のスクリーンショットを出します。上流は `urn:thumbnail:<url>` だけを探しますが、BrowserHive WACZ にはそれが無いので、絵が出ませんでした。

- 再生したページの行には after-load のスクリーンショット（`urn:browserhive:screenshot:after-load:<url>`）、スナップショットの行には同じ時点のスクリーンショットを出します。
- 無ければ、上流と同じに出します（`urn:thumbnail:`、次に favicon か「No image」）。
- 合本では、行には自分の WACZ のスクリーンショットだけを出し、同じ URL を別に撮った物は出しません。
- 読み込む前に遷移したページでは、再生したページの行にスクリーンショットを出しません（スクリーンショットは読み込んだ URL で名付くため）。

## アーカイブが残さなかった本文

アーカイブが本文を残さなかった文書（`WARC-Truncated`）は、空のページの代わりに理由の知らせを出します。

## Archive Info

Archive Info に BrowserHive の欄があります。すべての本文を残したか、何を残さなかったか、文書、スナップショット、viewport、署名の方針、BrowserHive のバージョンとブラウザ、BrowserHive WACZ Profile へのリンク、WebRTC の通信は止めないという知らせです。

## 記録した乱数

撮ったページのスクリプトが受け取った乱数を BrowserHive WACZ が持つとき（`random/values.jsonl`、[BrowserHive WACZ Profile 1.26.0](https://uraitakahito.github.io/browserhive-specs/wacz-profile/1.26.0/ja/#random-reading)）、再生した文書の中でスクリプトが `Math.random`・`crypto.getRandomValues`・`crypto.randomUUID` を呼ぶ n 回目には、そのスクリプトと関数について記録した n 番目の値を返します。乱数で見せる物を選ぶページは、撮った時に選んだ物を選べます。記録した値の無い呼び出しには、改変していない ReplayWeb.page と同じ値を返します。

値を使うのは、sha256 が `datapackage.json` と合うときだけです。`random/recorder.js` は走らせません。ページが乱数の記録の値を 1 つでも受け取ると、再生の帯に「Random: recorded values」と出て、hover で数が出ます。

これで再生が撮った時と同じになるわけではありません。ほかの呼び出しも、ほかの物も、再生の側から来ます。

## 撮った時の窓

capture-player は BrowserHive のページを、撮った時の窓で出します。ページは、自分の居る窓で絵を選び（`srcset`・`<picture>`・CSS の `image-set()` と `resolution`）、スクリプトを走らせます（`devicePixelRatio`・`matchMedia`）。アーカイブが持つのは、撮ったブラウザがその窓で求めた物だけです（`datapackage.json` の `browserhive:capture.settings.viewport` と `devicePixelRatios`。BrowserHive の既定は 1280 × 800、DPR（device pixel ratio）1）。

capture-player は、再生の枠を撮った時の窓の大きさにし、枠の DPR が撮った時と同じになるよう CSS の `zoom` を置き、見る人の窓に収まるよう枠を縮め、ページのスクリプトには撮った時の `devicePixelRatio` を読ませます（上流は、アーカイブが言わないときはいつも 2 を返します）。枠の上の帯がそう知らせ、ボタンが 2 つあります。

- **Actual size** — 同じ枠を縮めずに出し、スクロールで見ます。
- **Use my window** — 上流と同じに、枠を窓いっぱいにします。ページは見る人の窓に合う絵の候補を求め、それはアーカイブに無いことがあります。スクリプトは撮った時の `devicePixelRatio` を読むままです。

窓を記録していないアーカイブは、上流と同じに再生します。

Chrome for Testing 156 で測りました。CSS の `zoom` で枠の DPR が変わることは、ほかのブラウザでは確かめていません。`zoom` が 1 より小さいとき（DPR 1 で撮った物を Retina の画面で見るとき）、マウスのホイールは見る人の窓よりも先までページをスクロールします。

## ページのスクリプトが見た言語

ページのスクリプトは、見る人のブラウザの言語（`navigator.language`・`navigator.languages`）を読み、その言語のページへ移ることがあります。アーカイブが持つのは、撮ったブラウザが行ったページだけなので、ほかの言語ではアーカイブに無い所へ移り、「Archived Page Not Found」になります。

capture-player は、アーカイブから言語を読み、見る人の言語の代わりにページのスクリプトに渡します。読むのは、主の文書の応答の記録の後に続く要求の記録の `Accept-Language` です（BrowserHive は 2 つを続けて書き、要求が `WARC-Concurrent-To` で応答を名指します）。アーカイブの中のどの文書も、枠の中の物も、撮った時の言語を読みます。枠の上の帯がそれを出します（「Page language en-US, en (as captured)」。**Use my window** の時も）。

替えるのは `navigator.language` と `navigator.languages` だけです。`Intl` の既定の locale と時間帯、worker が読む言語は、見る人の物のままです（ページが `blob:` の URL から作る worker は、アーカイブに依らずに動き、見る人の言語を見ます）。要求の記録が capture-player の読む所に無いアーカイブと、`browserhive:capture.settings.acceptLanguage` を記録したアーカイブ（その設定は見出しだけを替えたので、見出しはページのスクリプトが見た言語ではありません）は、上流と同じに再生します。同じ主のページを 10 分前までに撮ったほかのアーカイブと一緒に開いたアーカイブも同じです（capture-player は主のページの行をアーカイブを分けずに引くので、ほかのアーカイブの行が先に当たり、読みません）。

## 同期の XHR で読む部品

Chrome は、同期の `XMLHttpRequest` を service worker に渡しません。だから、記録から直に答えることはできません。上流が再生のページの中で動かす script（wombat）は、同じ URL を非同期に取っておき、ページが失敗した答えを読んだ時に、ページを読み直して、取っておいた物で答えます。上流は wombat 3.10.8 から、同期の要求そのものを送らなくなりました。要求は終わらないままになり、終わりを待って答えを読むページ（jQuery の `$.ajax({ async: false })` など）は答えを読まず、読み直しも起きず、部品が欠けたままになります。capture-player は、3.10.7 までの上流と同じに要求を送ります。capture-player の server が 404 を返し、読み直しが続きます。

上流は、ページが答えの中身（`response`・`responseText`・`responseXML`）を読んだ時だけ読み直します。capture-player は、状態の番号（`status`）を読んだ時も読み直します（例外は投げず、ページには今の 404 が見えます）。状態の番号だけを見て、200 でなければ中身を読まないページは、上流では、別の同期の要求が先に起こした読み直しに間に合った時だけ部品が出ます。capture-player では、読み直した後に記録から 200 で読めます。

読み直しには、守りを 2 つ付けています。

- 取りに行った答えが成功でなければ、取っておきません。記録に無い物（404）は覚えておき、その後の読み込みでは取りに行かず、capture-player の server の 404 で終わらせます。上流は、記録に無い物も取っておくので、中身を読むページには、読み直した後に 200 と再生の「見つからない」の字が返ります。404 でない失敗は覚えません（その時だけの失敗のことがあるため）。
- 読み直すのは、その読み込みで取っておいた物がある時だけで、続けて 4 度までです。同期の要求の URL が読み込むたびに替わるページ（名が `_` で始まらない query に時刻を付ける、など）は、取っておいた物を URL で探すので見つからず、上流では読み直しが止まらないことがあります。capture-player は 4 度で止めます。代わりに、そのような URL を状態の番号だけで見るページは、上流では読み直さないのに、capture-player では 4 度読み直します。読み直しの数は、最後の読み直しから 30 秒の後に数え直します。jQuery の `cache: false` が付ける `_` は当たりません。

部品が出ない物も残ります。

- 状態の番号も中身も読まず、`readyState` や `onload` の有無だけで決めるページ。
- 読んだ中身で次の同期の要求が決まる、という読みが 5 段以上続くページ（4 度で止まるため）。
- 読み直しの間が 30 秒を越えるページは、数え直すので、上限で止まりません。

## src が空の枠を、ページのスクリプトが移す

ページの中には、枠を `<iframe src="">` で書いておき、見える所に来た時にスクリプトで移す（`frame.contentWindow.location.replace(url)`）物があります。`src` の属性が空の字の枠は `about:blank` のままですが、`iframe.src` は空の字を、枠の在るページの URL に解きます。wombat は、枠が空かを `iframe.src` で判じるので、この枠を空の枠と判じず、枠の `location` を書き換えませんでした。スクリプトは枠をアーカイブの外の元の URL へ移そうとし、再生の Content Security Policy（`frame-src`）が遮って、枠は空のままでした（ニコニコ大百科の記事の関連動画など）。capture-player は、`src` の属性が空の字の枠を、`src` の無い枠と同じに空の枠と判じます。移し先は再生の URL になり、枠にはアーカイブの中の物が出ます。ページのスクリプトが読む値（`getAttribute('src')`・`iframe.src`）は変わりません。

## Resources の Download

上流では、Resources のタブの Download Resource のアイコンを押しても、Chrome では何も落ちません。リンクに `download` の属性があると、Chrome は要求を service worker に渡さずにサーバーへ送り、サーバーは 404 を返します。capture-player は属性を外し、download を service worker が答えます（CAPTURE-24）。

- 記録の本文が attachment で落ち、Resources のタブは画面に残ります。確かめたのは Chrome だけで、Safari と Firefox は試していません。
- 転送は記録の中で辿ります。ビューアが WACZ を名指すために作る転送も合わせて、10 回までです。ブラウザには `Location` を返さないので、記録の転送がほかのサイトを指していても、ページはそのサイトへ移りません。
- 渡せる物が無い時（URL や転送の先が記録に無い・転送が多すぎる・本文を残さなかった）は、代わりに字の file `<名>.not-in-archive.txt` が落ちます。訳と、capture-player が作った物でアーカイブの中身ではないことを書きます。
- 記録された 404・500 の本文は、file の名の拡張子の前に status を入れて落とします（`missing.status-404.html`・`app.status-500.js` など）。

## helper proxy に送らない

capture-player は、アーカイブの URL を Webrecorder の helper proxy に送りません。

## About

About は、改変した物であること、ソースの在処、ライセンスを言います。

上の帯の User Docs と、About の documentation のリンクは、この docs サイトを新しいタブで開きます。上流は `/docs` を指しますが、server は `/docs` を配りません。

ホームの画面は、capture-player の説明と、このサイトへのリンクを出します。上流は ReplayWeb.page の紹介のページを指します。アーカイブを 1 つも開いていない時は、WACZ のファイルを開けばそこに出ると言います。上流は ArchiveWeb.page と Browsertrix を勧めます。

## Google Drive を開かない

capture-player は Google Drive からアーカイブを開かず、Google のサインインの script も読みません。上流は `googledrive://` のアドレスを、Webrecorder の helper proxy に公開のファイルかを問い、その後 `apis.google.com` から Google の script を読んで Google にサインインを求めて開きます。capture-player はどちらも無いビューアを build し（[helper proxy に送らない](#helper-proxy-に送らない)）、`googledrive://` のアドレスでは待たずに「Opening an archive from Google Drive is not supported in this viewer.」と出します。About のプライバシーの注も同じことを言います。上流は、Google Drive が許可を求めることがある、と言います。

## 変えていないこと: WebRTC

capture-player は、再生したページが WebRTC（UDP）の通信を送るのを**止めません**。ページは見る人のブラウザで自分の JavaScript を走らせて再生され、Content-Security-Policy でも差し込んだスクリプトでも止まりません（2026-11-11 に Chrome for Testing 156 で測りました）。
