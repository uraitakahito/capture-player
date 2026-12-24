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

// capture-player: 2026-12-25 に足した（CAPTURE-590）。Validation の数の行に足す、まだ照らしていない file の数
// （「, 3 not checked yet」）。索引は、そのアーカイブの索引を初めて読む時に照らすので、それまでの数は途中の数。
// 途中の数を、照らし終えた数のように見せない
export function pendingPart(numPending = 0) {
  return numPending > 0 ? html`, ${numPending} not checked yet` : nothing;
}

// capture-player: 2026-12-24 に足した（CAPTURE-69）。合本（WACZ が 2 本以上）で、Validation の数の下に出す行:
// いくつの WACZ を照らしたか（数が全部を正しいと読めないように、残りを言う）と、無効の記録の在る WACZ の名
//
// capture-player: 2026-12-25 に足した（CAPTURE-33）。WACZ を包んだ 1 つの file（multi-wacz-package）では、先頭に、
// 外の file の署名（無い・有効・無効）と、中の WACZ の数、中の署名のうち照合に通った数と、照合した証明書の名を出す。
// 中が元のバイトのままかはビューアは照らさないので、「元の」「バイトのまま」とは言わない
export function bundleLines(verify: ItemType["verify"]) {
  const {
    numArchives = 0,
    numArchivesChecked = 0,
    invalidArchives = [],
    checkedOnRead = false,
    numArchivesUnchecked = 0,
    wrappedPackage = false,
    numArchivesValid = 0,
    innerSigners = [],
    outerSignature = "unknown",
  } = verify ?? {};
  if (numArchives < 2 && !(wrappedPackage && numArchives > 0)) {
    return nothing;
  }
  const rest = numArchives - numArchivesChecked;
  // 照らせなかった物（読めない・取り込めない）と、後で照らす物（pagesQueryUrl の合本で、まだ索引を読んでいない物）
  const couldNot = checkedOnRead ? Math.min(numArchivesUnchecked, rest) : rest;
  const later = rest - couldNot;
  const wrapped = wrappedPackage
    ? html`<p class="wrapped-package">
          ${outerSignature === "none"
            ? "This file is not signed itself."
            : outerSignature === "valid"
              ? "This file has its own signature, which is valid."
              : outerSignature === "invalid"
                ? "This file has its own signature, which is invalid."
                : "This file's own signature is not checked yet."}
          It holds ${numArchives} WACZ file${numArchives === 1 ? "" : "s"};
          each one's own signature is checked below.
        </p>
        <p class="inner-signatures">
          Signatures inside: ${numArchivesValid} of ${numArchives}
          valid${innerSigners.length
            ? html` (signed by ${innerSigners.join(", ")})`
            : nothing}.
        </p>`
    : nothing;
  return html`${wrapped}<p class="archives-checked">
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
