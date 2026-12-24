// build したビューアで、署名と hash の照合と、Archive Info の Validation の数を見る（CAPTURE-69）。
// 記録（IndexedDB の verification）と画面の字の両方を見る。見本は test-e2e/fixtures/README.md の「署名」。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { Browser, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import {
  deepText,
  launch,
  startFixtures,
  startViewer,
  validationText,
  verification,
  waitFor,
} from "./helpers.js";

let viewer: RunningViewer;
let origin: string;
let fixtures: Server;
let base: string;
let browser: Browser;

beforeAll(async () => {
  ({ server: fixtures, base } = await startFixtures());
  // 合本は bucket/ を保管庫として /wacz/ から読む。1 本は ?source= に見本の配信の URL を書く
  ({ viewer, origin } = await startViewer(`${base}/bucket`));
  browser = await launch();
});

afterAll(async () => {
  await browser.close();
  await viewer.shutdown();
  await new Promise((ok) => fixtures.close(ok));
});

/**
 * 新しい profile で開き、`ids` の記録がみな照らされる（true か false になる）まで待って、記録と Validation の字を返す。
 * 索引は初めのページを読む時に照らすので、記録が揃ってから読み直して字を見る（Archive Info は開いた時の数を出す）
 */
const openAndRead = async (
  source: string,
  ids: string[],
): Promise<{ records: Record<string, unknown>; text: string; page: Page }> => {
  const context = await browser.createBrowserContext();
  const page: Page = await context.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  await page.goto(`${origin}/?source=${encodeURIComponent(source)}#view=pages`);
  // Archive Info は取り込みが済んでから出る。先に待ち、取り込みの途中の記録（datapackage.json を照らす前の署名の
  // true など）を読まない
  await validationText(page);
  const records = await waitFor(
    async () => {
      const r = await verification(page);
      return r && ids.every((id) => typeof r[id] === "boolean") ? r : undefined;
    },
    `照合の記録 ${ids.join(", ")}`,
  );
  await page.reload();
  return { records, text: await validationText(page), page };
};

const single = (name: string) => `${base}/${name}.wacz`;
const FILES = ["datapackage.json", "pages/pages.jsonl", "indexes/index.cdxj"];

describe("WACZ 1 本", () => {
  const ids = ["signature", ...FILES.map((f) => `default${f}`)];

  it("wacz-signer の DER の署名を照合し、datapackage.json・pages.jsonl・索引の hash も照らして、みな有効に数える", async () => {
    const { records, text } = await openAndRead(single("signed-der"), ids);
    expect(ids.map((id) => records[id])).toEqual([true, true, true, true]);
    expect(text).toBe("4 hashes verified");
  });

  it("1 ビット変えた署名は照合に落ち、署名だけを invalid に数える", async () => {
    const { records, text } = await openAndRead(single("signed-tampered"), ids);
    expect(ids.map((id) => records[id])).toEqual([false, true, true, true]);
    expect(text).toBe("3 hashes verified, 1 invalid");
  });

  it("署名の後に datapackage.json を替えた WACZ は、署名がそれを覆わないので、署名も invalid に数える", async () => {
    const { records, text } = await openAndRead(single("signed-changed-package"), ids);
    expect(ids.map((id) => records[id])).toEqual([false, false, true, true]);
    expect(text).toBe("2 hashes verified, 2 invalid");
  });

  it("署名の後に pages.jsonl を替えた WACZ は、pages.jsonl を invalid に数える", async () => {
    const { records, text } = await openAndRead(single("signed-changed-pages"), ids);
    expect(ids.map((id) => records[id])).toEqual([true, true, false, true]);
    expect(text).toBe("3 hashes verified, 1 invalid");
  });

  it("datapackage-digest.json の hash が署名した hash と違う WACZ は、署名の無い物でなく、署名を invalid に数える", async () => {
    // 署名した hash が無いので datapackage.json は照らさない（記録が無い）
    const { records, text } = await openAndRead(single("signed-changed-digest"), [
      "signature",
      "defaultpages/pages.jsonl",
      "defaultindexes/index.cdxj",
    ]);
    expect(records["signature"]).toBe(false);
    expect(records["defaultdatapackage.json"]).toBeUndefined();
    expect(text).toBe("2 hashes verified, 1 invalid");
  });

  it("署名した WACZ から datapackage.json を抜いた物は、署名が覆う物が無いので、署名を invalid に数える", async () => {
    const { records, text } = await openAndRead(single("signed-no-package"), ["signature"]);
    expect(records["signature"]).toBe(false);
    expect(text).toBe("0 hashes verified, 1 invalid");
  });

  it("証明書が崩れていて照合で投げる WACZ は、署名を invalid に数える", async () => {
    const { records, text } = await openAndRead(single("signed-broken-cert"), [
      "signature",
      "defaultpages/pages.jsonl",
      "defaultindexes/index.cdxj",
    ]);
    expect(records["signature"]).toBe(false);
    expect(text).toBe("2 hashes verified, 1 invalid");
  });

  it("datapackage-digest.json が無い・読めない WACZ は、署名の無い物と数える（not signed）", async () => {
    for (const name of ["signed-no-digest", "signed-broken-digest"]) {
      const { records, text } = await openAndRead(single(name), [
        "defaultpages/pages.jsonl",
        "defaultindexes/index.cdxj",
      ]);
      expect(records["signature"]).toBeNull();
      expect(text).toBe("2 hashes verified, not signed");
    }
  });

  it("署名の無い WACZ は、照らした file だけを数え、not signed と言う", async () => {
    // datapackage.json は署名した hash が無いので照らさない（記録が無い）
    const { records, text } = await openAndRead(single("snapshots"), [
      "defaultpages/pages.jsonl",
      "defaultindexes/index.cdxj",
    ]);
    expect(records["signature"]).toBeNull();
    expect(text).toBe("2 hashes verified, not signed");
  });
});

