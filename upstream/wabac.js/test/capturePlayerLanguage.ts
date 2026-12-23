// capture-player: 2026-12-24 に足した（CAPTURE-585）。撮った時の言語の読み方（Accept-Language の字・応答の直後の要求の
// 記録）と、ページへ返す断片。
import test from "ava";
import { gzipSync } from "node:zlib";
import { AsyncIterReader } from "warcio";

import {
  buildLanguageInsert,
  parseAcceptLanguage,
  readCaptureLanguages,
  type LanguageSource,
} from "../src/capturePlayerLanguage";

test("Accept-Language を q の大きい順の言語の並びにする", (t) => {
  t.deepEqual(parseAcceptLanguage("en-US,en;q=0.9"), ["en-US", "en"]);
  t.deepEqual(parseAcceptLanguage("ja"), ["ja"]);
  t.deepEqual(parseAcceptLanguage("ko-KR, ko;q=0.9, en-US;q=0.8, en;q=0.7"), ["ko-KR", "ko", "en-US", "en"]);
  // 同じ q は書いた順・q の小さい物が先に書いてあっても並べ直す・q=0 は除く
  t.deepEqual(parseAcceptLanguage("de;q=0.5,fr,en;q=0.5,it;q=0"), ["fr", "de", "en"]);
  t.deepEqual(parseAcceptLanguage("en-US,en;Q=0.9"), ["en-US", "en"]);
});

test("形の違う Accept-Language は読まない（null）", (t) => {
  t.is(parseAcceptLanguage(undefined), null);
  t.is(parseAcceptLanguage(null), null);
  t.is(parseAcceptLanguage(""), null);
  t.is(parseAcceptLanguage("*"), null);
  t.is(parseAcceptLanguage("en-US,<script>"), null);
  t.is(parseAcceptLanguage("en;q=2"), null);
  t.is(parseAcceptLanguage("en;level=1"), null);
  t.is(parseAcceptLanguage("en;q=0"), null);
  t.is(parseAcceptLanguage("x".repeat(2001)), null);
});

test("ページへ返す断片は、言語の getter を替え、画面へ bh-language を知らせる", (t) => {
  const insert = buildLanguageInsert(["en-US", "en"], "https://a.test/</script>?q=1");
  t.true(insert.startsWith("<script>"));
  t.is(insert.match(/<\/script>/g)?.length, 1);
  t.true(insert.includes('Object.defineProperty(Navigator.prototype, "language"'));
  t.true(insert.includes('Object.defineProperty(Navigator.prototype, "languages"'));
  t.true(insert.includes('"wb_type":"bh-language"'));
  t.true(insert.includes('"languages":["en-US","en"]'));
  t.true(insert.includes("\\u003c/script>"));
});

test("断片を走らせると navigator.language(s) が撮った時の値になり、最上位へ知らせる", (t) => {
  class FakeNavigator {}
  Object.defineProperty(FakeNavigator.prototype, "language", { configurable: true, get: () => "ja" });
  Object.defineProperty(FakeNavigator.prototype, "languages", { configurable: true, get: () => ["ja"] });
  const navigator = new FakeNavigator() as { language: string; languages: readonly string[] };
  const sent: unknown[] = [];
  const window = { __WB_top_frame: { postMessage: (m: unknown) => sent.push(m) }, wbinfo: {} };
  const js = buildLanguageInsert(["en-US", "en"], "https://a.test/")
    .replace(/^<script>/, "")
    .replace(/<\/script>\n$/, "");
  new Function("Navigator", "window", js)(FakeNavigator, window);
  t.is(navigator.language, "en-US");
  t.deepEqual([...navigator.languages], ["en-US", "en"]);
  t.true(Object.isFrozen(navigator.languages));
  t.is(navigator.languages, navigator.languages);
  t.deepEqual(sent, [{ wb_type: "bh-language", url: "https://a.test/", languages: ["en-US", "en"] }]);
});

// ---- 応答の直後の要求の記録を読む（偽の MultiWACZ）

const MAIN = "https://a.test/";
const DATE = "2026-12-22T19:00:38.756Z";

