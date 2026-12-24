// 同期の XHR で部品を読むページが、再生でも部品を出すことを見る（t-xm8s）。見本は test-e2e/fixtures/make-sync-xhr.ts。
//
// 上流の wombat 3.10.8 からは、同期の XHR を送らずに戻る（XHR が終わらないので、ページは答えを読まず、読み直しも
// 起きない）。capture-player は patch（upstream/wabac.js/.yarn/patches/）でその 1 行を外している。patch が外れると、
// ページの字は "not loaded" のままで、この試験は落ちる。
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Browser } from "puppeteer-core";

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
