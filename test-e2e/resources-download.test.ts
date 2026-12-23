// Resources の「Download Resource」を押して、記録が落ちるか・画面が残るか・外へ出ないかを見る（CAPTURE-24）。
// 見本は test-e2e/fixtures/README.md の「Resources の Download」。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import type { Browser, CDPSession, Page } from "puppeteer-core";

import type { RunningViewer } from "../src/run.js";
import { launch, startFixtures, startViewer, waitFor } from "./helpers.js";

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

interface Opened {
  page: Page;
  cdp: CDPSession;
  dir: string;
  /** ページが出した要求の URL（ビューアの origin・見本の配信の外へ出た物を数える） */
  requests: string[];
  done: Promise<{ name: string; bytes: Buffer }>;
}

/** 新しい profile で見本を Resources の画面で開き、落ちた物を一時の folder に受ける */
const open = async (name: string, pageUrl: string): Promise<Opened> => {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  // 欄の終わりの行は、scrollIntoView でも窓の下に隠れたまま残ることがある（欄が窓より高い）。行がみな入る高さにする
  await page.setViewport({ width: 1400, height: 2600 });
  const dir = mkdtempSync(join(tmpdir(), "cp-dl-"));
  const cdp = await browser.target().createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: dir,
    browserContextId: context.id,
    eventsEnabled: true,
  });
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  // Browser の出来事は、ほかの context の download の物も届く。このページの主の frame が始めた download（guid）だけを見る
  const frameId = (page.mainFrame() as unknown as { _id: string })._id;
  const done = new Promise<{ name: string; bytes: Buffer }>((ok, ng) => {
    let guid = "";
    let suggested = "";
    cdp.on(
      "Browser.downloadWillBegin",
      (e: { guid: string; frameId: string; suggestedFilename: string }) => {
        if (e.frameId !== frameId) return;
        guid = e.guid;
        suggested = e.suggestedFilename;
      },
    );
    cdp.on("Browser.downloadProgress", (e: { guid: string; state: string }) => {
      if (e.guid !== guid) return;
      if (e.state === "completed") {
        const file = readdirSync(dir).find((f) => !f.endsWith(".crdownload"));
        if (file === undefined) ng(new Error("落ちた file が無い"));
        else ok({ name: suggested, bytes: readFileSync(join(dir, file)) });
      } else if (e.state === "canceled") ng(new Error("download が取り消された"));
    });
  });
  // ページの一覧の横に Resources の欄を出す（item.ts は localStorage の pages:showSidebar を見る）
  await page.goto(`${origin}/404-for-storage`);
  await page.evaluate(() => localStorage.setItem("pages:showSidebar", "1"));
  await page.goto(
    `${origin}/?source=${encodeURIComponent(`${base}/${name}.wacz`)}` +
      `#view=resources&url=${encodeURIComponent(pageUrl)}`,
  );
  return { page, cdp, dir, requests, done };
};

