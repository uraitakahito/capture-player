// e2e の見本のうち、同期の XHR で部品を読むページを試す sync-xhr.wacz を、手で組んで書き出す（t-xm8s）。
//
//   node test-e2e/fixtures/make-sync-xhr.ts
//
// ページの読み方は jQuery の `$.ajax({ async: false })` と同じ: send() から戻った時に readyState が 4 なら、
// 答えの良し悪しに依らず responseText を読む。Chrome は同期の XHR を service worker に渡さないので、1 度目は
// server の 404 で終わる。wombat は、その答えが読まれた時に、非同期に取っておいた記録を控えてページを読み直す。
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packWacz, type Rec } from "./pack-wacz.ts";

const HOST = "http://fixture.test";

const page = `<!doctype html><html><head><meta charset="utf-8"><title>sync XHR fixture</title></head>
<body><p id="part">not loaded</p>
<script>
  const xhr = new XMLHttpRequest();
  xhr.open("GET", "/part.txt", false);
  xhr.send();
  if (xhr.readyState === 4) {
    const text = xhr.responseText;
    if (xhr.status === 200) document.getElementById("part").textContent = text;
  }
</script></body></html>`;

const RECORDS: Rec[] = [
  { path: "/", status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: page },
  {
    path: "/part.txt",
    status: 200,
    headers: { "Content-Type": "text/plain" },
    body: "loaded by a sync XHR",
  },
];

writeFileSync(
  join(import.meta.dirname, "sync-xhr.wacz"),
  packWacz(HOST, "sync-xhr-fixture", "sync XHR fixture", RECORDS),
);
console.log(`sync-xhr.wacz: ${String(RECORDS.length)} records`);
