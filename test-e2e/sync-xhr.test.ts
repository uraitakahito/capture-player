// 同期の XHR で部品を読むページが、再生でも部品を出すことを見る（t-xm8s）。見本は test-e2e/fixtures/make-sync-xhr.ts。
//
// 上流の wombat 3.10.8 からは、同期の XHR を送らずに戻る（XHR が終わらないので、ページは答えを読まず、読み直しも
// 起きない）。capture-player は patch（upstream/wabac.js/.yarn/patches/）でその 1 行を外している。patch が外れると、
// ページの字は "not loaded" のままで、この試験は落ちる。
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Browser, Frame, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { inFrame, launch, startFixtures, startViewer, waitFor } from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let fixtures: Server;
let base: string;
let browser: Browser;

beforeAll(async () => {
  ({ viewer, origin } = await startViewer());
  ({ server: fixtures, base } = await startFixtures());
  browser = await launch();
});

afterAll(async () => {
  await browser.close();
  await viewer.shutdown();
  await new Promise((ok) => fixtures.close(ok));
});

it("同期の XHR で読む部品が、記録から出る", async () => {
  const page = await browser.newPage();
  const hash = new URLSearchParams({
    view: "replay",
    url: "http://fixture.test/",
    ts: "20261223000000",
  });
  await page.goto(
    `${origin}/?source=${encodeURIComponent(`${base}/sync-xhr.wacz`)}#${hash.toString()}`,
  );
  // 読むのは、枠の文書を読み終えて（readyState が loading でない）から。wabac は HTML を字の切れ目ごとに流すので、
  // 読み終える前は `<p id="part">` だけが在り、字が入る前の空の字が読める（CI で 1 度、空の字を受け取って落ちた）。
  // 読み終えた 1 度目は "not loaded"（読み直しの前）なので、待ち続ける。読み終えても #part が無ければ、待っても
  // 直らないので null を返して落とす
  const text = await waitFor(async () => {
    const frame = page.frames().find((f) => f.url().endsWith("mp_/http://fixture.test/"));
    if (frame === undefined) return undefined;
    const part = await inFrame(frame, (live) =>
      live.evaluate(() =>
        document.readyState === "loading"
          ? undefined
          : (document.getElementById("part")?.textContent ?? null),
      ),
    );
    return part === "not loaded" ? undefined : part;
  }, "同期の XHR で読む部品");
  expect(text).toBe("loaded by a sync XHR");
});

// ここから CAPTURE-615: 状態の番号だけを見るページと、wombat の patch に足した守り 2 つ（記録に無い物は取り置かない・
// 続けての読み直しは 4 度まで）。見本は sync-xhr-guards.wacz（make-sync-xhr.ts）。「読み込み」は再生の枠が読み込まれた
// 数で、1 は読み直し無し。

/** 守り 2 の上限（wombat の patch の CAPTURE_PLAYER_RELOAD_LIMIT）。読み込みは最大でこれ＋1 */
const RELOAD_LIMIT = 4;

/** 枠の読み込みの数え。止まらない読み直しは、上限を越えた所で打ち切る（時間切れまで CPU を使わせない） */
const countLoads = (page: Page, path: string) => {
  const target = `mp_/http://fixture.test${path}`;
  const counter = { loads: 0, last: Date.now() };
  page.on("framenavigated", (frame: Frame) => {
    if (frame.url().endsWith(target)) {
      counter.loads += 1;
      counter.last = Date.now();
    }
  });
  return counter;
};

/**
 * 見本のページを新しい tab で開き（取り置きの無い所から）、読み直しが 3 秒止まるまで待って、#part の字と読み込みの
 * 数を返す。`page` を渡すと、その tab のビューアを開き直す（同じ tab の sessionStorage が残る）
 */
const openGuard = async (
  path: string,
  given?: { page: Page; counter: { loads: number; last: number } },
): Promise<{
  text: string | null;
  loads: number;
  page: Page;
  counter: { loads: number; last: number };
}> => {
  const page = given?.page ?? (await browser.newPage());
  const counter = given?.counter ?? countLoads(page, path);
  counter.loads = 0;
  counter.last = Date.now();
  const hash = new URLSearchParams({
    view: "replay",
    url: `http://fixture.test${path}`,
    ts: "20261231000000",
  });
  const url = `${origin}/?source=${encodeURIComponent(`${base}/sync-xhr-guards.wacz`)}#${hash.toString()}`;
  if (given === undefined) await page.goto(url);
  else await page.reload();
  const text = await waitFor(async () => {
    if (counter.loads > RELOAD_LIMIT + 1) return null;
    if (counter.loads === 0 || Date.now() - counter.last < 3_000) return undefined;
    const frame = page.frames().find((f) => f.url().endsWith(`mp_/http://fixture.test${path}`));
    if (frame === undefined) return undefined;
    const part = await inFrame(frame, (live) =>
      live.evaluate(() =>
        document.readyState === "loading"
          ? undefined
          : (document.getElementById("part")?.textContent ?? null),
      ),
    );
    return part ?? undefined;
  }, `${path} の読み直しが止まる`);
  if (counter.loads > RELOAD_LIMIT + 1)
    throw new Error(
      `${path}: 読み直しが止まらない（読み込み ${String(counter.loads)} 回で打ち切った）`,
    );
  return { text, loads: counter.loads, page, counter };
};

it("状態の番号だけを見る同期の XHR でも、読み直して記録から出る", async () => {
  const { text, loads, page } = await openGuard("/status");
  expect(text).toBe("loaded:part");
  expect(loads).toBe(2);
  await page.close();
});

it("中身を読む物の読み直しの後に、状態だけを見る物が取り損ねても、もう 1 度読み直して出る", async () => {
  const { text, loads, page } = await openGuard("/race");
  expect(text).toBe("loaded:part");
  expect(loads).toBe(3);
  await page.close();
});

it("記録に無い URL は、中身を読んでも 404 のままで、読み直さない", async () => {
  // 守り 1 が無いと、wabac の「not_found」の字が取り置かれ、読み直した後に 200 で返る
  const { text, loads, page } = await openGuard("/missing");
  expect(text).toBe("status:404");
  expect(loads).toBe(1);
  await page.close();
});

it("結果を読まない同期の XHR では、読み直さない", async () => {
  const { text, loads, page } = await openGuard("/ignored");
  expect(text).toBe("done");
  expect(loads).toBe(1);
  await page.close();
});

it("読み込みごとに変わる URL を状態だけで見るページは、上限まで読み直して止まる", async () => {
  // 案 1 で増える害を数で残す（直す前は読み直さなかった）
  const { text, loads, page } = await openGuard("/count-status");
  expect(text).toBe("status:404");
  expect(loads).toBe(RELOAD_LIMIT + 1);
  await page.close();
});

it("読み込みごとに変わる URL を中身で読むページの読み直しは上限で止まり、30 秒空けると数え直す", async () => {
  // 直す前は読み直しが止まらなかった
  const first = await openGuard("/count-reader");
  expect(first.text).toBe("done");
  expect(first.loads).toBe(RELOAD_LIMIT + 1);
  const lastReload = first.counter.last;
  // 30 秒の内に同じ tab で開き直すと、数が残っていて読み直さない
  const again = await openGuard("/count-reader", first);
  expect(again.loads).toBe(1);
  // 最後の読み直しから 30 秒より後なら、また上限まで読み直す
  const wait = 31_000 - (Date.now() - lastReload);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const later = await openGuard("/count-reader", first);
  expect(later.loads).toBe(RELOAD_LIMIT + 1);
  await first.page.close();
}, 150_000);