const warcRecord = (headers: Record<string, string>, block: string): Buffer => {
  const body = Buffer.from(block, "utf8");
  const head = [
    "WARC/1.1",
    ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
    `Content-Length: ${String(body.length)}`,
    "",
    "",
  ].join("\r\n");
  return gzipSync(Buffer.concat([Buffer.from(head, "utf8"), body, Buffer.from("\r\n\r\n")]));
};

const responseRecord = (id: string) =>
  warcRecord(
    {
      "WARC-Type": "response",
      "WARC-Record-ID": id,
      "WARC-Date": "2026-12-22T19:00:38.878Z",
      "WARC-Target-URI": MAIN,
      "Content-Type": "application/http;msgtype=response",
    },
    "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\n\r\n<!doctype html><p>page</p>",
  );

const requestRecord = (concurrentTo: string, acceptLanguage: string | null) =>
  warcRecord(
    {
      "WARC-Type": "request",
      "WARC-Record-ID": "<urn:uuid:00000000-0000-4000-8000-000000000002>",
      "WARC-Date": "2026-12-22T19:00:38.878Z",
      "WARC-Target-URI": MAIN,
      "Content-Type": "application/http;msgtype=request",
      "WARC-Concurrent-To": concurrentTo,
    },
    `GET / HTTP/1.1\r\nhost: a.test\r\n${acceptLanguage === null ? "" : `accept-language: ${acceptLanguage}\r\n`}\r\n`,
  );

const RESPONSE_ID = "<urn:uuid:00000000-0000-4000-8000-000000000001>";

type Fake = { store: LanguageSource; lookups: unknown[][]; reads: number[] };

type Line = { ts: number; start: number; length: number; wacz?: string };

/** 索引の行。既定は、最初の記録（応答）の行が 1 つ・時刻はページの時刻の秒 */
const firstLine = (records: Buffer[], ts = Date.parse("2026-12-22T19:00:38Z"), wacz = "a.wacz"): Line[] => [
  { ts, start: 0, length: records[0]!.length, wacz },
];

const fakeStore = (
  records: Buffer[],
  settings: Record<string, unknown> | null = { viewport: { width: 1280, height: 800 } },
  lines: Line[] = firstLine(records),
): Fake => {
  const warc = Buffer.concat(records);
  const pkg = Buffer.from(
    JSON.stringify({
      mainPageURL: MAIN,
      mainPageDate: DATE,
      "browserhive:capture": { settings },
    }),
  );
  const lookups: unknown[][] = [];
  const reads: number[] = [];
  const store = {
    waczfiles: { "a.wacz": { entries: { "archive/data-000.warc.gz": { uncompressedSize: warc.length } } } },
    loadFileFromNamedWACZ: async (
      _name: string,
      filename: string,
      opts: { offset?: number; length?: number },
    ) => {
      if (filename === "datapackage.json") {
        return { reader: { readFully: async () => new Uint8Array(pkg) } };
      }
      const start = opts.offset ?? 0;
      reads.push(start);
      const end = Math.min(warc.length, start + (opts.length ?? warc.length));
      return {
        reader: new AsyncIterReader([new Uint8Array(warc.subarray(start, end))]) as unknown as {
          readFully: () => Promise<Uint8Array>;
        },
      };
    },
    // wabac の ArchiveDB.lookupUrl と同じ選び方: その URL の、ts 以後の最初の行
    lookupUrl: async (url: string, ts: number, opts: { waczname: string }) => {
      lookups.push([url, ts, opts.waczname]);
      const line = url === MAIN ? [...lines].sort((x, y) => x.ts - y.ts).find((l) => l.ts >= ts) : undefined;
      return line
        ? { source: { path: "data-000.warc.gz", start: line.start, length: line.length, wacz: line.wacz } }
        : null;
    },
  } as LanguageSource;
  return { store, lookups, reads };
};

test("主の文書の応答の直後の要求の記録から読む（ページの時刻の 10 分前から、その WACZ の行を引く）", async (t) => {
  const { store, lookups } = fakeStore([
    responseRecord(RESPONSE_ID),
    requestRecord(RESPONSE_ID, "en-US,en;q=0.9"),
  ]);
  t.deepEqual(await readCaptureLanguages(store, "a.wacz"), ["en-US", "en"]);
  t.deepEqual(lookups, [[MAIN, Date.parse("2026-12-22T18:50:38Z"), "a.wacz"]]);
});

