// 見る人のブラウザの言語で行き先を選ぶページが、撮った時と同じに開くことを見る（CAPTURE-585）。見本は
// test-e2e/fixtures/make-language.ts。
//
// `/` のページの script は `navigator.language` が `ja`・`ko` なら記録に無い `/ja/`・`/ko/` へ移る。capture-player は、
// 要求の記録の `accept-language`（en-US,en;q=0.9）から撮った時の言語を読み、ページの JS に返す。返さないと（上流の
// ままだと）日本語と韓国語のブラウザでは「Archived Page Not Found」になり、この試験の初めの 2 本が落ちる。
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { inFrame, launch, startFixtures, startViewer, waitFor } from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let fixtures: Server;
let base: string;

beforeAll(async () => {
  ({ viewer, origin } = await startViewer());
  ({ server: fixtures, base } = await startFixtures());
});

afterAll(async () => {
  await viewer.shutdown();
  await new Promise((ok) => fixtures.close(ok));
});

const MAIN = "mp_/http://fixture.test/";

/** 見る人のブラウザの言語で Chrome を起こす */
const browserIn = (lang: string): Promise<Browser> =>
  launch([`--lang=${lang}`, `--accept-lang=${lang}`]);

const open = async (browser: Browser, wacz: string): Promise<Page> => {
  const page = await browser.newPage();
  const hash = new URLSearchParams({
    view: "replay",
    url: "http://fixture.test/",
    ts: "20261223000000",
  });
  await page.goto(`${origin}/?source=${encodeURIComponent(`${base}/${wacz}`)}#${hash.toString()}`);
  return page;
};

/** 枠の上の 1 行（shadow DOM の中）。無ければ null */
const bar = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const find = (root: Document | ShadowRoot): Element | null => {
      const hit = root.querySelector("#capture-bar");
      if (hit) return hit;
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) {
          const inner = find(el.shadowRoot);
          if (inner) return inner;
        }
      }
      return null;
    };
    const el = find(document);
    return el ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : null;
  });

/** 撮った時のページが開き、子の枠も撮った時の言語を見るまで待つ。主の枠と子の枠の字を返す */
const capturedPage = (page: Page) =>
  waitFor(async () => {
    const main = page.frames().find((f) => f.url().endsWith(MAIN));
    // 子の枠は wabac が mp_ でない印（if_）で開くので、URL の終わりで探す
    const child = page.frames().find((f) => f.url().endsWith("/http://fixture.test/frame"));
    if (main === undefined || child === undefined) return undefined;
    // どちらの枠も、文書を読み終えてから読む（読み終える前は、字が入る前の空の字や途中までの字が読める）
    const captured = await inFrame(main, (live) =>
      live.evaluate(() =>
        document.readyState === "loading"
          ? undefined
          : (document.getElementById("captured")?.textContent ?? undefined),
      ),
    );
    const lang = await inFrame(child, (live) =>
      live.evaluate(() => {
        if (document.readyState === "loading") return undefined;
        // 書く前の空の字は、まだと読む
        const t = document.getElementById("lang")?.textContent;
        return t === undefined || t === null || t === "" ? undefined : t;
      }),
    );
    return captured && lang ? { captured, lang } : undefined;
  }, "撮った時のページ");

describe.each(["ja", "ko", "en-US"])("見る人のブラウザが %s", (lang) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await browserIn(lang);
  });
  afterAll(async () => {
    await browser.close();
  });

  it("起こした Chrome は、その言語で動いている（旗が効かずに英語で動くと、下の試験は直しが無くても通る）", async () => {
    const page = await browser.newPage();
    await page.goto(`${origin}/`);
    expect(await page.evaluate(() => navigator.language)).toMatch(new RegExp(`^${lang}`));
    await page.close();
  });

  it("撮った時の言語を返し、撮った時のページが開く。帯に言語が出る", async () => {
    const page = await open(browser, "language.wacz");
    expect(await capturedPage(page)).toEqual({
      captured: "the page as captured",
      lang: "en-US en-US,en",
    });
    const text = await waitFor(async () => {
      const t = await bar(page);
      return t?.includes("Page language") ? t : undefined;
    }, "帯の言語");
    expect(text).toContain("· Page language en-US, en (as captured)");
    const main = page.frames().find((f) => f.url().endsWith(MAIN))!;
    expect(
      await inFrame(main, (live) =>
        live.evaluate(() => [
          navigator.language,
          [...navigator.languages],
          Object.isFrozen(navigator.languages),
        ]),
      ),
    ).toEqual(["en-US", ["en-US", "en"], true]);
  });
});

describe("文書が替わったら、帯から言語を消す（日本語のブラウザ）", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await browserIn("ja");
  });
  afterAll(async () => {
    await browser.close();
  });

  it("言語の読める文書から記録に無い所へ移ると、帯に言語は出ない", async () => {
    const page = await open(browser, "language.wacz");
    await capturedPage(page);
    await waitFor(async () => {
      const t = await bar(page);
      return t?.includes("Page language") ? t : undefined;
    }, "帯の言語");
    const main = page.frames().find((f) => f.url().endsWith(MAIN))!;
    await inFrame(main, (live) =>
      live.evaluate(() => {
        location.href = "/missing";
      }),
    );
    const missing = await waitFor(
      () => Promise.resolve(page.frames().find((f) => f.url().endsWith(`${MAIN}missing`))),
      "/missing への移り",
    );
    await waitFor(
      () =>
        inFrame(missing, (live) =>
          live.evaluate(() =>
            document.body?.innerText.includes("Archived Page Not Found") ? "not found" : undefined,
          ),
        ),
      "Not Found",
    );
    const line = await waitFor(async () => {
      const t = await bar(page);
      return t !== null && !t.includes("Page language") ? t : undefined;
    }, "言語の無い帯");
    expect(line).not.toContain("Page language");
  });
});

describe("窓の記録が無くても、言語は返し、帯に出す（日本語のブラウザ）", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await browserIn("ja");
  });
  afterAll(async () => {
    await browser.close();
  });

  it("帯は窓の無い形で、言語も出る", async () => {
    const page = await open(browser, "language-no-window.wacz");
    expect((await capturedPage(page)).captured).toBe("the page as captured");
    const text = await waitFor(async () => {
      const t = await bar(page);
      return t?.includes("Page language") ? t : undefined;
    }, "帯の言語");
    expect(text).toContain("No capture window recorded");
    expect(text).toContain("· Page language en-US, en (as captured)");
  });
});

describe("言語が読めない記録は上流のまま（日本語のブラウザ）", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await browserIn("ja");
  });
  afterAll(async () => {
    await browser.close();
  });

  it.each([
    ["要求の記録が無い", "language-no-request.wacz"],
    ["acceptLanguage を頼んだ取り込み", "language-asked.wacz"],
  ])(
    "%s: 見る人の言語のまま移り、記録に無い所で見つからない。帯に言語は出ない",
    async (_what, wacz) => {
      const page = await open(browser, wacz);
      const frame = await waitFor(
        () => Promise.resolve(page.frames().find((f) => f.url().endsWith(`${MAIN}ja/`))),
        "/ja/ への移り",
      );
      const text = await waitFor(
        () =>
          inFrame(frame, (live) =>
            live.evaluate(() =>
              document.body?.innerText.includes("Archived Page Not Found")
                ? "not found"
                : undefined,
            ),
          ),
        "Not Found",
      );
      expect(text).toBe("not found");
      const line = await waitFor(() => bar(page).then((t) => t ?? undefined), "帯");
      expect(line).not.toContain("Page language");
    },
  );
});
