import { describe, expect, it } from "vitest";
import { ACCEPTED, judge, type Accepted } from "../scripts/audit-upstream.mjs";

// yarn 4.17.1 の `yarn npm audit --recursive --environment production --no-deprecations --json` が
// 出した行 (2026-12-23)。勧告 1 つが 1 行。
const advisory = (name: string, ghsa: string, versions: string[], dependents: string[]): string =>
  JSON.stringify({
    value: name,
    children: {
      ID: 1253088,
      Issue: "…",
      URL: `https://github.com/advisories/${ghsa}`,
      Severity: "moderate",
      "Vulnerable Versions": ">=7.0.0 <7.8.6",
      "Tree Versions": versions,
      Dependents: dependents,
    },
  });
const SEMVER = advisory("semver", "GHSA-rfgr-cjwv-66j6", ["7.7.4"], ["electron-updater@npm:6.8.9"]);
const PARSE5 = advisory(
  "parse5",
  "GHSA-wp8c-jm64-5g84",
  ["7.1.2"],
  ["parse5-html-rewriting-stream@npm:7.0.0"],
);

const DIR = "upstream/replayweb.page";
const accepted: Accepted[] = [
  {
    dir: DIR,
    ghsa: "GHSA-rfgr-cjwv-66j6",
    name: "semver",
    versions: ["7.7.4"],
    via: ["electron-updater"],
    why: "試験の除外",
    until: "試験の除外",
  },
];
const found = (...lines: string[]) => ({ status: 1, stdout: `${lines.join("\n")}\n`, stderr: "" });
const clean = { status: 0, stdout: "", stderr: "" };

describe("upstream/ の audit の判じ方", () => {
  it("勧告が無ければ通る", () => {
    expect(judge(DIR, clean, []).problems).toEqual([]);
  });

  it("除外に在る勧告だけなら通り、除外した事を出す", () => {
    const result = judge(DIR, found(SEMVER), accepted);
    expect(result.problems).toEqual([]);
    expect(result.lines.join("\n")).toContain("除外  upstream/replayweb.page: semver 7.7.4");
  });

  it("除外に無い勧告は誤り", () => {
    const result = judge(DIR, found(SEMVER, PARSE5), accepted);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("parse5 7.1.2 (GHSA-wp8c-jm64-5g84");
  });

  it("除外は directory ごと。別の directory の除外は効かない", () => {
    expect(judge("upstream/wabac.js", found(SEMVER), accepted).problems).toHaveLength(1);
  });

  it("同じ勧告でも、除外に無い版が出たら誤り", () => {
    const both = advisory(
      "semver",
      "GHSA-rfgr-cjwv-66j6",
      ["7.7.4", "7.8.5"],
      ["electron-updater@npm:6.8.9"],
    );
    const result = judge(DIR, found(both), accepted);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("7.8.5 が届くか");
  });

  it("同じ勧告と版でも、除外に無い親が引いていたら誤り", () => {
    const other = advisory(
      "semver",
      "GHSA-rfgr-cjwv-66j6",
      ["7.7.4"],
      ["electron-updater@npm:6.8.9", "@webrecorder/wabac@portal:../wabac.js"],
    );
    const result = judge(DIR, found(other), accepted);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("@webrecorder/wabac の下の物が届くか");
  });

  it("もう出ない除外は誤り", () => {
    const result = judge(DIR, clean, accepted);
    expect(result.problems).toEqual([
      "upstream/replayweb.page: semver (GHSA-rfgr-cjwv-66j6) は、もう出ない。ACCEPTED から消すこと",
    ]);
  });

  it("yarn が勧告を返さずに落ちたら誤り (勧告なしと読まない)", () => {
    const refused = {
      status: 1,
      stdout: "➤ YN0001: RequestError: connect ECONNREFUSED 127.0.0.1:9\n",
      stderr: "",
    };
    expect(judge(DIR, refused, []).problems[0]).toContain("yarn の audit を読めなかった");
    expect(judge(DIR, { status: 1, stdout: "", stderr: "" }, []).problems).toHaveLength(1);
  });

  it("yarn を起こせなかった時・知らない終了コード・読めない行は誤り", () => {
    const gone = { status: null, stdout: "", stderr: "", error: "spawnSync corepack ENOENT" };
    expect(judge(DIR, gone, []).problems[0]).toContain("ENOENT");
    expect(judge(DIR, { status: 2, stdout: "", stderr: "" }, []).problems).toHaveLength(1);
    expect(
      judge(DIR, found(SEMVER, '{"value":"x","children":{}}'), accepted).problems,
    ).toHaveLength(1);
    expect(
      judge(DIR, { status: 0, stdout: `${SEMVER}\n`, stderr: "" }, accepted).problems,
    ).toHaveLength(1);
  });

  it("除外の 1 つずつに、親・訳・外す条件が書いてある", () => {
    for (const entry of ACCEPTED) {
      expect(entry.versions.length, entry.name).toBeGreaterThan(0);
      expect(entry.via.length, entry.name).toBeGreaterThan(0);
      expect(entry.why.length, entry.name).toBeGreaterThan(20);
      expect(entry.until.length, entry.name).toBeGreaterThan(20);
    }
  });
});
