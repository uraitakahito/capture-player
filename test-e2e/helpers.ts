import { createServer, type Server } from "node:http";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AddressInfo } from "node:net";
import puppeteer, { type Browser, type Frame, type Page } from "puppeteer-core";

import { run, type RunningViewer } from "../src/run.js";

export const ROOT = resolve(import.meta.dirname, "..");
const FIXTURES = join(ROOT, "test-e2e", "fixtures");

const CHROME_VERSION = "156.0.8078.47";

/** CHROME_PATH か、puppeteer の置き場の Chrome for Testing（バージョンを固定） */
export const chromePath = (): string => {
  const fromEnv = process.env["CHROME_PATH"];
  if (fromEnv) return fromEnv;
  const base = join(homedir(), ".cache", "puppeteer", "chrome");
  const dir = existsSync(base)
    ? readdirSync(base).find((d) => d.endsWith(CHROME_VERSION))
    : undefined;
  if (dir === undefined)
    throw new Error(`Chrome for Testing ${CHROME_VERSION} が無い。CHROME_PATH を渡す`);
  const mac = join(
    base,
    dir,
    "chrome-mac-arm64",
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  );
  return existsSync(mac) ? mac : join(base, dir, "chrome-linux64", "chrome");
};

/**
 * build したビューア（public/）を配る capture-player の server。既定では保管庫を使わない（WACZ は別の配信から
 * 読む）。`bucket` を渡すと、それを保管庫として `/wacz/` と `/q/` を通す（合本を試すとき。見本の配信の
 * `/bucket` を渡す）。
 */
export const startViewer = async (
  bucket = "http://127.0.0.1:9/unused",
): Promise<{ viewer: RunningViewer; origin: string }> => {
  if (!existsSync(join(ROOT, "public", "sw.js")))
    throw new Error("public/ が無い。先に pnpm run build:viewer");
  const viewer = await run(
    {
      env: { S3_BUCKET_URL: bucket },
      stdout: { write: () => true },
      stderr: { write: (t: string) => process.stderr.write(t) },
      // shutdown は exit(0) を呼ぶ。0 以外は起動の失敗
      exit: (code: number) => {
        if (code !== 0) throw new Error(`viewer exited ${String(code)}`);
      },
      on: () => undefined,
    },
    {
      host: "127.0.0.1",
      plainPort: 0,
      securePort: 0,
      staticDir: join(ROOT, "public"),
      resolvConfPath: "/etc/resolv.conf",
    },
  );
  if (viewer === undefined) throw new Error("viewer did not start");
  return { viewer, origin: `http://127.0.0.1:${String(viewer.addresses.plain.port)}` };
};

/**
 * zip（WACZ）の中の、名が `match` に当たる file のバイトの範囲（local header の頭から中身の終わりまでの閉じた区間）。
 * 圧縮せずに入れた WACZ（元の WACZ を包んだ 1 つの file の中身）は、中まで辿る。見本の WACZ は zip64 を使わない
 */
export const entryRanges = (
  buf: Buffer,
  match: (name: string) => boolean,
  base = 0,
): [number, number][] => {
  const out: [number, number][] = [];
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return out;
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = buf.readUInt16LE(eocd + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLength = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLength).toString();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (match(name)) out.push([base + local, base + start + size - 1]);
    else if (name.endsWith(".wacz") && method === 0)
      out.push(...entryRanges(buf.subarray(start, start + size), match, base + start));
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
};

/**
 * 見本の配信の、WACZ の中の file を読む Range の要求への手（既定はどれも普通に答える。CAPTURE-590）。当てるのは、
 * 読み始めが的の file（local header の頭から中身の終わり）の中にある要求だけ。zip の終わりの目録を読む要求は、
 * ziprangereader が末尾から 32 KiB＋23 バイトを読むので、今の見本では読み始めが的の外にあり（23 KB の WACZ は 0
 * から、包んだ file は中の WACZ の WARC から）、止まらない。見本を替えて読み始めが的の中に入ると、目録の読みも
 * 当たる。
 * - `holdIndexes()` から `releaseIndexes()` まで、索引（indexes/ の file）を読む要求を答えずに待たせる。ビューアが
 *   索引を照らす前の画面を、時間でなく門で作る
 * - `failDigests()` から `passDigests()` まで、`datapackage-digest.json` を読む要求に 500 を返す（照らしの読み損ね）
 */
export interface FixtureReads {
  holdIndexes: () => void;
  releaseIndexes: () => void;
  failDigests: () => void;
  passDigests: () => void;
}

/**
 * test-e2e/fixtures を CORS と Range つきで配る（ビューアは別の origin の WACZ を ?source= で読む）。
 * `bucket/` の下は、保管庫の代わりに鍵の path のまま配る（合本の WACZ・replay.json・pages.json）。
 * `reads` は、WACZ の中の file の読みへの手（上の FixtureReads）。
 */
