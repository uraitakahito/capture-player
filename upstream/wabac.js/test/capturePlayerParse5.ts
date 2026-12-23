// capture-player: 2026-12-23 に足した（t-4gcj）。parse5 の勧告 GHSA-wp8c-jm64-5g84（7.0.0 以上 8.1.1 未満）の見張り。
//
// 勧告の引き金は「low surrogate が 2 つ続く字」で、parse5 が範囲の外の code point 0x110000 を作って
// RangeError を投げる。試験は 2 つの事を別々に固定する。
// 1. 束ねる parse5 が、その字で投げない（parse5-html-rewriting-stream と parse5-sax-parser を 8 系に上げた訳）。
// 2. wabac が parse5 に字を渡す道（src/rewrite/html.ts）は、記録の bytes を TextDecoder（UTF-8）か
//    1 byte ずつの latin1 で字に戻すので、単独の surrogate を作らない。上流がこの戻し方を変えたら、ここが赤になる。
import test from "ava";
import { RewritingStream } from "parse5-html-rewriting-stream";
import { SAXParser } from "parse5-sax-parser";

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

test("UTF-8 の文書: 単独の surrogate の bytes は U+FFFD になり、parse5 に surrogate は渡らない", async (t) => {
  const bytes = [...ascii("<p>a"), ...CESU_LOW, ...CESU_LOW, ...ascii("b</p>")];
  const out = new TextDecoder().decode(await rewriteBytes(bytes, "text/html; charset=UTF-8"));
  t.regex(out, /^<p>a\uFFFD+b<\/p>$/);
});

test("UTF-8 でない文書: bytes は 1 つずつ字になり、surrogate は生まれない", async (t) => {
  const bytes = [...ascii("<p>a"), ...CESU_LOW, ...CESU_LOW, ...ascii("b</p>")];
  const out = await rewriteBytes(bytes, "text/html; charset=latin1");
  t.deepEqual([...out], bytes);
});

test("UTF-16 の文書（BOM 付き）: low surrogate 2 つの bytes は U+FFFD になり、UTF-8 で返る", async (t) => {
  // BOM・"<p>"・U+DC00 U+DC00・"</p>"（UTF-16LE）
  const bytes = [
    0xff, 0xfe, 0x3c, 0, 0x70, 0, 0x3e, 0, 0x00, 0xdc, 0x00, 0xdc, 0x3c, 0, 0x2f, 0, 0x70, 0, 0x3e,
    0,
  ];
  const out = new TextDecoder().decode(await rewriteBytes(bytes, "text/html; charset=utf-16"));
  t.regex(out, /^<p>\uFFFD+<\/p>$/);
});
