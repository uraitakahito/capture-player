// e2e の見本（元の WACZ を包んだ 1 つの file・multi-wacz-package）を、bucket/signed/ の写しから書き出す（CAPTURE-33）。
//
//   node test-e2e/fixtures/derive-wrapped.ts
//
// capture-ledger v0.133.0 の GET /api/crawls/:id/replay-bundle/wacz（src/replay-bundle/package.ts）と同じ形に組む:
// 中の WACZ はバイトのまま無圧縮で入れ、外の datapackage.json は profile multi-wacz-package・resources は WACZ だけ・
// title に「外は署名なし」。外の datapackage-digest.json は、外を署名した見本（wrapped-outer-signed）のほかは無い。
// 署名し直さない（作り物の鍵は要らない）。
// - wrapped-signed.multi.wacz: 署名の正しい 2 本（a・b。どちらも signed-der.wacz の写し）
// - wrapped-mixed.multi.wacz: 正しい 1 本（a）と、署名を壊した 1 本（tampered）
// - wrapped-other-domain.multi.wacz: 署名の名乗る domain が証明書の CN と合わない 1 本（other-domain。CAPTURE-69）
// - wrapped-unsigned.multi.wacz・wrapped-partly-signed.multi.wacz: 署名の無い 2 本／正しい 1 本・壊した 1 本・署名の
//   無い 1 本（CAPTURE-69）
// - wrapped-outer-signed.multi.wacz: 正しい 2 本を包み、外に a.wacz の datapackage-digest.json を写した物。外の署名は
//   外の datapackage.json を覆わないので、無効に数える（外が署名を持つ時を「署名していない」と言わないか）
// - bucket/signed/wrapped.multi.wacz・wrapped-in-json.json: wrapped-signed.multi.wacz の写しと、それと署名を壊した
//   tampered.wacz を並べた JSON の合本（ふつうの WACZ を、包んだ file の中と取り違えて数から落とさないか）
// - wrapped-cut-boundary・wrapped-cut-middle・wrapped-cut-end.multi.wacz: wrapped-signed.multi.wacz を、中の a.wacz と
//   b.wacz の境・b.wacz の途中・外の終わりの記録の中で切った物（落とすのが途中で切れた file。空の file として開かず、
//   切れていると言うか）
//
// 時刻を決めて組むので、何度流しても同じバイト列になる。
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { content, readZip, writeZip, type Entry } from "./wacz-zip.ts";

const DIR = import.meta.dirname;
const CRAWL = "00000000-0000-4000-8000-000000000033";
// 2026-12-24T00:00:00（DOS の時刻と日付）
const TIME = 0;
const DATE = ((2026 - 1980) << 9) | (12 << 5) | 24;

const stored = (name: string, data: Buffer): Entry => ({
  name,
  method: 0,
  time: TIME,
  date: DATE,
  crc: crc32(data),
  size: data.length,
  raw: data,
});

const wrap = (file: string, names: string[], outerDigest?: Buffer): Buffer => {
  const members = names.map((n) => ({
    name: n,
    bytes: readFileSync(join(DIR, "bucket", "signed", n)),
  }));
  const datapackage = Buffer.from(
    `${JSON.stringify(
      {
        profile: "multi-wacz-package",
        wacz_version: "1.1.1",
        title: `クロール ${CRAWL.slice(0, 8)} の合本 r1 を包んだ物（元の WACZ ${String(members.length)} 本・外は署名なし）`,
        software: "capture-ledger",
        created: "2026-12-24T00:00:00.000Z",
        resources: members.map((m) => ({
          name: m.name,
          path: m.name,
          hash: `sha256:${createHash("sha256").update(m.bytes).digest("hex")}`,
          bytes: m.bytes.length,
        })),
        "capture-ledger:replayBundle": { crawlId: CRAWL, rev: 1, files: [] },
      },
      null,
      2,
    )}\n`,
  );
  const zip = writeZip([
    ...members.map((m) => stored(m.name, m.bytes)),
    stored("datapackage.json", datapackage),
    ...(outerDigest ? [stored("datapackage-digest.json", outerDigest)] : []),
  ]);
  writeFileSync(join(DIR, file), zip);
  return zip;
};

const signed = wrap("wrapped-signed.multi.wacz", ["a.wacz", "b.wacz"]);
wrap("wrapped-mixed.multi.wacz", ["a.wacz", "tampered.wacz"]);
// 署名の名乗る domain が証明書の CN と合わない 1 本だけを包んだ物（中の署名の者に、その名を出さないか。CAPTURE-69）
wrap("wrapped-other-domain.multi.wacz", ["other-domain.wacz"]);
// 署名の無い WACZ だけを包んだ物と、署名した物（正しい 1 本・壊した 1 本）と混ぜた物（中の署名の行が、署名の無い
// 物を無効と読ませないか。CAPTURE-69）
wrap("wrapped-unsigned.multi.wacz", ["unsigned-1.wacz", "unsigned-2.wacz"]);
wrap("wrapped-partly-signed.multi.wacz", ["a.wacz", "tampered.wacz", "unsigned-1.wacz"]);
const digest = readZip(readFileSync(join(DIR, "bucket", "signed", "a.wacz"))).find(
  (e) => e.name === "datapackage-digest.json",
);
if (!digest) throw new Error("a.wacz に datapackage-digest.json が無い");
wrap("wrapped-outer-signed.multi.wacz", ["a.wacz", "b.wacz"], content(digest));

writeFileSync(join(DIR, "bucket", "signed", "wrapped.multi.wacz"), signed);
const hashOf = (name: string) =>
  `sha256:${createHash("sha256")
    .update(readFileSync(join(DIR, "bucket", "signed", name)))
    .digest("hex")}`;
writeFileSync(
  join(DIR, "bucket", "signed", "wrapped-in-json.json"),
  `${JSON.stringify(
    {
      title: "a plain WACZ and a wrapped file (CAPTURE-33)",
      resources: ["tampered.wacz", "wrapped.multi.wacz"].map((name) => ({
        name,
        path: `/wacz/signed/${name}`,
        hash: hashOf(name),
        crawlId: CRAWL,
      })),
    },
    null,
    2,
  )}\n`,
);

// 途中で切れた file。a.wacz は先頭のエントリで、無圧縮・data descriptor 無し（30 バイトの頭と名と中身）
const aEnd = 30 + "a.wacz".length + readFileSync(join(DIR, "bucket", "signed", "a.wacz")).length;
const bLength = readFileSync(join(DIR, "bucket", "signed", "b.wacz")).length;
for (const [name, at] of [
  ["wrapped-cut-boundary", aEnd],
  ["wrapped-cut-middle", aEnd + 30 + "b.wacz".length + Math.floor(bLength / 2)],
  ["wrapped-cut-end", signed.length - 5],
] as const) {
  writeFileSync(join(DIR, `${name}.multi.wacz`), signed.subarray(0, at));
}
