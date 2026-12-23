// e2e の見本のうち、Resources の Download（CAPTURE-24）を試す download.wacz を、手で組んで書き出す。
//
//   node test-e2e/fixtures/make-download.ts
//
// 記録は本物の撮りではなく、試験のために組んだ物。host は `fixture.test`（名前の解けない、試験の名）。
// 外を指す転送の先は `outside.invalid`（.invalid は名前が解けないと決まっている。漏れても外へは繋がらない）。
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packWacz, type Rec } from "./pack-wacz.ts";

const DIR = import.meta.dirname;
const HOST = "http://fixture.test";

const html = (title: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><p>${title}</p></body></html>`;

/** 記録（並びは urlkey の順に揃えて書く） */
export const RECORDS: Rec[] = [
  {
    path: "/",
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: html("download fixture"),
  },
  {
    path: "/file.txt",
    status: 200,
    headers: { "Content-Type": "text/plain" },
    body: "hello download\n",
  },
  { path: "/loop", status: 302, headers: { Location: "/loop" }, body: "" },
  { path: "/loop-a", status: 302, headers: { Location: "/loop-b" }, body: "" },
  { path: "/loop-b", status: 302, headers: { Location: "/loop-a" }, body: "" },
  {
    path: "/missing",
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
    body: html("archived 404"),
  },
  {
    path: "/missing.js",
    status: 500,
    headers: { "Content-Type": "application/javascript" },
    body: "// archived 500\n",
  },
  {
    path: "/outside",
    status: 302,
    headers: { Location: "https://outside.invalid/canary" },
    body: "",
  },
  { path: "/redirect", status: 302, headers: { Location: "/file.txt" }, body: "" },
];

writeFileSync(
  join(DIR, "download.wacz"),
  packWacz(HOST, "download-fixture", "download fixture", RECORDS),
);
console.log(`download.wacz: ${String(RECORDS.length)} records`);
