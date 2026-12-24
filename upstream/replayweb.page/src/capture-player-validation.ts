// capture-player: 2026-12-24 に足した（CAPTURE-69）。Archive Info の Validation の数の下に出す注記。
// Validation は WARC の file の hash を計らない（ビューアはページに要る記録だけを範囲で読む）。照らしていない事と、
// アーカイブ全体の確かめ（wacz-validator）を書いた docs を出す。item-info.ts と embed-receipt.ts が使う。
import { html, nothing } from "lit";
import type { ItemType } from "./types";

export const WARC_NOT_CHECKED_DOCS =
  "https://uraitakahito.github.io/capture-player/what-it-changes/#signatures";

export const WARC_NOT_CHECKED = html`<p class="warc-not-checked">
  WARC files not checked: a changed record is not found here.
  <a href="${WARC_NOT_CHECKED_DOCS}" target="_blank"
    >How to check the whole archive</a
  >
</p>`;

// capture-player: 2026-12-24 に足した（CAPTURE-69）。合本（WACZ が 2 本以上）で、Validation の数の下に出す行:
// いくつの WACZ を照らしたか（数が全部を正しいと読めないように、残りを言う）と、無効の記録の在る WACZ の名
export function bundleLines(verify: ItemType["verify"]) {
  const {
    numArchives = 0,
    numArchivesChecked = 0,
    invalidArchives = [],
    checkedOnRead = false,
    numArchivesUnchecked = 0,
  } = verify ?? {};
  if (numArchives < 2) {
    return nothing;
  }
  const rest = numArchives - numArchivesChecked;
  // 照らせなかった物（読めない・取り込めない）と、後で照らす物（pagesQueryUrl の合本で、まだ索引を読んでいない物）
  const couldNot = checkedOnRead ? Math.min(numArchivesUnchecked, rest) : rest;
  const later = rest - couldNot;
  return html`<p class="archives-checked">
      Checked ${numArchivesChecked} of ${numArchives}
      archives${couldNot > 0
        ? html`; ${couldNot} could not be checked`
        : nothing}${later > 0
        ? html`; the other ${later} are checked when a page from them is read`
        : nothing}.
    </p>
    ${invalidArchives.length
      ? html`<p class="invalid-archives">
          Invalid in:
          ${invalidArchives.slice(0, 10).join(", ")}${invalidArchives.length >
          10
            ? html` and ${invalidArchives.length - 10} more`
            : nothing}
        </p>`
      : nothing}`;
}
