// capture-player: 2026-12-24 に足した（CAPTURE-585）。BrowserHive の WACZ から、撮った時にページの JS が見た言語を読み、
// 再生する文書の `navigator.language`・`navigator.languages` をその値にする。
//
// - ページの script が見る人のブラウザの言語で行き先を選ぶと（`ja` なら `/ja/` へ移る、など）、
//   記録に無いページへ移って開けない。撮った時の言語を返せば、撮った時と同じページへ移る
// - 読む所は、主の文書（datapackage.json の `mainPageURL`）の応答の記録の直後に在る、対の要求の記録の `Accept-Language`。
//   BrowserHive は交信の組を response → request の順で続けて書き、組は WARC の本を跨がない。CDXJ の行は応答だけなので、
//   応答の `offset + length` から範囲で読み、`WARC-Concurrent-To` が応答の `WARC-Record-ID` と合う時だけ使う
// - `browserhive:capture.settings.acceptLanguage` の在る記録は使わない: 頼まれた見出しだけが替わり、ページの JS は
//   ブラウザ自身の言語を見ていたので、見出しからは読めない
// - 読めない記録（BrowserHive の WACZ でない・要求の記録が直後に無い・見出しが無い・形が違う）は何も替えない（上流のまま）。
//   合本で、同じ collection の別の WACZ が同じ主の URL をその少し前（10 分の内）に撮っていると、その行が先に当たり、
//   読めない側になる（lookupUrl は WACZ を問わずに行を選ぶ）
// - `Intl` の既定と時間帯は替えない
import { WARCParser, type WARCRecord } from "warcio";

import { getDatapackage, type WaczFileSource } from "./capturePlayerEnv";

/** 応答の記録の頭として読む長さ（WARC と HTTP の見出しが入れば足りる） */
export const RESPONSE_HEAD_BYTES = 64 * 1024;

/** 要求の記録として読む長さ（文書の GET の要求の記録は 1 KiB ほど） */
export const REQUEST_RECORD_BYTES = 64 * 1024;

/**
 * 主の文書の行を引く時刻を、ページの時刻からどれだけ前にするか。`lookupUrl(url, ts)` は ts 以後の最初の行を返す。
 * ページの時刻（取り込みを始めた時）と行の時刻（ブラウザが要求を送った時の WARC-Date）は別の時計の値なので、
 * 行が少し前に見えても引けるようにする。1 つの WACZ の中の主の URL の行は、どれもその取り込みの物（DPR が 2 つなら
 * 行も 2 つ。どちらの要求も同じ見出しを持つ）
 */
export const MAIN_LOOKUP_SLACK_MS = 10 * 60 * 1000;

/** 返す言語の数の上限 */
const MAX_LANGUAGES = 32;

/** 言語のタグとして受ける形（BCP 47 の大まかな形。`*` は受けない） */
const LANGUAGE_TAG = /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/;

/**
 * `Accept-Language` の字を、`navigator.languages` の並びにする（q の大きい順・同じ q は書いた順・q=0 は除く）。
 * Chromium は `navigator.languages` から `ja,en;q=0.9` の形の見出しを作るので、その逆。形が違えば null
 */
export function parseAcceptLanguage(header: unknown): string[] | null {
  if (typeof header !== "string" || header.length > 2000) {
    return null;
  }
  const items: { tag: string; q: number; i: number }[] = [];
  const parts = header.split(",");
  for (let i = 0; i < parts.length; i++) {
    const [rawTag, ...params] = parts[i]!.split(";").map((s) => s.trim());
    if (!rawTag) {
      continue;
    }
    if (!LANGUAGE_TAG.test(rawTag)) {
      return null;
    }
    let q = 1;
    for (const param of params) {
      const m = /^q=([01](\.\d{0,3})?)$/i.exec(param);
      if (!m) {
        return null;
      }
      q = Number(m[1]);
    }
    if (q > 0) {
      items.push({ tag: rawTag, q, i });
    }
  }
  if (items.length === 0 || items.length > MAX_LANGUAGES) {
    return null;
  }
  items.sort((a, b) => b.q - a.q || a.i - b.i);
  return items.map((item) => item.tag);
}

/** 撮った時の言語の読みに使う所（MultiWACZ） */
export type LanguageSource = WaczFileSource & {
  lookupUrl: (
    url: string,
    datetime: number,
    opts: { waczname: string },
  ) => Promise<{ source?: { path: string; start: number; length: number; wacz?: string } } | null>;
};

export function isLanguageSource(store: unknown): store is LanguageSource {
  return (
    !!store &&
    typeof (store as LanguageSource).loadFileFromNamedWACZ === "function" &&
    typeof (store as LanguageSource).lookupUrl === "function"
  );
}

async function readRecordHead(
  store: LanguageSource,
  waczname: string,
  path: string,
  offset: number,
  length: number,
): Promise<WARCRecord | null> {
  const { reader } = await store.loadFileFromNamedWACZ(waczname, "archive/" + path, {
    offset,
    length,
    unzip: true,
  });
  // 見出しだけを解く。本文は読まない（範囲の終わりが次の記録の途中で切れていても、見出しまでは解ける）
  return await new WARCParser(reader as unknown as ConstructorParameters<typeof WARCParser>[0]).parse();
}

