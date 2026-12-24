// build したビューアで、署名と hash の照合と、Archive Info の Validation の数を見る（CAPTURE-69）。
// 記録（IndexedDB の verification）と画面の字の両方を見る。見本は test-e2e/fixtures/README.md の「署名」。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { Browser, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import {
  type FixtureReads,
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
let reads: FixtureReads;
let browser: Browser;

beforeAll(async () => {
  ({ server: fixtures, base, reads } = await startFixtures());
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

describe("署名した者の見せ方（CAPTURE-69）", () => {
  const ids = ["signature", ...FILES.map((f) => `default${f}`)];
  const archiveInfo = async (page: Page) => (await deepText(page)).replace(/\s+/g, " ");

  it("署名の正しい WACZ は、署名した者の名と証明書へのリンクと Package Hash を出す", async () => {
    const { page } = await openAndRead(single("signed-der"), ids);
    const all = await archiveInfo(page);
    expect(all).toContain("signer.example.invalid View Certificate");
    expect(all).toContain(
      "sha256:648f693c467b855ff7bc2f6abadc02bcb30d72122aeab67ed2372e2f984d7812",
    );
    expect(all).not.toContain("Not verified");
  });

  it("署名が照合に落ちた WACZ は、署名した者の名・証明書・署名した側の Package Hash と公開鍵を出さない", async () => {
    const { records, page } = await openAndRead(single("signed-tampered"), ids);
    expect(records["signature"]).toBe(false);
    const all = await archiveInfo(page);
    expect(all).toContain("Not verified: the signature did not verify");
    expect(all).not.toContain("signer.example.invalid");
    expect(all).not.toContain("View Certificate");
    expect(all).not.toContain("648f693c467b855ff7bc2f6abadc02bcb30d72122aeab67ed2372e2f984d7812");
  });

  it("署名は通るが、名乗る domain が証明書の CN と合わない WACZ は、どちらの名も確かめた名として出さない", async () => {
    const { records, page } = await openAndRead(single("signed-other-domain"), ids);
    expect(records["signature"]).toBe(true);
    expect(records["domain"]).toBe("signer.example.invalid");
    const all = await archiveInfo(page);
    expect(all).toContain("Not verified: no certificate for this name signed it");
    expect(all).not.toContain("other.example.invalid");
    expect(all).not.toContain("signer.example.invalid");
    expect(all).not.toContain("View Certificate");
    // 署名は通るので、署名した側の hash は出す
    expect(all).toContain(
      "sha256:648f693c467b855ff7bc2f6abadc02bcb30d72122aeab67ed2372e2f984d7812",
    );
  });

  it("包んだ file の中の署名が通っても、名乗る domain が証明書の CN と合わなければ、署名の者に出さない", async () => {
    const id = "default#!/other-domain.wacz:signature";
    const { records, page } = await openAndRead(`${base}/wrapped-other-domain.multi.wacz`, [id]);
    expect(records[id]).toBe(true);
    const all = await archiveInfo(page);
    expect(all).toContain("Signatures inside: 1 of 1 valid.");
    expect(all).not.toContain("signed by");
  });
});

describe("datapackage.json が挙げるのに zip に無い file（CAPTURE-69）", () => {
  it("無い file は「まだ」でなく「無い」と数える", async () => {
    // pages.jsonl が無いので一覧は空で、ページを読まず、索引はまだ照らさない（「1 not checked yet」は索引）
    const { records, text } = await openAndRead(single("signed-no-pages"), [
      "signature",
      "defaultdatapackage.json",
    ]);
    expect(records["defaultpages/pages.jsonl"]).toBeNull();
    expect(records["defaultindexes/index.cdxj"]).toBeNull();
    expect(text).toBe("2 hashes verified, 1 not checked yet, 1 missing");
  });

  it("合本では、欠けた file の在る WACZ を、無効の物でなく欠けた物と名指す", async () => {
    const { records, page } = await openAndRead("/wacz/signed/missing-file.json", [
      "a.wacz:signature",
      "no-pages.wacz:signature",
    ]);
    expect(records["no-pages.waczpages/pages.jsonl"]).toBeNull();
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain("1 missing");
    expect(all).toContain("Missing files in: no-pages.wacz");
    expect(all).not.toContain("Invalid in:");
  });
});

describe("元の WACZ を包んだ 1 つの file（multi-wacz-package・CAPTURE-33）", () => {
  // 中の WACZ の名は <外の名>#!/<中の path>。外の file は datapackage-digest.json を持たない（外は署名しない）
  const idsOf = (name: string) => [":signature", ...FILES].map((f) => `default#!/${name}${f}`);
  const wrapped = (name: string) => `${base}/${name}.multi.wacz`;

  it("署名の正しい 2 本を包んだ物は、外は署名していないと言い、中の署名を 2 of 2 と、署名の者を出す", async () => {
    const ids = [...idsOf("a.wacz"), ...idsOf("b.wacz")];
    const { records, text, page } = await openAndRead(wrapped("wrapped-signed"), ids);
    expect(ids.map((id) => records[id])).toEqual(ids.map(() => true));
    // 外の file の署名の記録は「署名の無い WACZ」に数えない（数の行に not signed が出ない）
    expect(text).toBe("8 hashes verified");
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain(
      "This file is not signed itself. It holds 2 WACZ files; each one's own signature is checked below.",
    );
    expect(all).toContain("Signatures inside: 2 of 2 valid (signed by signer.example.invalid).");
    // 外の file を 1 本に数えない
    expect(all).toContain("Checked 2 of 2 archives.");
  });

  it("署名の無い WACZ だけを包んだ物は、中の署名を「0 of N valid」と言わず、署名が無いと言う", async () => {
    const ids = ["unsigned-1.wacz", "unsigned-2.wacz"].map(
      (n) => `default#!/${n}pages/pages.jsonl`,
    );
    const { page } = await openAndRead(wrapped("wrapped-unsigned"), ids);
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain("Signatures inside: none of the 2 WACZ files is signed.");
    expect(all).not.toContain("0 of 2 valid");
    expect(all).toContain("2 inside not signed");
  });

  it("署名した物と署名の無い物が混ざると、署名した物のうちの有効な数と、署名の無い数を分けて言う", async () => {
    const ids = [
      "default#!/a.wacz:signature",
      "default#!/tampered.wacz:signature",
      "default#!/unsigned-1.waczpages/pages.jsonl",
    ];
    const { page } = await openAndRead(wrapped("wrapped-partly-signed"), ids);
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain(
      "Signatures inside: 1 of 2 signed WACZ files valid (signed by signer.example.invalid); 1 not signed.",
    );
    expect(all).toContain("Invalid in: tampered.wacz");
  });

  it("署名を壊した 1 本が混ざると、中の署名を 1 of 2 と言い、壊れた物の名を外の名を外して出す", async () => {
    const ids = [...idsOf("a.wacz"), ...idsOf("tampered.wacz")];
    const { records, text, page } = await openAndRead(wrapped("wrapped-mixed"), ids);
    expect(records["default#!/tampered.wacz:signature"]).toBe(false);
    expect(text).toBe("7 hashes verified, 1 invalid");
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain("Signatures inside: 1 of 2 valid (signed by signer.example.invalid).");
    expect(all).toContain("Invalid in: tampered.wacz");
    expect(all).not.toContain("default#!/");
  });

  it("外が署名を持つ file は、署名していないと言わず、外の署名の無効を数えて this file と名指す", async () => {
    // 外の datapackage-digest.json は a.wacz の写しで、外の datapackage.json を覆わない
    const ids = ["signature", "defaultdatapackage.json", ...idsOf("a.wacz"), ...idsOf("b.wacz")];
    const { records, text, page } = await openAndRead(wrapped("wrapped-outer-signed"), ids);
    expect(records["signature"]).toBe(false);
    expect(text).toBe("8 hashes verified, 2 invalid");
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain("This file has its own signature, which is invalid.");
    expect(all).not.toContain("not signed itself");
    expect(all).toContain("Invalid in: this file");
  });

  it("JSON の合本の中の包んだ file は、並んだふつうの WACZ を数から落とさず、包んだ file の署名の無さを not signed に数えない", async () => {
    // 署名だけでなく、3 本の file の記録もみな待つ（索引は署名の後に照らす。署名だけを待つと、索引 3 本を照らす前の
    // 「8 hashes verified, 1 invalid」を読む。CAPTURE-590）
    const names = ["tampered.wacz", "wrapped.multi.wacz#!/a.wacz", "wrapped.multi.wacz#!/b.wacz"];
    const sigs = names.map((n) => `${n}:signature`);
    const ids = [...sigs, ...names.flatMap((n) => FILES.map((f) => `${n}${f}`))];
    const { records, text, page } = await openAndRead("/wacz/signed/wrapped-in-json.json", ids);
    expect(sigs.map((id) => records[id])).toEqual([false, true, true]);
    expect(text).toBe("11 hashes verified, 1 invalid");
    const all = (await deepText(page)).replace(/\s+/g, " ");
    expect(all).toContain("Checked 3 of 3 archives.");
    expect(all).toContain("Invalid in: tampered.wacz");
    // JSON の合本は 1 つの file でないので、外の署名の行を出さない
    expect(all).not.toContain("This file");
  });
});

describe("索引を照らす前の数（CAPTURE-590）", () => {
  it("索引を照らす前は、まだ照らしていない file の数を数の行に添え、照らした後は添えない", async () => {
    const source = "/wacz/signed/wrapped-in-json.json";
    const names = ["tampered.wacz", "wrapped.multi.wacz#!/a.wacz", "wrapped.multi.wacz#!/b.wacz"];
    const index = names.map((n) => `${n}indexes/index.cdxj`);
    const others = names.flatMap((n) => [
      `${n}:signature`,
      `${n}datapackage.json`,
      `${n}pages/pages.jsonl`,
    ]);
    // 索引の読みを止め、取り込みで照らす物（署名・datapackage.json・pages.jsonl）が揃うのを待つ。索引はまだ照らせない
    reads.holdIndexes();
    let page: Page;
    try {
      const before = await openAndRead(source, others);
      page = before.page;
      expect(index.map((id) => before.records[id])).toEqual([null, null, null]);
      expect(before.text).toBe("8 hashes verified, 1 invalid, 3 not checked yet");
    } finally {
      reads.releaseIndexes();
    }
    // 索引を照らし終えたら、添えない
    await waitFor(
      async () => {
        const r = await verification(page);
        return r && index.every((id) => typeof r[id] === "boolean") ? true : undefined;
      },
      `照合の記録 ${index.join(", ")}`,
    );
    await page.reload();
    expect(await validationText(page)).toBe("11 hashes verified, 1 invalid");
  });
});

describe("合本の中の取り込めない WACZ", () => {
  it("取り込めなかった WACZ は、照らせなかったと言う（後で照らすとは言わない）", async () => {
    const { records, text, page } = await openAndRead("/wacz/signed/missing.json", [
      "a.wacz:signature",
      "a.waczindexes/index.cdxj",
    ]);
    expect(records["a.wacz:signature"]).toBe(true);
    expect(records["missing.wacz:signature"]).toBeUndefined();
    expect(text).toBe("4 hashes verified");
    expect(await deepText(page)).toContain("Checked 1 of 2 archives; 1 could not be checked.");
  });

  it("取り込みが途中で落ちた WACZ の、照らす手の無い記録は、まだ照らしていない数に入れない（CAPTURE-590）", async () => {
    // broken-pages.wacz は pages.jsonl の行が JSON でなく、datapackage.json を照らし、pages.jsonl と索引の待つ hash を
    // 書いた後に取り込みが落ちる。索引の読みを止め、残る数を決める（a.wacz の索引 1 本だけが、まだ照らしていない物）
    reads.holdIndexes();
    try {
      const { records, text, page } = await openAndRead("/wacz/signed/broken-pages.json", [
        "a.wacz:signature",
        "a.waczdatapackage.json",
        "a.waczpages/pages.jsonl",
        "broken-pages.wacz:signature",
        "broken-pages.waczdatapackage.json",
      ]);
      expect(records).toHaveProperty("broken-pages.wacz:unchecked");
      expect(records["broken-pages.waczpages/pages.jsonl"]).toBeNull();
      expect(text).toBe("5 hashes verified, 1 not checked yet");
      // 取り込みが途中で落ちた WACZ は、署名を照らしていても、照らした側に数えない（CAPTURE-69）
      expect((await deepText(page)).replace(/\s+/g, " ")).toContain(
        "Checked 1 of 2 archives; 1 could not be checked.",
      );
    } finally {
      reads.releaseIndexes();
    }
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

describe("pagesQueryUrl の在る合本（capture-ledger の形）", () => {
  const CRAWL = "00000000-0000-4000-8000-000000000069";
  const URL = "http://capture-fixtures.capture-ledger:8080/plain-html";
  const source = (rev: number) => `/wacz/org/test/crawls/${CRAWL}/r${String(rev)}/replay.json`;
  const sigs = (names: string[]) => names.map((n) => `${n}:signature`);

  /** Archive Info を開く（開くたびに照合の数を読み直す） */
  const showInfo = (page: Page) =>
    page.evaluate(() => {
      const walk = (root: Document | ShadowRoot): boolean => {
        for (const el of root.querySelectorAll("*")) {
          const e = el as unknown as { onShowInfoDialog?: () => void };
          if (typeof e.onShowInfoDialog === "function") {
            e.onShowInfoDialog();
            return true;
          }
          if (el.shadowRoot && walk(el.shadowRoot)) return true;
        }
        return false;
      };
      return walk(document);
    });

  /**
   * 一覧を開き、ページを再生し、`ids` の記録が照らされるまで待ってから Archive Info を開き、Validation の字を返す。
   * 照らすのは、その WACZ の索引を初めて読む時（一覧の絵か再生）
   */
  const replayAndRead = async (rev: number, ids: string[], checked: string) => {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1200, height: 900 });
    await page.goto(`${origin}/?source=${encodeURIComponent(source(rev))}#view=pages`);
    // 一覧の行が出るまで（行の絵が、その WACZ の索引を読む）
    await waitFor(
      async () => ((await deepText(page)).includes("Snapshot after load") ? true : undefined),
      "一覧の行",
    );
    await page.goto(
      `${origin}/?source=${encodeURIComponent(source(rev))}#view=replay&url=${encodeURIComponent(URL)}&ts=20261110190700`,
    );
    const records = await waitFor(
      async () => {
        const r = await verification(page);
        return r && ids.every((id) => typeof r[id] === "boolean") ? r : undefined;
      },
      `照合の記録 ${ids.join(", ")}`,
    );
    const text = await waitFor(async () => {
      await showInfo(page);
      const t = await deepText(page);
      // 読み直しが届くまで、開いた時の数が出ている
      return t.includes(checked) ? t : undefined;
    }, "Archive Info の照らした数");
    return { page, records, text };
  };

  it("署名の正しい 2 本は、ページを読んだ WACZ から照らし、invalid に数えない", async () => {
    const ids = [...sigs(["a.wacz", "b.wacz"]), "a.waczdatapackage.json", "b.waczdatapackage.json"];
    const { records, text } = await replayAndRead(1, ids, "Checked 2 of 2 archives.");
    expect(ids.map((id) => records[id])).toEqual(ids.map(() => true));
    expect(text).not.toMatch(/hashes verified, \d+ invalid/);
    expect(text).toContain("Checked 2 of 2 archives.");
    expect(text).not.toContain("Invalid in:");
  });

  // 合本に無い URL（favicon など）を引くと、上流は全部の WACZ の索引を読み、読んだ WACZ は照らされる。どの WACZ が
  // いつ照らされるかは要求の順で替わるので、数でなく、照らした物の結果と、残りの言い方を見る
  it("壊した WACZ のページを読むと、その WACZ を invalid に数え、名を出す", async () => {
    const { records, text } = await replayAndRead(
      2,
      [...sigs(["tampered.wacz"]), "tampered.waczindexes/index.cdxj"],
      "Invalid in: tampered.wacz",
    );
    expect(records["tampered.wacz:signature"]).toBe(false);
    expect(records["a.wacz:signature"] ?? true).toBe(true);
    expect(text).toMatch(/hashes verified, 1 invalid/);
  });

  it("置き場に無い WACZ が混ざると、照らした 1 本だけを数え、残りを照らせなかったか、後で照らすと言う", async () => {
    // 索引の照らしは署名の後なので、索引の記録も待ち、数の揃った字を待つ
    const { records, text } = await replayAndRead(
      3,
      [...sigs(["a.wacz"]), "a.waczindexes/index.cdxj"],
      "3 hashes verified",
    );
    expect(records["a.wacz:signature"]).toBe(true);
    expect(text).toContain("3 hashes verified");
    expect(text).not.toMatch(/hashes verified, \d+ invalid/);
    expect(text).toMatch(
      /Checked 1 of 2 archives; (1 could not be checked|the other one is checked when a page from it is read)\./,
    );
  });

  it("照らしの読みが落ちた後に索引を読んだ WACZ も、後の照らしで索引まで照らし、まだ照らしていない数を残さない（CAPTURE-590）", async () => {
    // 初めの照らしで datapackage-digest.json が読めないと、索引は待つ hash の無いまま読まれ、indexType が残る。30 秒
    // より後の照らしが索引の待つ hash を書いても、索引はもう読み直されない（loadIndex が indexType で戻る）
    const names = ["a.wacz", "b.wacz"];
    const index = names.map((n) => `${n}indexes/index.cdxj`);
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: 1200, height: 900 });
    const replay = (url: string) =>
      page.goto(
        `${origin}/?source=${encodeURIComponent(source(1))}#view=replay&url=${encodeURIComponent(url)}&ts=20261110190700`,
      );
    reads.failDigests();
    try {
      await replay(URL);
      // ページを再生できた（そのページの WACZ の索引を読んだ）のを待つ
      await waitFor(async () => {
        const frame = page.frames().find((f) => f.url().includes("mp_/"));
        const t = frame ? await frame.evaluate(() => document.body.innerText).catch(() => "") : "";
        return t.includes("ok") ? true : undefined;
      }, "再生したページの字");
      const r = (await verification(page)) ?? {};
      expect(sigs(names).map((id) => r[id])).toEqual([undefined, undefined]);
    } finally {
      reads.passDigests();
    }
    // ページを開き直すたびに、そのページを探す WACZ の索引を引き（lookupUrl → loadIndex）、照らしを読み直す。照らしは
    // 読み損ねから 30 秒あける（合本に無い URL は、索引を引く前に見つからないと答えるので使えない）
    await waitFor(
      async () => {
        await page.reload();
        const r = await verification(page);
        return r && index.every((id) => typeof r[id] === "boolean") ? true : undefined;
      },
      `照合の記録 ${index.join(", ")}`,
      75_000,
    );
    const text = await waitFor(async () => {
      await showInfo(page);
      const t = await deepText(page);
      return t.includes("Checked 2 of 2 archives.") ? t : undefined;
    }, "Archive Info の照らした数");
    expect(text).toContain("6 hashes verified");
    expect(text).not.toContain("not checked yet");
  }, 150_000);

  it("datapackage.json が読めず照らしが落ちても、再生は止まらず、署名は invalid に数える", async () => {
    const { page, records } = await replayAndRead(4, sigs(["broken-package.wacz"]), "2 invalid");
    expect(records["broken-package.wacz:signature"]).toBe(false);
    const body = await waitFor(async () => {
      const frame = page.frames().find((f) => f.url().includes("mp_/"));
      const t = frame ? await frame.evaluate(() => document.body.innerText).catch(() => "") : "";
      return t.trim() !== "" ? t : undefined;
    }, "再生したページの字");
    expect(body).toContain("ok");
  });
});
