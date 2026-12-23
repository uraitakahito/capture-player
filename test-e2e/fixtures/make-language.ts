// e2e の見本のうち、見る人のブラウザの言語で行き先を選ぶページを試す language-*.wacz を、手で組んで書き出す（CAPTURE-585）。
//
//   node test-e2e/fixtures/make-language.ts
//
// `/` のページの script は、`navigator.language` の頭の 2 字が `ja` か `ko` なら、記録に無い `/ja/`・`/ko/` へ移る。
// 撮った時の言語は英語（要求の記録の `accept-language: en-US,en;q=0.9`）なので、撮った時は `/` に居た。
// 子の枠（`/frame`）は、ページの JS が見た言語を字に書く。
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packWacz, type PackOptions, type Rec } from "./pack-wacz.ts";

const HOST = "http://fixture.test";

const page = `<!doctype html><html><head><meta charset="utf-8"><title>language fixture</title>
<script>
  var lang = (navigator.language || "").split("-")[0];
  if (lang === "ja" || lang === "ko") location.replace("/" + lang + "/");
</script></head>
<body><p id="captured">the page as captured</p><iframe id="child" src="/frame"></iframe></body></html>`;

const frame = `<!doctype html><html><head><meta charset="utf-8"><title>child</title></head>
<body><p id="lang"></p>
<script>document.getElementById("lang").textContent = navigator.language + " " + navigator.languages.join(",");</script>
</body></html>`;

const RECORDS: Rec[] = [
  { path: "/", status: 200, headers: { "Content-Type": "text/html; charset=utf-8" }, body: page },
  {
    path: "/frame",
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: frame,
  },
];

const SETTINGS = { viewport: { width: 1280, height: 800 }, devicePixelRatios: [1] };
const ENGLISH = { "accept-language": "en-US,en;q=0.9" };

const FIXTURES: [string, PackOptions][] = [
  // 撮った時の言語が読める
  ["language.wacz", { requestHeaders: ENGLISH, capture: { settings: SETTINGS } }],
  // 窓の記録が無い（言語は読める。帯は窓の無い形で、言語も出す）
  ["language-no-window.wacz", { requestHeaders: ENGLISH, capture: { settings: {} } }],
  // 要求の記録が無い（読めない。上流のまま）
  ["language-no-request.wacz", { capture: { settings: SETTINGS } }],
  // 言語を頼んだ取り込み（見出しは頼んだ値で、ページの JS は見出しと違う言語を見ていた。読まない）
  [
    "language-asked.wacz",
    {
      requestHeaders: { "accept-language": "ja" },
      capture: { settings: { ...SETTINGS, acceptLanguage: "ja" } },
    },
  ],
];

for (const [name, opts] of FIXTURES) {
  writeFileSync(
    join(import.meta.dirname, name),
    packWacz(HOST, "language-fixture", "language fixture", RECORDS, opts),
  );
  console.log(`${name}: ${String(RECORDS.length)} records`);
}
