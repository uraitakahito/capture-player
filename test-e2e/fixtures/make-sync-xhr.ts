// e2e の見本のうち、同期の XHR で部品を読むページを試す sync-xhr.wacz（t-xm8s）と sync-xhr-guards.wacz（CAPTURE-615）を、
// 手で組んで書き出す。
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

// sync-xhr-guards.wacz（CAPTURE-615）: 読み方の違う同期の XHR のページを 1 つずつ。どのページも #part に結果を書く。
// - statusOnly: 状態の番号だけを見る（200 でなければ中身を読まない）。読めたら "loaded:<中身>"、だめなら "status:<番号>"
// - readerShow: 終わったら状態に依らず中身を読み（jQuery と同じ）、statusOnly と同じ形で書く
// - reader: 中身を読むだけ
// /poll.txt?n= の値はページの実の時刻（performance.timeOrigin）で、読み込みごとに必ず変わる。wabac は query の違う
// 記録 /poll.txt?n=1 に寄せて 200 で答えるが、取り置きは URL で探すので見つからない。
const guardPage = (
  script: string,
) => `<!doctype html><html><head><meta charset="utf-8"><title>sync XHR guards</title></head>
<body><p id="part">not loaded</p>
<script>
  const show = (t) => { document.getElementById("part").textContent = t; };
  const send = (url) => { const x = new XMLHttpRequest(); x.open("GET", url, false); x.send(); return x; };
  const statusOnly = (url) => { const x = send(url); show(x.status === 200 ? "loaded:" + x.responseText : "status:" + String(x.status)); };
  // wombat は、取り損ねた同期の XHR の中身を読むと例外を投げる（jQuery は受け止める）
  const read = (x) => { try { return x.responseText; } catch (e) { return ""; } };
  const readerShow = (url) => { const x = send(url); const t = read(x); show(x.status === 200 ? "loaded:" + t : "status:" + String(x.status)); };
  const reader = (url) => { read(send(url)); };
  const changing = () => "/poll.txt?n=" + String(Math.floor(performance.timeOrigin));
  ${script}
</script></body></html>`;

const text = (path: string, body: string): Rec => ({
  path,
  status: 200,
  headers: { "Content-Type": "text/plain" },
  body,
});
const html = (path: string, script: string): Rec => ({
  path,
  status: 200,
  headers: { "Content-Type": "text/html; charset=utf-8" },
  body: guardPage(script),
});

const GUARDS: Rec[] = [
  // 状態だけを見る 1 つ
  html("/status", `statusOnly("/part.txt");`),
  // 中身を読む物が先に読み直しを起こし、遅れて状態だけを見る物が出る（取り合いで欠けた形）
  html("/race", `reader("/a.txt"); setTimeout(() => statusOnly("/part.txt"), 800);`),
  // 記録に無い URL を、中身を読んで確かめる
  html("/missing", `readerShow("/nothing.txt");`),
  // 送るが、結果を読まない
  html("/ignored", `send("/a.txt"); show("done");`),
  // 読み込みごとに変わる URL を、中身で読む・状態だけで見る
  html("/count-reader", `reader(changing()); show("done");`),
  html("/count-status", `statusOnly(changing());`),
  text("/a.txt", "a"),
  text("/part.txt", "part"),
  text("/poll.txt?n=1", "poll"),
].sort((x, y) => (x.path < y.path ? -1 : 1));

writeFileSync(
  join(import.meta.dirname, "sync-xhr-guards.wacz"),
  packWacz(HOST, "sync-xhr-guards", "sync XHR guards fixture", GUARDS),
);
console.log(`sync-xhr-guards.wacz: ${String(GUARDS.length)} records`);