describe("合本（multi-WACZ の JSON）", () => {
  const idsOf = (name: string) => [`${name}:signature`, ...FILES.map((f) => `${name}${f}`)];

  it("署名の正しい 2 本は、どちらも invalid に数えない", async () => {
    const ids = [...idsOf("a.wacz"), ...idsOf("b.wacz")];
    const { records, text } = await openAndRead("/wacz/signed/replay.json", ids);
    expect(ids.map((id) => records[id])).toEqual(ids.map(() => true));
    expect(text).toBe("8 hashes verified");
  });

  it("1 本が正しく、署名を壊した 1 本と datapackage.json を替えた 1 本が混ざると、壊れた物の分だけ invalid に数える", async () => {
    const ids = [...idsOf("a.wacz"), ...idsOf("tampered.wacz"), ...idsOf("changed-package.wacz")];
    const { records, text } = await openAndRead("/wacz/signed/mixed.json", ids);
    expect(idsOf("a.wacz").map((id) => records[id])).toEqual([true, true, true, true]);
    expect(idsOf("tampered.wacz").map((id) => records[id])).toEqual([false, true, true, true]);
    expect(idsOf("changed-package.wacz").map((id) => records[id])).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(text).toBe("9 hashes verified, 3 invalid");
  });
});

describe("WARC を照らしていない事の注記", () => {
  /** Validation の数の下の注記の字と、リンクの先 */
  const note = (page: Page) =>
    page.evaluate(() => {
      const find = (root: Document | ShadowRoot): HTMLElement | null => {
        const hit = root.querySelector<HTMLElement>(".warc-not-checked");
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
      return el ? { text: el.textContent, href: el.querySelector("a")?.href } : null;
    });

  const DOCS = "https://uraitakahito.github.io/capture-player/what-it-changes/#signatures";

  it("1 本でも合本でも、Validation の数の下に、WARC の file を照らしていない事と docs へのリンクを出す", async () => {
    for (const [source, ids] of [
      [single("signed-der"), ["signature"]],
      ["/wacz/signed/replay.json", ["a.wacz:signature", "b.wacz:signature"]],
    ] as const) {
      const { page } = await openAndRead(source, [...ids]);
      const found = await waitFor(() => note(page).then((n) => n ?? undefined), "注記");
      expect(found.text?.replace(/\s+/g, " ")).toContain("WARC files not checked");
      expect(found.href).toBe(DOCS);
      expect(await deepText(page)).toMatch(/hashes verified/);
    }
  });
});
