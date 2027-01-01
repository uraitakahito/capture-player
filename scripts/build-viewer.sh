#!/usr/bin/env bash
# ビューア（upstream/ の wabac.js と replayweb.page）を build し、server が配る 6 つを置き場に揃える。
#
#   bash scripts/build-viewer.sh [置き場]      # 既定は public/（server の既定の staticDir）
#
# - Node 22〜24 で走らせる（上流の replayweb.page の engines が node >=22 <25）。手元の nodenv なら
#   `NODENV_VERSION=24.15.0 pnpm run build:viewer`。server（src/）は Node 26 のまま。
# - 上流の 2 つは、それぞれ自分の yarn（corepack・4.17.1）と lockfile で入れる。pnpm の workspace に入れない。
# - replayweb.page の webpack は filesystem の cache を持ち、wabac を直しても sw.js を写し直さないことがある
#   （2026-11-12 に踏んだ）。毎回 node_modules/.cache を消す。
# - GIT_TAG・GIT_REV が在れば /__version と /SOURCE.txt と About に入れる（Dockerfile が渡す）。
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
out=${1:-"$root/public"}

major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 22 ] || [ "$major" -gt 24 ]; then
  echo "build-viewer: Node 22〜24 で走らせてください（いまは $(node -v)）。手元なら NODENV_VERSION=24.15.0" >&2
  exit 1
fi

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

cd "$root/upstream/wabac.js"
corepack yarn install --immutable
corepack yarn build
# wombat への patch（.yarn/patches/）が、build した物に入ったかを見る。直しは 3 か所: 同期の XHR を送らない
# `return;` を外す（t-xm8s）・src の属性が空の字の iframe を空の枠と判じる（CAPTURE-578）・同期の XHR の `status` を
# 読んでも読み直し、記録に無い物を取り置かず、続けての読み直しを 4 度までにする（CAPTURE-615）。上流の新しいバージョンで
# patch を作り直す時に 1 か所を落とすと、ここで止まる。wombat は sw.js の中に、縮めずに文字列として入る（改行は \n
# の 2 字）。
if ! grep -qF 'capture-player: removed `return;` (added in wombat 3.10.8)' dist/sw.js ||
  grep -qF "xhrResponseOverride(this, 'responseXML');\\n          return;" dist/sw.js ||
  ! grep -qF "capture-player: an iframe whose src attribute is the empty string" dist/sw.js ||
  ! grep -qF "this.wb_getAttribute.call(iframe, 'src') === ''" dist/sw.js ||
  ! grep -qF 'capture-player: reading `status` also asks for the reload' dist/sw.js ||
  ! grep -qF "const CAPTURE_PLAYER_RELOAD_LIMIT = 4;" dist/sw.js ||
  ! grep -qF "'__wb_xhr_data:none:' + this.key" dist/sw.js; then
  echo "build-viewer: sw.js の wombat に capture-player の patch が当たっていない（upstream/wabac.js/package.json の @webrecorder/wombat を見る）" >&2
  exit 1
fi

cd "$root/upstream/replayweb.page"
rm -rf node_modules/.cache
corepack yarn install --immutable
corepack yarn run webpack --mode production --config webpack.capture-player.cjs

rwp=$(node -p 'require("./package.json").version')
wabac=$(node -p 'require("../wabac.js/package.json").version')
wombat=$(node -p 'require("../wabac.js/node_modules/@webrecorder/wombat/package.json").version')
tag=${GIT_TAG:-}
rev=${GIT_REV:-dev}

mkdir -p "$out"
cp index.html ui.js sw.js "$out/"
cp "$root/LICENSE" "$out/LICENSE"
printf '{"version":"%s","revision":"%s","replaywebpage":"%s","wabac":"%s"}\n' \
  "${tag:-unknown}" "$rev" "$rwp" "$wabac" > "$out/__version"
printf 'capture-player %s (%s)\nlicense: AGPL-3.0-or-later\nsource: https://github.com/uraitakahito/capture-player/tree/%s\nbased on: replayweb.page %s, wabac.js %s and wombat %s by Webrecorder (modified; see NOTICE.md)\n' \
  "${tag:-unknown}" "$rev" "${tag:-main}" "$rwp" "$wabac" "$wombat" > "$out/SOURCE.txt"
echo "build-viewer: ${out} に 6 つを置いた（replayweb.page ${rwp}・wabac.js ${wabac}・${tag:-タグなし}）"