export const startFixtures = async (): Promise<{
  server: Server;
  base: string;
  reads: FixtureReads;
}> => {
  let holding = false;
  let failing = false;
  const waiting: (() => void)[] = [];
  const ranges = new Map<string, [number, number][]>();
  /** `file` の中で、読み始め `start` が名の当たる file の中にあるか */
  const startsIn = (
    kind: string,
    match: (name: string) => boolean,
    file: string,
    start: number,
  ) => {
    if (!file.endsWith(".wacz")) return false;
    const key = `${kind} ${file}`;
    let r = ranges.get(key);
    if (r === undefined) {
      r = entryRanges(readFileSync(file), match);
      ranges.set(key, r);
    }
    return r.some(([s, e]) => start >= s && start <= e);
  };
  const reads: FixtureReads = {
    holdIndexes: () => {
      holding = true;
    },
    releaseIndexes: () => {
      holding = false;
      waiting.splice(0).forEach((go) => {
        go();
      });
    },
    failDigests: () => {
      failing = true;
    },
    passDigests: () => {
      failing = false;
    },
  };
  const server = createServer((req, res) => {
    const headers: Record<string, string> = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "range",
      "access-control-expose-headers": "content-length, content-range, accept-ranges",
      "accept-ranges": "bytes",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, headers).end();
      return;
    }
    const name = new URL(req.url ?? "/", "http://x").pathname.slice(1);
    const file = join(FIXTURES, name);
    const inBucket =
      /^bucket\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/.test(name) && !name.includes("..");
    if (
      (!/^[a-z-]+(\.multi)?\.wacz$/.test(name) && !inBucket) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      res.writeHead(404, headers).end();
      return;
    }
    const size = statSync(file).size;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    if (m) {
      const start = Number(m[1]);
      const end = m[2] ? Number(m[2]) : size - 1;
      const answer = () => {
        res.writeHead(206, {
          ...headers,
          "content-range": `bytes ${String(start)}-${String(end)}/${String(size)}`,
          "content-length": String(end - start + 1),
        });
        if (req.method === "HEAD") res.end();
        else createReadStream(file, { start, end }).pipe(res);
      };
      if (failing && startsIn("digest", (n) => n === "datapackage-digest.json", file, start))
        res.writeHead(500, headers).end();
      else if (holding && startsIn("index", (n) => n.startsWith("indexes/"), file, start))
        waiting.push(answer);
      else answer();
      return;
    }
    const type = name.endsWith(".json") ? { "content-type": "application/json" } : {};
    res.writeHead(200, { ...headers, ...type, "content-length": String(size) });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    server,
    base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    reads,
  };
};

/** `args` は足す Chrome の引数（見る人のブラウザの言語を `--lang`・`--accept-lang` で替える時など） */
export const launch = (args: string[] = []): Promise<Browser> =>
  puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    args: [
      "--use-mock-keychain",
      "--disable-features=LocalNetworkAccessChecks",
      "--no-sandbox",
      ...args,
    ],
  });

/** ビューアの UI の shadow DOM を全部たどった文字 */
export const deepText = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const parts: string[] = [];
    const walk = (root: Document | ShadowRoot): void => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot);
      }
      parts.push(root.textContent ?? "");
    };
    walk(document);
    return parts.join("\n").replace(/\s+/g, " ");
  });

/** 条件が真になるまで待つ（決まった秒数は待たない） */
export const waitFor = async <T>(
  probe: () => Promise<T | undefined>,
  what: string,
  timeoutMs = 45_000,
): Promise<T> => {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`待ちきれなかった: ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
};

/**
 * 枠の中で probe を走らせ、waitFor の 1 回分の答えを返す。frame が外れていれば（replay が枠を作り直すと、前に
 * 見つけた Frame は外れる）同じ URL の今の枠で走らせ、無ければ undefined。投げたときも undefined にして
 * waitFor に待ち直させる —— 外れた Frame の evaluate・frameElement は puppeteer が同期で投げる
 * （throwIfDetached。async でない包み）ので、`frame.evaluate(…).catch(…)` の catch には届かない（2026-11-17 の
 * CI で「Attempted to use detached Frame」で落ちた）。
 */
export const inFrame = async <T>(
  frame: Frame,
  probe: (live: Frame) => Promise<T | undefined>,
): Promise<T | undefined> => {
  const live = frame.detached
    ? frame
        .page()
        .frames()
        .find((f) => !f.detached && f.url() === frame.url())
    : frame;
  if (live === undefined) return undefined;
  try {
    return await probe(live);
  } catch {
    return undefined;
  }
};

/**
 * ビューアが IndexedDB（store `verification`）に残す照合の記録の、id ごとの matched（true・false・照らしていない
 * null）。1 本では署名が `signature`・file が `default<path>`、合本では `<名>:signature`・`<名><path>`。
 * 記録がまだ無ければ undefined
 */
export const verification = (page: Page): Promise<Record<string, unknown> | undefined> =>
  page.evaluate(async () => {
    const out: Record<string, unknown> = {};
    for (const d of await indexedDB.databases()) {
      if (!d.name?.startsWith("db:")) continue;
      const db = await new Promise<IDBDatabase>((ok, ng) => {
        const q = indexedDB.open(d.name!);
        q.onsuccess = () => ok(q.result);
        q.onerror = () => ng(new Error(`indexedDB.open: ${String(q.error)}`));
      });
      if (!db.objectStoreNames.contains("verification")) continue;
      const all = await new Promise<{ id: string; matched: unknown }[]>((ok) => {
        const q = db.transaction("verification").objectStore("verification").getAll();
        q.onsuccess = () => ok(q.result as { id: string; matched: unknown }[]);
      });
      for (const r of all) out[r.id] = r.matched;
    }
    return Object.keys(out).length ? out : undefined;
  });

/**
 * Archive Info の Validation の字（「4 hashes verified」「3 hashes verified, 1 invalid」など）。出るまで待つ。
 * まだ照らしていない file があれば「, 3 not checked yet」も読む（途中の数を、照らし終えた数と読まない。CAPTURE-590）
 */
export const validationText = (page: Page): Promise<string> =>
  waitFor(async () => {
    const m =
      /\d+ hashes verified(, \d+ invalid)?(, \d+ not checked yet)?(, \d+ missing)?(, not signed)?/.exec(
        await deepText(page),
      );
    return m?.[0];
  }, "Archive Info の Validation");
