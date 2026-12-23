// capture-player: 2026-12-23 に足した（t-4gcj）。parse5 の勧告 GHSA-wp8c-jm64-5g84（7.0.0 以上 8.1.1 未満）の見張り。
//
// 勧告の引き金は「low surrogate が 2 つ続く字」で、parse5 が範囲の外の code point 0x110000 を作って
// RangeError を投げる。試験は 2 つの事を別々に固定する。
// 1. 束ねる parse5 が、その字で投げない（parse5-html-rewriting-stream と parse5-sax-parser を 8 系に上げた訳）。
// 2. wabac が parse5 に字を渡す 2 つの道（src/rewrite/html.ts の書き換えと、src/extract.ts の字を拾う所）は、
//    単独の surrogate を渡さない。記録の bytes を TextDecoder か 1 byte ずつの latin1 で字に戻すため。
//    出力でなく、parse5 に渡った字そのものを見る（出力は TextEncoder を通るので、渡っていても U+FFFD に
//    なって見分けられない）。上流が字への戻し方を変えたら、ここが赤になる。
import test, { type ExecutionContext } from "ava";
import { RewritingStream } from "parse5-html-rewriting-stream";
import { SAXParser } from "parse5-sax-parser";

import { extractText } from "../src/extract";
import { Rewriter } from "../src/rewrite/index";
import { ArchiveResponse } from "../src/response";
import { ArchiveRequest } from "../src/request";

const LOW_LOW = "\uDC00\uDC00";

test("書き換えの流れ（RewritingStream）は、low surrogate が 2 つ続く字で投げない", (t) => {
  const rewriter = new RewritingStream();
  let out = "";
  rewriter.on("data", (chunk: Buffer | string) => {
    out += chunk.toString();
  });
  t.notThrows(() => {
    rewriter.write(`<p>a${LOW_LOW}b</p><a href="x">k</a>`);
    rewriter.end();
  });
  t.true(out.startsWith("<p>a"));
  t.true(out.endsWith('b</p><a href="x">k</a>'));
});

test("字を拾う流れ（SAXParser）は、low surrogate が 2 つ続く字で投げない", (t) => {
  const parser = new SAXParser();
  let text = "";
  parser.on("text", (token: { text: string }) => {
    text += token.text;
  });
  t.notThrows(() => {
    parser.end(`<p>a${LOW_LOW}b</p>`);
  });
  t.true(text.startsWith("a"));
  t.true(text.endsWith("b"));
});

// parse5 に渡った字を集める。RewritingStream は SAXParser を継ぎ、どちらも渡された字を _transform で
// 受ける（decodeStrings: false なので、字のまま届く）。ava.config.js が serial なので、差し替えは重ならない。
type Transform = (chunk: unknown, encoding: unknown, callback: unknown) => void;
async function seenByParse5<T>(run: () => Promise<T>): Promise<{ result: T; seen: string[] }> {
  const proto = SAXParser.prototype as unknown as { _transform: Transform };
  const original = proto._transform;
  const seen: string[] = [];
  proto._transform = function (this: unknown, chunk, encoding, callback) {
    seen.push(typeof chunk === "string" ? chunk : `（字でない: ${typeof chunk}）`);
    original.call(this, chunk, encoding, callback);
  };
  try {
    return { result: await run(), seen };
  } finally {
    proto._transform = original;
  }
}

// 渡った字が在り、どれにも単独の surrogate が無い
function wellFormed(t: ExecutionContext, seen: string[], contains: string) {
  t.true(seen.join("").includes(contains), `parse5 に渡った字: ${JSON.stringify(seen)}`);
  for (const chunk of seen) t.true(chunk.isWellFormed(), JSON.stringify(chunk));
}

const URL_ = "https://example.com/some/path/index.html";

