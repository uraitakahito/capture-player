// 記録の一覧から、試験のための WACZ を手で組む（make-download.ts・make-sync-xhr.ts が使う）。
// 時刻と record の id を決めて組むので、同じ環境の Node なら、何度流しても同じバイト列になる（gzip の出力は、
// Node が使う zlib で替わりうる。同じバージョンの Node でも、macOS と Linux の container で違った）。
import { createHash } from "node:crypto";
import { crc32, gzipSync } from "node:zlib";
import { writeZip, type Entry } from "./wacz-zip.ts";

const TS = "20261223000000";
const DATE = "2026-12-23T00:00:00Z";

export interface Rec {
  path: string;
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** 足さなければ、組む WACZ は前と同じバイト列（今の見本を作り直さない） */
export interface PackOptions {
  /** 在れば、応答の記録の直後に対の要求の記録を書く（BrowserHive の並び）。値は要求の HTTP の見出し */
  requestHeaders?: Record<string, string>;
  /** 在れば、datapackage.json の `browserhive:capture` にする */
  capture?: Record<string, unknown>;
}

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

/** `host` は `http://fixture.test` の形。ページは `/` の 1 つ。`records` は urlkey の順に揃えて渡す */
export const packWacz = (
  host: string,
  id: string,
  title: string,
  records: Rec[],
  opts: PackOptions = {},
): Buffer => {
  const surtHost = new URL(host).hostname.split(".").reverse().join(",");
  const warcParts: Buffer[] = [];
  const cdx: string[] = [];
  let offset = 0;
  records.forEach((r, i) => {
    const url = host + r.path;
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
    const recordId = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
    const warcHead = [
      "WARC/1.1",
      "WARC-Type: response",
      `WARC-Record-ID: <urn:uuid:${recordId}>`,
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
    // 対の要求の記録（索引には載せない）。応答の記録の id を WARC-Concurrent-To で名指す
    const requestRec =
      opts.requestHeaders === undefined
        ? null
        : (() => {
            const reqBlock = Buffer.from(
              [
                `GET ${r.path} HTTP/1.1`,
                `host: ${new URL(host).host}`,
                ...Object.entries(opts.requestHeaders).map(([k, v]) => `${k}: ${v}`),
                "",
                "",
              ].join("\r\n"),
              "utf8",
            );
            const reqHead = [
              "WARC/1.1",
              "WARC-Type: request",
              `WARC-Record-ID: <urn:uuid:00000000-0000-4000-9000-${String(i + 1).padStart(12, "0")}>`,
              `WARC-Date: ${DATE}`,
              `WARC-Target-URI: ${url}`,
              `WARC-Concurrent-To: <urn:uuid:${recordId}>`,
              "Content-Type: application/http; msgtype=request",
              `Content-Length: ${String(reqBlock.length)}`,
              "",
              "",
            ].join("\r\n");
            return gzipSync(
              Buffer.concat([Buffer.from(reqHead, "utf8"), reqBlock, Buffer.from("\r\n\r\n")]),
              { level: 9 },
            );
          })();
    const surt = `${surtHost})${r.path}`;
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
    if (requestRec) {
      warcParts.push(requestRec);
      offset += requestRec.length;
    }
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
            id,
            url: host + "/",
            ts: DATE,
            title,
          }),
          "",
        ].join("\n"),
      ),
    ],
  ];
  const pkg = {
    profile: "data-package",
    wacz_version: "1.1.1",
    title,
    created: DATE,
    mainPageURL: host + "/",
    mainPageDate: DATE,
    ...(opts.capture === undefined ? {} : { "browserhive:capture": opts.capture }),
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
  return writeZip(entries);
};
