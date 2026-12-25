// e2e の見本のうち、src が空の iframe をページのスクリプトが移すページを試す empty-src-frame.wacz を、手で組んで
// 書き出す（CAPTURE-578）。
//
//   node test-e2e/fixtures/make-empty-src-frame.ts
//
// ページの移し方はニコニコ大百科の遅延読み込み（nicopedia_pc_defer.js）と同じ: 枠は `src=""` で置き、行き先を
// `data-src` に持ち、IntersectionObserver が見えた枠に `contentWindow.location.replace(dataset.src)` を打つ。
// 対照の枠は src を持たない（上流の wombat のままでも、空の枠と判じて移し先を書き換える）。
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packWacz, type Rec } from "./pack-wacz.ts";

const HOST = "http://fixture.test";

const page = `<!doctype html><html><head><meta charset="utf-8"><title>empty src frame fixture</title></head>
<body>
<iframe id="blank" src="" data-src="${HOST}/child?frame=blank" width="300" height="80"></iframe>
<iframe id="nosrc" data-src="${HOST}/child?frame=nosrc" width="300" height="80"></iframe>
<script>
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      e.target.contentWindow.location.replace(e.target.dataset.src);
    }
  });
  for (const t of document.querySelectorAll("iframe[data-src]")) io.observe(t);
</script></body></html>`;

const child = `<!doctype html><html><head><meta charset="utf-8"><title>child</title></head>
<body><p id="mark">child loaded</p></body></html>`;

const RECORDS: Rec[] = [
  { path: "/", status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: page },
  {
    path: "/child?frame=blank",
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: child,
  },
  {
    path: "/child?frame=nosrc",
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: child,
  },
];

writeFileSync(
  join(import.meta.dirname, "empty-src-frame.wacz"),
  packWacz(HOST, "empty-src-frame-fixture", "empty src frame fixture", RECORDS),
);
console.log(`empty-src-frame.wacz: ${String(RECORDS.length)} records`);
