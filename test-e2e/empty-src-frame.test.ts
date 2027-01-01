// src が空の iframe をページのスクリプトが location.replace で移すと、移し先が再生の URL になることを見る
// （CAPTURE-578）。見本は test-e2e/fixtures/make-empty-src-frame.ts。
//
// 上流の wombat は、枠に書き換えを付けるかを `iframe.src` で判じる。`src=""` の枠では、この値が親のページの URL に
// 解かれるので、空の枠と判じず、枠の location を書き換えない。移し先は記録の外の元の URL のままで、Chrome が CSP
// （frame-src）で遮る。capture-player は patch（upstream/wabac.js/.yarn/patches/）で、src の属性が空の字の枠を空の
// 枠と判じる。patch が外れると、#blank の枠は移らず、CSP の遮りが console に出て、この試験は落ちる。
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";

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

/** 見本のページを開き、console に出た CSP の遮りを集める */
const open = async (): Promise<{ page: Page; blocked: string[] }> => {
  const page = await browser.newPage();
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("Content Security Policy")) blocked.push(m.text());
  });
  const hash = new URLSearchParams({
    view: "replay",
    url: "http://fixture.test/",
    ts: "20261223000000",
  });
  await page.goto(
    `${origin}/?source=${encodeURIComponent(`${base}/empty-src-frame.wacz`)}#${hash.toString()}`,
  );
  return { page, blocked };
};

/**
 * 移った枠（再生の URL が `/http://fixture.test/child?frame=<名>` で終わる）の #mark の字。まだ無ければ undefined。
 * 再生の URL の修飾子（`mp_`・`if_`）は直しの正しさと関わらず、上流のバージョンで替わりうるので見ない
 */
const childMark = async (page: Page, name: string): Promise<string | null | undefined> => {
  const frame = page
    .frames()
    .find((f) => f.url().endsWith(`/http://fixture.test/child?frame=${name}`));
  if (frame === undefined) return undefined;
  return inFrame(frame, (live) =>
    live.evaluate(() =>
      document.readyState === "loading"
        ? undefined
        : (document.getElementById("mark")?.textContent ?? null),
    ),
  );
};

it("src が空の枠を location.replace で移すと、記録の頁が出て、CSP に遮られない", async () => {
  const { page, blocked } = await open();
  // 対照（src の無い枠）が出るのを先に待つ。出れば、ページのスクリプトは両方の枠に replace を打ち終えている
  expect(await waitFor(() => childMark(page, "nosrc"), "nosrc の枠の移り先")).toBe("child loaded");
  // #blank は、移り先の字が出るか、CSP の遮りが console に出るまで待つ（直しが外れると後者で、遮りの文が出る）
  const blank = await waitFor(
    async () => (blocked.length > 0 ? "blocked" : await childMark(page, "blank")),
    "blank の枠の移り先か CSP の遮り",
  );
  expect(blocked).toEqual([]);
  expect(blank).toBe("child loaded");
});

it("ページのスクリプトが読む src の値は、撮った時の Chrome と同じ", async () => {
  const { page } = await open();
  const values = await waitFor(async () => {
    const frame = page.frames().find((f) => f.url().endsWith("mp_/http://fixture.test/"));
    if (frame === undefined) return undefined;
    return inFrame(frame, (live) =>
      live.evaluate(() => {
        const blank = document.getElementById("blank") as HTMLIFrameElement | null;
        return blank === null
          ? undefined
          : { attribute: blank.getAttribute("src"), property: blank.src };
      }),
    );
  }, "ページの #blank の枠");
  // `src=""` の属性は空の字のまま。プロパティは、空の字を文書の URL に解いた値（HTML の決まり。wombat が再生の
  // URL を元の URL に戻す）
  expect(values).toEqual({ attribute: "", property: "http://fixture.test/" });
});