const header = (record: WARCRecord, name: string): string | null => record.warcHeader(name) ?? null;

/**
 * その WACZ の撮った時の言語（`navigator.languages` の並び）。読めなければ null。
 * datapackage.json から `mainPageURL`・`mainPageDate` を読み、索引の行の応答の直後の要求の記録の見出しを使う
 */
export async function readCaptureLanguages(
  store: LanguageSource,
  waczname: string,
): Promise<string[] | null> {
  const pkg = await getDatapackage(store, waczname);
  const capture = pkg?.["browserhive:capture"] as Record<string, unknown> | undefined;
  const settings = capture?.["settings"] as Record<string, unknown> | undefined;
  if (!capture || !settings || typeof settings !== "object" || "acceptLanguage" in settings) {
    return null;
  }
  const mainUrl = pkg?.["mainPageURL"];
  const mainDate = Date.parse(String(pkg?.["mainPageDate"] ?? ""));
  if (typeof mainUrl !== "string" || !Number.isFinite(mainDate)) {
    return null;
  }
  // 索引の時刻は秒まで。ページの時刻の少し前（秒に切り捨て）からの最初の行を引く。別の WACZ の行なら読まない
  const from = Math.floor((mainDate - MAIN_LOOKUP_SLACK_MS) / 1000) * 1000;
  const entry = await store.lookupUrl(mainUrl, from, { waczname });
  const source = entry?.source;
  if (!source || source.wacz !== waczname) {
    return null;
  }
  const response = await readRecordHead(
    store,
    waczname,
    source.path,
    source.start,
    Math.min(source.length, RESPONSE_HEAD_BYTES),
  );
  const responseId = response && header(response, "WARC-Record-ID");
  if (!response || response.warcType !== "response" || !responseId) {
    return null;
  }
  // 応答が WARC の file の最後の記録なら、直後に要求の記録は無い（長さ 0 の範囲を読みに行かない）
  const fileSize = store.waczfiles[waczname]?.entries?.["archive/" + source.path]?.uncompressedSize;
  if (typeof fileSize === "number" && source.start + source.length >= fileSize) {
    return null;
  }
  const request = await readRecordHead(
    store,
    waczname,
    source.path,
    source.start + source.length,
    REQUEST_RECORD_BYTES,
  );
  if (
    !request ||
    request.warcType !== "request" ||
    header(request, "WARC-Concurrent-To") !== responseId
  ) {
    return null;
  }
  return parseAcceptLanguage(request.httpHeaders?.headers.get("accept-language"));
}

const languagesByStore = new WeakMap<object, Map<string, Promise<string[] | null>>>();

/** 同じ WACZ は一度だけ読む。読めなければ null（誤りも null にして、再生は上流のまま続ける） */
export function getCaptureLanguages(
  store: LanguageSource,
  waczname: string,
): Promise<string[] | null> {
  let byName = languagesByStore.get(store);
  if (!byName) {
    byName = new Map();
    languagesByStore.set(store, byName);
  }
  let p = byName.get(waczname);
  if (!p) {
    p = readCaptureLanguages(store, waczname).catch((e: unknown) => {
      console.warn("capture-player: capture language not read", e);
      return null;
    });
    byName.set(waczname, p);
  }
  return p;
}

/** 文書から画面へ送る知らせ（`wb_type: "bh-language"`） */
export type CaptureLanguageMessage = {
  wb_type: "bh-language";
  url: string;
  languages: string[];
};

/**
 * head の挿し込みに足す断片。wombat の初期化の後・ページの JS の前に置く。`Navigator.prototype` の `language`・
 * `languages` を撮った時の値にし（`languages` は同じ凍った配列を返す。Chromium と同じ）、最上位の文書の物を
 * 画面（wombat の __WB_top_frame）へ知らせる（返せた時だけ。帯が言うことと揃える）。frame の中の文書も同じ値を返す
 */
export function buildLanguageInsert(languages: string[], url: string): string {
  // 値は言語のタグ（英数字と -）だけなので、script の中に置いても閉じない。url は JSON の字にし、< を逃がす
  const message: CaptureLanguageMessage = { wb_type: "bh-language", url, languages };
  const json = JSON.stringify(message).replace(/</g, "\\u003c");
  return `<script>(function () { var m = ${json}; var l = Object.freeze(m.languages.slice()); try { Object.defineProperty(Navigator.prototype, "language", { configurable: true, enumerable: true, get: function () { return l[0]; } }); Object.defineProperty(Navigator.prototype, "languages", { configurable: true, enumerable: true, get: function () { return l; } }); var top = window.__WB_top_frame; if (top) { top.postMessage(m, (window.wbinfo && window.wbinfo.top_host) || "*"); } } catch (e) {} })();</script>
`;
}
