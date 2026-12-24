// capture-player: 2026-12-24 に足した（CAPTURE-69）。Archive Info の Validation の数の下に出す注記。
// Validation は WARC の file の hash を計らない（ビューアはページに要る記録だけを範囲で読む）。照らしていない事と、
// アーカイブ全体の確かめ（wacz-validator）を書いた docs を出す。item-info.ts と embed-receipt.ts が使う。
import { html } from "lit";

export const WARC_NOT_CHECKED_DOCS =
  "https://uraitakahito.github.io/capture-player/what-it-changes/#signatures";

export const WARC_NOT_CHECKED = html`<p class="warc-not-checked">
  WARC files not checked: a record changed after signing is not found here.
  <a href="${WARC_NOT_CHECKED_DOCS}" target="_blank"
    >How to check the whole archive</a
  >
</p>`;
