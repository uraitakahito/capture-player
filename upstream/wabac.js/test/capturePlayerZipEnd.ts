// capture-player: 2026-12-25 に足した（CAPTURE-33）。zip の終わりの記録が無いか、中央ディレクトリの終わりと合わない
// file を断る（途中で切れた file を、空の file として開かない）。正しい file（余りの在る物・空の物・ZIP64）は断らない。
import test from "ava";
import { crc32 } from "node:zlib";

import { BaseLoader } from "../src/blockloaders";
import { IncompleteZipError, ZipRangeReader } from "../src/wacz/ziprangereader";

/** メモリの上のバイト列を Range で読む loader */
class BytesLoader extends BaseLoader {
  bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    super(true);
    this.bytes = bytes;
  }
  doInitialFetch(): never {
    throw new Error("unused");
  }
  async getLength() {
    return this.bytes.length;
  }
  async getRange(offset: number, length: number) {
    return this.bytes.slice(offset, offset + length);
  }
  get isValid() {
    return true;
  }
}

type Member = { name: string; data: Buffer };

/**
 * 無圧縮の zip を組む。zip64 が true なら、終わりの記録を 0xFFFF・0xFFFFFFFF にし、ZIP64 の記録と位置の記録を置く。
 * "records" なら、ZIP64 の記録と位置の記録を置くが、終わりの記録はふつうの値のまま（いつも ZIP64 の記録を書く道具の形）
 */
function storedZip(
  members: Member[],
  { zip64 = false as boolean | "records", trailer = 0 } = {},
): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of members) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    parts.push(local, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc32(data), 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const tail: Buffer[] = [];
  if (zip64) {
    const rec = Buffer.alloc(56);
    rec.writeUInt32LE(0x06064b50, 0);
    rec.writeBigUInt64LE(44n, 4);
    rec.writeUInt16LE(45, 12);
    rec.writeUInt16LE(45, 14);
    rec.writeBigUInt64LE(BigInt(members.length), 24);
    rec.writeBigUInt64LE(BigInt(members.length), 32);
    rec.writeBigUInt64LE(BigInt(cd.length), 40);
    rec.writeBigUInt64LE(BigInt(offset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeBigUInt64LE(BigInt(offset + cd.length), 8);
    loc.writeUInt32LE(1, 16);
    tail.push(rec, loc);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const max = zip64 === true;
  end.writeUInt16LE(max ? 0xffff : members.length, 8);
  end.writeUInt16LE(max ? 0xffff : members.length, 10);
  end.writeUInt32LE(max ? 0xffffffff : cd.length, 12);
  end.writeUInt32LE(max ? 0xffffffff : offset, 16);
  return Buffer.concat([...parts, cd, ...tail, end, Buffer.alloc(trailer, 0x2e)]);
}

const load = (bytes: Buffer) => new ZipRangeReader(new BytesLoader(new Uint8Array(bytes))).load();

/** 中の WACZ の代わり（それ自体が正しい zip） */
const inner = (tag: string) =>
  storedZip([
    { name: "datapackage.json", data: Buffer.from(`{"title":"${tag}"}`) },
    { name: "pages/pages.jsonl", data: Buffer.from(`{"id":"${tag}"}\n`) },
  ]);
const a = inner("a");
const b = inner("b");
const wrapped = storedZip([
  { name: "a.wacz", data: a },
  { name: "b.wacz", data: b },
  { name: "datapackage.json", data: Buffer.from('{"profile":"multi-wacz-package"}') },
]);

test("正しい zip・後ろに余りの在る zip・空の zip・ZIP64 の zip は断らない", async (t) => {
  t.deepEqual(Object.keys(await load(wrapped)).sort(), ["a.wacz", "b.wacz", "datapackage.json"]);
  const members = [{ name: "x.txt", data: Buffer.from("x") }];
  t.deepEqual(Object.keys(await load(storedZip(members, { trailer: 100 }))), ["x.txt"]);
  t.deepEqual(await load(storedZip([])), {});
  t.deepEqual(Object.keys(await load(storedZip(members, { zip64: true }))), ["x.txt"]);
  t.deepEqual(Object.keys(await load(storedZip(members, { zip64: true, trailer: 10 }))), ["x.txt"]);
  // ZIP64 の記録を持つが、終わりの記録の値を最大値にしない zip
  t.deepEqual(Object.keys(await load(storedZip(members, { zip64: "records" }))), ["x.txt"]);
});

test("途中で切れた包んだ file は、どこで切れても IncompleteZipError で断る（空の file として開かない）", async (t) => {
  const aEnd = 30 + "a.wacz".length + a.length;
  const bEnd = aEnd + 30 + "b.wacz".length + b.length;
  const membersEnd = wrapped.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), wrapped.length);
  const cuts: Record<string, number> = {
    "a.wacz の途中": Math.floor(aEnd / 2),
    "a.wacz と b.wacz の境": aEnd,
    "b.wacz の終わりの記録の直後": bEnd,
    "外の中央ディレクトリの中": membersEnd + 10,
    "外の終わりの記録の中": wrapped.length - 5,
  };
  for (const [where, at] of Object.entries(cuts)) {
    await t.throwsAsync(load(wrapped.subarray(0, at)), { instanceOf: IncompleteZipError }, where);
  }
});

test("中の WACZ が ZIP64 の包んだ file も、中の WACZ の後ろで切れたら断る（中の ZIP64 の記録を読んで空で開かない）", async (t) => {
  const inner64 = storedZip([{ name: "datapackage.json", data: Buffer.from("{}") }], { zip64: true });
  const outer = storedZip([
    { name: "a.wacz", data: inner64 },
    { name: "datapackage.json", data: Buffer.from('{"profile":"multi-wacz-package"}') },
  ]);
  t.deepEqual(Object.keys(await load(outer)).sort(), ["a.wacz", "datapackage.json"]);
  const innerEnd = 30 + "a.wacz".length + inner64.length;
  await t.throwsAsync(load(outer.subarray(0, innerEnd)), { instanceOf: IncompleteZipError });
  // 中の ZIP64 の位置の記録の途中から切った物（ZIP64 の記録を探す前に止まる道）
  await t.throwsAsync(load(outer.subarray(0, innerEnd - 30)), { instanceOf: IncompleteZipError });
});

test("中の WACZ が ZIP64 の記録だけを持つ形の包んだ file も、中の WACZ の後ろで切れたら断る", async (t) => {
  const innerRecords = storedZip([{ name: "datapackage.json", data: Buffer.from("{}") }], {
    zip64: "records",
  });
  const outer = storedZip([
    { name: "a.wacz", data: innerRecords },
    { name: "datapackage.json", data: Buffer.from('{"profile":"multi-wacz-package"}') },
  ]);
  t.deepEqual(Object.keys(await load(outer)).sort(), ["a.wacz", "datapackage.json"]);
  const innerEnd = 30 + "a.wacz".length + innerRecords.length;
  await t.throwsAsync(load(outer.subarray(0, innerEnd)), { instanceOf: IncompleteZipError });
});

test("終わりの記録の無い file・0 バイトの file も断る", async (t) => {
  await t.throwsAsync(load(Buffer.alloc(0)), { instanceOf: IncompleteZipError });
  await t.throwsAsync(load(Buffer.alloc(100, 0x41)), { instanceOf: IncompleteZipError });
  await t.throwsAsync(load(a.subarray(0, a.length - 22)), { instanceOf: IncompleteZipError });
});