/** Resources の欄の、記録の URL が url の行のアイコンの真ん中（無ければ undefined） */
const findRow = (page: Page, url: string) =>
  page.evaluate((target: string) => {
    const deep = (root: Document | ShadowRoot, out: HTMLAnchorElement[] = []) => {
      root.querySelectorAll<HTMLAnchorElement>("a.dl-button").forEach((a) => out.push(a));
      root.querySelectorAll("*").forEach((e) => {
        if (e.shadowRoot) deep(e.shadowRoot, out);
      });
      return out;
    };
    const a = deep(document).find((x) => x.href.endsWith(`dl_/${target}`));
    if (a === undefined) return undefined;
    a.scrollIntoView({ block: "center" });
    const r = a.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, url);

/**
 * Resources の欄の、記録の URL が url の行のアイコンを、本物のマウスで押す。初めて開いた WACZ では、索引を読み終える
 * 前に欄が問い合わせて「0 results」のまま残ることがある（上流の url-resources.ts は読み終えても問い直さない）ので、
 * 行が出なければページを読み直す（索引は IndexedDB に残るので、2 度目は出る）。
 */
const press = async (page: Page, url: string): Promise<void> => {
  let point: { x: number; y: number } | undefined;
  for (let round = 0; round < 3 && point === undefined; round++) {
    if (round > 0) await page.reload();
    point = await waitFor(() => findRow(page, url), `Resources の行 ${url}`, 10_000).catch(
      () => undefined,
    );
  }
  if (point === undefined) throw new Error(`Resources の行が出ない: ${url}`);
  // scrollIntoView の後の位置で押す
  await new Promise((r) => setTimeout(r, 300));
  point = (await findRow(page, url)) ?? point;
  await page.mouse.click(point.x, point.y);
};

/** 押した後、ページがビューアのまま（Resources の画面）か */
const stillViewer = async (page: Page): Promise<boolean> => {
  await new Promise((r) => setTimeout(r, 1500));
  return (
    page.url().startsWith(`${origin}/?source=`) && (await page.title()).includes("capture-player")
  );
};

const close = async (o: Opened): Promise<void> => {
  await o.cdp.detach();
  await o.page.browserContext().close();
  rmSync(o.dir, { recursive: true, force: true });
};

const FIXTURE = "http://fixture.test";

describe("Resources の Download", () => {
  it("Download を押すと、記録の本文が落ちて、画面は残る", async () => {
    const o = await open("download", `${FIXTURE}/`);
    await press(o.page, `${FIXTURE}/file.txt`);
    const got = await o.done;
    expect(got.name).toBe("file.txt");
    expect(got.bytes.toString("utf8")).toBe("hello download\n");
    expect(await stillViewer(o.page)).toBe(true);
    await close(o);
  });

  it("転送の行を押すと、記録の中の転送の先が落ちる", async () => {
    const o = await open("download", `${FIXTURE}/`);
    await press(o.page, `${FIXTURE}/redirect`);
    const got = await o.done;
    expect(got.bytes.toString("utf8")).toBe("hello download\n");
    expect(await stillViewer(o.page)).toBe(true);
    await close(o);
  });

  it("転送の先が記録に無い行を押しても、外へ 1 本も出ず、訳の字の file が落ちる", async () => {
    const o = await open("download", `${FIXTURE}/`);
    await press(o.page, `${FIXTURE}/outside`);
    const got = await o.done;
    expect(got.name).toBe("outside.not-in-archive.txt");
    expect(got.bytes.toString("utf8")).toContain("It is not part of the archive.");
    expect(await stillViewer(o.page)).toBe(true);
    expect(o.requests.filter((u) => u.includes("outside.invalid"))).toEqual([]);
    await close(o);
  });

  it("輪になった転送の行を押しても、画面は残り、訳の字の file が落ちる", async () => {
    for (const row of ["loop", "loop-a"]) {
      const o = await open("download", `${FIXTURE}/`);
      await press(o.page, `${FIXTURE}/${row}`);
      const got = await waitForWithin(o.done, 10_000, `輪 ${row}`);
      expect(got.name).toBe(`${row}.not-in-archive.txt`);
      expect(got.bytes.toString("utf8")).toContain("It is not part of the archive.");
      expect(await stillViewer(o.page)).toBe(true);
      await close(o);
    }
  });

  it("記録された 404・500 の行を押すと、本文が status の付いた名（拡張子の前）で落ちる", async () => {
    for (const [row, name, text] of [
      ["missing", "missing.status-404.html", "archived 404"],
      ["missing.js", "missing.status-500.js", "archived 500"],
    ] as const) {
      const o = await open("download", `${FIXTURE}/`);
      await press(o.page, `${FIXTURE}/${row}`);
      const got = await o.done;
      expect(got.name).toBe(name);
      expect(got.bytes.toString("utf8")).toContain(text);
      expect(await stillViewer(o.page)).toBe(true);
      await close(o);
    }
  });

  it("本文を残さなかった行を押しても、知らせのページへ移らず、訳の字の file が落ちる", async () => {
    const url = "http://capture-fixtures-2-a.browserhive:8080/redirect-target";
    const o = await open("truncated-document", url);
    await press(o.page, url);
    const got = await o.done;
    expect(got.name).toBe("redirect-target.not-in-archive.txt");
    expect(got.bytes.toString("utf8")).toContain("did not keep the body");
    expect(await stillViewer(o.page)).toBe(true);
    await close(o);
  });
});

/** p が ms の内に決まらなければ落とす（輪で止まらない時に、試験の時間切れより先に赤にする） */
const waitForWithin = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, ng) =>
      setTimeout(() => {
        ng(new Error(`${String(ms)} ms の内に決まらなかった: ${what}`));
      }, ms),
    ),
  ]);
