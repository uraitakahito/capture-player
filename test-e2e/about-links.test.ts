// About と、その横の帯（User Docs・About）のリンクが、この server の配らない道を指さないかを見る。
// 上流のままだと User Docs と About の documentation が /docs を指し、server が 404 を返していた（CAPTURE-242）。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { launch, startViewer, waitFor } from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let browser: Browser;

beforeAll(async () => {
  ({ viewer, origin } = await startViewer());
  browser = await launch();
});

afterAll(async () => {
  await browser.close();
  await viewer.shutdown();
});

interface Link {
  readonly text: string;
  readonly href: string;
  readonly target: string | null;
}

/** ?terms で About を開き、帯の右と About のリンクを集める */
const aboutLinks = async (): Promise<Link[]> => {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/?terms`);
    return await waitFor(async () => {
      const links = await page.evaluate(() => {
        const root = document.querySelector("replay-app-main")?.shadowRoot;
        const dialog = root?.querySelector<HTMLElement & { open: boolean }>(".about-dialog");
        if (!root || !dialog?.open) return undefined;
        return [...root.querySelectorAll<HTMLAnchorElement>(".navbar-end a, .about-dialog a")].map(
          (a) => ({
            text: (a.textContent ?? "").replace(/\s+/g, " ").trim(),
            href: a.href,
            target: a.getAttribute("target"),
          }),
        );
      });
      return links && links.length > 0 ? links : undefined;
    }, "About のリンク");
  } finally {
    await context.close();
  }
};

describe("About のリンク", () => {
  it("この server へ向くリンクは、どれも server が配る道（200）を指す", async () => {
    const own = (await aboutLinks()).filter((l) => new URL(l.href).origin === origin);
    // About を開く帯の ?terms と、AGPL の写し /LICENSE は、この server へ向く
    expect(own.map((l) => new URL(l.href).pathname)).toEqual(
      expect.arrayContaining(["/", "/LICENSE"]),
    );
    for (const link of own) {
      const res = await fetch(link.href);
      expect({ link: link.text, status: res.status }).toEqual({ link: link.text, status: 200 });
    }
  });

  it("外へ向くリンクは https で、新しいタブで開き、docs は capture-player の docs サイトを指す", async () => {
    const outside = (await aboutLinks()).filter((l) => new URL(l.href).origin !== origin);
    for (const link of outside) {
      expect({
        link: link.text,
        protocol: new URL(link.href).protocol,
        target: link.target,
      }).toEqual({ link: link.text, protocol: "https:", target: "_blank" });
    }
    const docs = outside.filter((l) => /docs|documentation/i.test(l.text)).map((l) => l.href);
    expect(docs).toEqual([
      "https://uraitakahito.github.io/capture-player/",
      "https://uraitakahito.github.io/capture-player/",
    ]);
  });
});
