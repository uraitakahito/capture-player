// e2e の見本のうち、Resources の Download（CAPTURE-24）を試す download.wacz を、手で組んで書き出す。
//
//   node test-e2e/fixtures/make-download.ts
//
// 記録は本物の撮りではなく、試験のために組んだ物。host は `fixture.test`（名前の解けない、試験の名）。
// 外を指す転送の先は `outside.invalid`（.invalid は名前が解けないと決まっている。漏れても外へは繋がらない）。
// 時刻と record の id を決めて組むので、何度流しても同じバイト列になる。
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, gzipSync } from "node:zlib";
import { writeZip, type Entry } from "./wacz-zip.ts";

const DIR = import.meta.dirname;
const HOST = "http://fixture.test";
const TS = "20261223000000";
const DATE = "2026-12-23T00:00:00Z";

interface Rec {
  path: string;
  status: number;
  headers: Record<string, string>;
  body: string;
}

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

const reason: Record<number, string> = { 200: "OK", 302: "Found", 404: "Not Found" };

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const base32 = (b: Buffer) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of b) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += A[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
};

const warcParts: Buffer[] = [];
const cdx: string[] = [];
let offset = 0;
RECORDS.forEach((r, i) => {
  const url = HOST + r.path;
  const body = Buffer.from(r.body, "utf8");
  const head = [
    `HTTP/1.1 ${String(r.status)} ${reason[r.status] ?? ""}`,
    ...Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`),
    `Content-Length: ${String(body.length)}`,
    "",
    "",
  ].join("\r\n");
  const block = Buffer.concat([Buffer.from(head, "utf8"), body]);
  const payloadDigest = "sha256:" + base32(createHash("sha256").update(body).digest());
  const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
  const warcHead = [
    "WARC/1.1",
    "WARC-Type: response",
    `WARC-Record-ID: <urn:uuid:${id}>`,
    `WARC-Date: ${DATE}`,
    `WARC-Target-URI: ${url}`,
    `WARC-Payload-Digest: ${payloadDigest}`,
    "Content-Type: application/http; msgtype=response",
    `Content-Length: ${String(block.length)}`,
    "",
    "",
  ].join("\r\n");
  const rec = gzipSync(
    Buffer.concat([Buffer.from(warcHead, "utf8"), block, Buffer.from("\r\n\r\n")]),
    { level: 9 },
  );
  const surt = `test,fixture)${r.path}`;
  const mime = (r.headers["Content-Type"] ?? "unk").split(";")[0];
  cdx.push(
    `${surt} ${TS} ${JSON.stringify({
      url,
      mime,
      status: String(r.status),
      digest: payloadDigest,
      length: String(rec.length),
      offset: String(offset),
      filename: "data.warc.gz",
    })}`,
  );
  warcParts.push(rec);
  offset += rec.length;
});

const files: [string, Buffer][] = [
  ["archive/data.warc.gz", Buffer.concat(warcParts)],
  ["indexes/index.cdxj", Buffer.from(cdx.sort().join("\n") + "\n")],
  [
    "pages/pages.jsonl",
    Buffer.from(
      [
        JSON.stringify({ format: "json-pages-1.0", id: "pages", title: "All Pages" }),
        JSON.stringify({
          id: "download-fixture",
          url: HOST + "/",
          ts: DATE,
          title: "download fixture",
        }),
        "",
      ].join("\n"),
    ),
  ],
];
const pkg = {
  profile: "data-package",
  wacz_version: "1.1.1",
  title: "download fixture",
  created: DATE,
  mainPageURL: HOST + "/",
  mainPageDate: DATE,
  resources: files.map(([path, data]) => ({
    name: path.split("/").at(-1),
    path,
    hash: "sha256:" + sha256(data),
    bytes: data.length,
  })),
};
files.push(["datapackage.json", Buffer.from(JSON.stringify(pkg, null, 2) + "\n")]);

// 1980-01-01 の DOS の時刻（決めた値にして、何度流しても同じバイト列にする）。WACZ の中は圧縮しない（STORED）:
// wabac.js は WARC の record を ZIP の中から範囲で読むので、ZIP で圧縮すると読めない（2026-12-23 に踏んだ）。
const entries: Entry[] = files.map(([name, data]) => ({
  name,
  method: 0,
  time: 0,
  date: 0x21,
  crc: crc32(data),
  size: data.length,
  raw: data,
}));
writeFileSync(join(DIR, "download.wacz"), writeZip(entries));
console.log(`download.wacz: ${String(RECORDS.length)} records`);
