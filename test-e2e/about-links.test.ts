// ホームの画面（帯・題の下・空の一覧）と About のリンクが、この server の配らない道や、上流の製品の案内を指さない
// かを見る。上流のままだと User Docs と About の documentation が /docs を指して 404 になり、ホームの画面は
// ReplayWeb.page・ArchiveWeb.page・Browsertrix を案内していた（CAPTURE-242）。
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

/** ?terms で About を開いたホームの画面の、shadow DOM の中までのリンクと字（About が開き、一覧を読み終えてから） */
const homeWithAbout = async (): Promise<{ links: Link[]; text: string }> => {
  const context = await browser.createBrowserContext();
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/?terms`);
    return await waitFor(async () => {
      const found = await page.evaluate(() => {
        const links: { text: string; href: string; target: string | null }[] = [];
        const texts: string[] = [];
        let aboutOpen = false;
        const walk = (root: Document | ShadowRoot): void => {
          for (const el of root.querySelectorAll("*")) {
            if (el.matches(".about-dialog") && (el as HTMLElement & { open: boolean }).open)
              aboutOpen = true;
            if (el instanceof HTMLAnchorElement && el.hasAttribute("href"))
              links.push({
                text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
                href: el.href,
                target: el.getAttribute("target"),
              });
            if (el.shadowRoot) walk(el.shadowRoot);
          }
          texts.push(root.textContent ?? "");
        };
        walk(document);
        const text = texts.join("\n").replace(/\s+/g, " ");
        // 一覧を読み終える前は「Loading Archives...」が出る（読み終えると、空の一覧の文に替わる）
        return aboutOpen &&
          text.includes("Loaded Archives") &&
          !text.includes("Loading Archives...")
          ? { links, text }
          : undefined;
      });
      return found;
    }, "About と一覧");
  } finally {
    await context.close();
  }
};

const DOCS = "https://uraitakahito.github.io/capture-player/";

describe("ホームの画面と About のリンク", () => {
  it("この server へ向くリンクは、どれも server が配る道（200）を指す", async () => {
    const own = (await homeWithAbout()).links.filter((l) => new URL(l.href).origin === origin);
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
    const outside = (await homeWithAbout()).links.filter((l) => new URL(l.href).origin !== origin);
    for (const link of outside) {
      expect({
        link: link.text,
        protocol: new URL(link.href).protocol,
        target: link.target,
      }).toEqual({ link: link.text, protocol: "https:", target: "_blank" });
    }
    // 帯の User Docs・題の下・About の 3 つ
    const docs = outside.filter((l) => /docs|documentation/i.test(l.text)).map((l) => l.href);
    expect(docs).toEqual([DOCS, DOCS, DOCS]);
  });

  it("上流（Webrecorder）へ向くリンクは、About の名の表示（ReplayWeb.page・Webrecorder）だけ", async () => {
    const { links, text } = await homeWithAbout();
    const upstream = links
      .filter((l) => /(^|\.)(webrecorder\.net|replayweb\.page)$/.test(new URL(l.href).hostname))
      .map((l) => `${l.text} ${l.href}`);
    expect(upstream).toEqual([
      "ReplayWeb.page https://replayweb.page/",
      "Webrecorder https://webrecorder.net/",
    ]);
    expect(text).toContain("The Web Capture viewer for BrowserHive WACZ files.");
    expect(text).toContain("No web archives are loaded yet. Open a WACZ file to see it here.");
    expect(text).toContain("Opening an archive from Google Drive is not supported.");
    expect(text).not.toContain("ArchiveWeb.page");
    expect(text).not.toContain("Browsertrix");
  });
});
