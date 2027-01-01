// googledrive:// のアドレスを開いても、外（Google）へ要求を出さず、対応していない事を出すかを見る。
// 上流のままでは apis.google.com の script を読み、Google のサインインを試していた（CAPTURE-242）。
// 本物の Google には繋がない: Chrome の名前の引きを 127.0.0.1 のほかはみな失敗させ、出した要求を数える。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { deepText, launch, startViewer, waitFor } from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let browser: Browser;

beforeAll(async () => {
  ({ viewer, origin } = await startViewer());
  browser = await launch(["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]);
});

afterAll(async () => {
  await browser.close();
  await viewer.shutdown();
});

describe("Google Drive", () => {
  it("googledrive:// を開くと、外への要求は 0 本で、対応していない事を出す", async () => {
    const context = await browser.createBrowserContext();
    try {
      const page = await context.newPage();
      const outside: string[] = [];
      page.on("request", (req) => {
        const url = new URL(req.url());
        if (/^https?:$/.test(url.protocol) && url.origin !== origin) outside.push(req.url());
      });
      await page.goto(`${origin}/?source=${encodeURIComponent("googledrive://test-file-id")}`);
      const NOTICE = "Opening an archive from Google Drive is not supported in this viewer.";
      // 知らせが出るか、外への要求が出るまで待つ（前のバージョンでは知らせが出ず、apis.google.com を引く）
      await waitFor(
        async () =>
          outside.length > 0 || (await deepText(page)).includes(NOTICE) ? true : undefined,
        "Google Drive の知らせか外への要求",
        15_000,
      );
      // 知らせの後に遅れて出る要求も拾う
      await new Promise((r) => setTimeout(r, 1500));
      expect(outside).toEqual([]);
      expect(await deepText(page)).toContain(NOTICE);
    } finally {
      await context.close();
    }
  });
});