test("行の時刻がページの時刻と秒で揃わなくても読む（後に数秒・時計のずれで前に数秒）", async (t) => {
  const records = [responseRecord(RESPONSE_ID), requestRecord(RESPONSE_ID, "en-US,en;q=0.9")];
  for (const ts of ["2026-12-22T19:00:41Z", "2026-12-22T19:00:33Z"]) {
    t.deepEqual(
      await readCaptureLanguages(fakeStore(records, undefined, firstLine(records, Date.parse(ts))).store, "a.wacz"),
      ["en-US", "en"],
      ts,
    );
  }
});

test("主の URL の行が 2 つ（DPR が 2 つ）の時は、先の行の対の要求から読む", async (t) => {
  const second = "<urn:uuid:00000000-0000-4000-8000-000000000003>";
  const records = [
    responseRecord(RESPONSE_ID),
    requestRecord(RESPONSE_ID, "en-US,en;q=0.9"),
    responseRecord(second),
    requestRecord(second, "en-US,en;q=0.9"),
  ];
  const start2 = records[0]!.length + records[1]!.length;
  const lines: Line[] = [
    { ts: Date.parse("2026-12-22T19:00:44Z"), start: start2, length: records[2]!.length, wacz: "a.wacz" },
    { ts: Date.parse("2026-12-22T19:00:38Z"), start: 0, length: records[0]!.length, wacz: "a.wacz" },
  ];
  t.deepEqual(await readCaptureLanguages(fakeStore(records, undefined, lines).store, "a.wacz"), ["en-US", "en"]);
});

test("要求の記録が対でない・直後に無い・見出しが無い時は読まない", async (t) => {
  const other = "<urn:uuid:00000000-0000-4000-8000-0000000000ff>";
  t.is(
    await readCaptureLanguages(
      fakeStore([responseRecord(RESPONSE_ID), requestRecord(other, "en-US")]).store,
      "a.wacz",
    ),
    null,
  );
  t.is(await readCaptureLanguages(fakeStore([responseRecord(RESPONSE_ID)]).store, "a.wacz"), null);
  t.is(
    await readCaptureLanguages(
      fakeStore([responseRecord(RESPONSE_ID), responseRecord(other)]).store,
      "a.wacz",
    ),
    null,
  );
  t.is(
    await readCaptureLanguages(
      fakeStore([responseRecord(RESPONSE_ID), requestRecord(RESPONSE_ID, null)]).store,
      "a.wacz",
    ),
    null,
  );
});

test("acceptLanguage を頼んだ記録・BrowserHive でない記録・別の WACZ の行は読まない", async (t) => {
  const records = [responseRecord(RESPONSE_ID), requestRecord(RESPONSE_ID, "ja")];
  t.is(
    await readCaptureLanguages(fakeStore(records, { acceptLanguage: "ja" }).store, "a.wacz"),
    null,
  );
  t.is(await readCaptureLanguages(fakeStore(records, null).store, "a.wacz"), null);
  t.is(
    await readCaptureLanguages(
      fakeStore(records, {}, firstLine(records, undefined, "b.wacz")).store,
      "a.wacz",
    ),
    null,
  );
});

test("応答が WARC の file の最後の記録なら、直後を読みに行かない", async (t) => {
  const { store, reads } = fakeStore([responseRecord(RESPONSE_ID)]);
  t.is(await readCaptureLanguages(store, "a.wacz"), null);
  t.deepEqual(reads, [0]);
});

test("差し込みの defineProperty が投げたら、画面へ知らせない（帯が返せていない言語を言わない）", (t) => {
  const sent: unknown[] = [];
  const window = { __WB_top_frame: { postMessage: (m: unknown) => sent.push(m) }, wbinfo: {} };
  class Locked {}
  Object.defineProperty(Locked.prototype, "language", { configurable: false, get: () => "ja" });
  const js = buildLanguageInsert(["en-US"], "https://a.test/")
    .replace(/^<script>/, "")
    .replace(/<\/script>\n$/, "");
  new Function("Navigator", "window", js)(Locked, window);
  t.deepEqual(sent, []);
});
