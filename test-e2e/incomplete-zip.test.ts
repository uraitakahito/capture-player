// build したビューアで、途中で切れた file（1 つの WACZ に包んだ物の落としが切れた時など）を開くと、空の file として
// 開かず、切れていると言うか（CAPTURE-33）。URL で開く時（Range で読む）と、手元の file で開く時の両方を見る。
// 正しい file は今までどおり開く。zip の終わりの細かい場合（後ろに余り・空・ZIP64）は
// upstream/wabac.js/test/capturePlayerZipEnd.ts が見る。見本は test-e2e/fixtures/README.md の「元の WACZ を包んだ 1 つの file」
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { Browser, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { deepText, launch, startFixtures, startViewer, waitFor } from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let fixtures: Server;
let base: string;
let browser: Browser;

beforeAll(async () => {
  ({ server: fixtures, base } = await startFixtures());
  ({ viewer, origin } = await startViewer(`${base}/bucket`));
  browser = await launch();
});

afterAll(async () => {
  await browser.close();
  await viewer.shutdown();
  await new Promise((ok) => fixtures.close(ok));
});

const INCOMPLETE =
  "This file is incomplete: its zip directory does not end where the end record says. It may have been cut short while it was downloaded or copied; get it again.";

const newPage = async (): Promise<Page> => {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  return page;
};

/** 画面の字（shadow DOM の中も・空白を 1 つに）に `want` か `stop` が出るまで待ち、出た字を返す */
const textWith = (page: Page, want: string, stop: string) =>
  waitFor(async () => {
    const text = (await deepText(page)).replace(/\s+/g, " ");
    return text.includes(want) || text.includes(stop) ? text : undefined;
  }, want);

/** 最初の画面の file の選び手（`wr-chooser`）に File を渡して開く（手元の file を選んだ時と同じ道） */
const openAsFile = async (page: Page, name: string) => {
  await page.goto(`${origin}/`);
  await waitFor(
    () =>
      page.evaluate(() => {
        const find = (root: Document | ShadowRoot): boolean => {
          for (const el of root.querySelectorAll("*")) {
            if (typeof (el as unknown as { setFile?: unknown }).setFile === "function") return true;
            if (el.shadowRoot && find(el.shadowRoot)) return true;
          }
          return false;
        };
        return find(document) || undefined;
      }),
    "file の選び手",
  );
  await page.evaluate(
    async (url: string, fileName: string) => {
      const bytes = await (await fetch(url)).arrayBuffer();
      interface Chooser {
        setFile(f: File): void;
        onStartLoad(): void;
      }
      const find = (root: Document | ShadowRoot): Chooser | null => {
        for (const el of root.querySelectorAll("*")) {
          if (typeof (el as unknown as { setFile?: unknown }).setFile === "function")
            return el as unknown as Chooser;
          if (el.shadowRoot) {
            const hit = find(el.shadowRoot);
            if (hit) return hit;
          }
        }
        return null;
      };
      const chooser = find(document)!;
      chooser.setFile(new File([bytes], fileName));
      chooser.onStartLoad();
    },
    `${base}/${name}.multi.wacz`,
    `${name}.multi.wacz`,
  );
};

describe("途中で切れた file", () => {
  it("URL で開くと、中の WACZ の境・途中・外の終わりの記録の中のどこで切れても、切れていると言い、空の file として開かない", async () => {
    for (const name of ["wrapped-cut-boundary", "wrapped-cut-middle", "wrapped-cut-end"]) {
      const page = await newPage();
      await page.goto(
        `${origin}/?source=${encodeURIComponent(`${base}/${name}.multi.wacz`)}#view=pages`,
      );
      const text = await textWith(page, INCOMPLETE, "0 pages");
      expect(text, name).toContain(INCOMPLETE);
      expect(text, name).not.toContain("0 pages");
      expect(text, name).not.toContain("Unexpected Loading Error");
      await page.browserContext().close();
    }
  });

  it("手元の file で開いても、切れていると言う", async () => {
    const page = await newPage();
    await openAsFile(page, "wrapped-cut-middle");
    expect(await textWith(page, INCOMPLETE, "0 pages")).toContain(INCOMPLETE);
    await page.browserContext().close();
  });
});

describe("正しい file は今までどおり開く", () => {
  it("包んだ file を URL でも手元の file でも開き、包みの字を出す", async () => {
    const WRAPPED = "This file is not signed itself.";
    const byUrl = await newPage();
    await byUrl.goto(
      `${origin}/?source=${encodeURIComponent(`${base}/wrapped-signed.multi.wacz`)}#view=pages`,
    );
    expect(await textWith(byUrl, WRAPPED, "This file is incomplete")).toContain(WRAPPED);
    await byUrl.browserContext().close();

    const byFile = await newPage();
    await openAsFile(byFile, "wrapped-signed");
    expect(await textWith(byFile, WRAPPED, "This file is incomplete")).toContain(WRAPPED);
    await byFile.browserContext().close();
  });

  it("ふつうの WACZ を URL で開く", async () => {
    const page = await newPage();
    await page.goto(
      `${origin}/?source=${encodeURIComponent(`${base}/signed-der.wacz`)}#view=pages`,
    );
    const text = await textWith(page, "hashes verified", "This file is incomplete");
    expect(text).toContain("hashes verified");
    expect(text).not.toContain("This file is incomplete");
  });
});