// 記録の bytes を、wabac の HTML の書き換えに通す（test/helpers の doRewrite は字を受けて UTF-8 に
// 直してしまうので、bytes をそのまま渡す）。返りは、書き換えた後の bytes。
async function rewriteBytes(bytes: number[], contentType: string): Promise<Uint8Array> {
  const rewriter = new Rewriter({
    baseUrl: URL_,
    prefix: "http://localhost:8080/prefix/20201226101010mp_/",
    useBaseRules: true,
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    headInsertFunc: null as any,
  });
  const response = new ArchiveResponse({
    payload: new Uint8Array(bytes),
    headers: new Headers({ "Content-Type": contentType }),
    date: new Date("2019-01-02T03:00:00Z"),
    isLive: false,
    extraOpts: {},
    url: URL_,
    status: 200,
    statusText: "OK",
  });
  const request = new ArchiveRequest(
    "20201226101010mp_/" + URL_,
    new Request(URL_, { headers: new Headers(), mode: "same-origin" }),
  );
  const rewritten = await rewriter.rewrite(response, request);
  return await rewritten.getBuffer();
}

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
// U+DC00 を UTF-8 の形で無理に書いた 3 bytes（CESU-8）。正しい UTF-8 ではない
const CESU_LOW = [0xed, 0xb0, 0x80];
const CESU_DOC = [...ascii("<p>a"), ...CESU_LOW, ...CESU_LOW, ...ascii("b</p>")];

test("見張りの確かめ: 集めた字は parse5 に渡った物で、単独の surrogate は isWellFormed で分かる", async (t) => {
  // U+1F600（UTF-8 で 4 bytes）は、surrogate の対になって渡る
  const bytes = [...ascii("<p>a"), 0xf0, 0x9f, 0x98, 0x80, ...ascii("b</p>")];
  const { seen } = await seenByParse5(() => rewriteBytes(bytes, "text/html; charset=UTF-8"));
  wellFormed(t, seen, "<p>a\u{1F600}b</p>");
  t.false(`a${LOW_LOW}b`.isWellFormed());
  t.false("a\uDC00b".isWellFormed());
});

test("書き換え・UTF-8 の文書: 単独の surrogate の bytes は U+FFFD になって parse5 に渡る", async (t) => {
  const { result, seen } = await seenByParse5(() =>
    rewriteBytes(CESU_DOC, "text/html; charset=UTF-8"),
  );
  wellFormed(t, seen, "<p>a\uFFFD");
  t.regex(new TextDecoder().decode(result), /^<p>a\uFFFD+b<\/p>$/);
});

test("書き換え・UTF-8 でない文書: bytes は 1 つずつ字になり、surrogate は生まれない", async (t) => {
  const { result, seen } = await seenByParse5(() =>
    rewriteBytes(CESU_DOC, "text/html; charset=latin1"),
  );
  wellFormed(t, seen, "<p>a\u00ED\u00B0\u0080");
  t.deepEqual([...result], CESU_DOC);
});

test("書き換え・UTF-16 の文書（BOM 付き）: low surrogate 2 つは U+FFFD になって parse5 に渡る", async (t) => {
  // BOM・"<p>"・U+DC00 U+DC00・"</p>"（UTF-16LE）
  const bytes = [
    0xff, 0xfe, 0x3c, 0, 0x70, 0, 0x3e, 0, 0x00, 0xdc, 0x00, 0xdc, 0x3c, 0, 0x2f, 0, 0x70, 0, 0x3e,
    0,
  ];
  const { result, seen } = await seenByParse5(() =>
    rewriteBytes(bytes, "text/html; charset=utf-16"),
  );
  wellFormed(t, seen, "<p>\uFFFD");
  t.regex(new TextDecoder().decode(result), /^<p>\uFFFD+<\/p>$/);
});

test("書き換え・文字参照（本文と属性）: low surrogate 2 つの文字参照で投げない", async (t) => {
  const doc = ascii('<p>a&#xDC00;&#xDC00;b</p><a href="/x&#xDC00;&#xDC00;y">k</a>');
  const { result, seen } = await seenByParse5(() => rewriteBytes(doc, "text/html; charset=UTF-8"));
  wellFormed(t, seen, "<p>a&#xDC00;&#xDC00;b</p>");
  const out = new TextDecoder().decode(result);
  t.true(out.startsWith("<p>a&#xDC00;&#xDC00;b</p><a href="));
  t.true(out.endsWith('">k</a>'));
});

test("字を拾う所（extractText）: 単独の surrogate の bytes は U+FFFD になって parse5 に渡る", async (t) => {
  const { result, seen } = await seenByParse5(() =>
    extractText(URL_, new Uint8Array(CESU_DOC), null, null),
  );
  wellFormed(t, seen, "<p>a\uFFFD");
  t.regex(String(result), /^a\uFFFD+b$/);
});
