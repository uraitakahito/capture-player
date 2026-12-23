// upstream/ の 2 つの yarn.lock を、既知の勧告と照らす。.github/workflows/audit.yml が、PR・main の push・
// 毎日に流す。手元では `node scripts/audit-upstream.mjs` (corepack が要る。install は要らない)。
//
// - 見るのは実行時の依存 (それぞれの package.json の dependencies から届く物) だけ。配るビューア
//   (ui.js・sw.js) に入りうるのは、この中の物だけなので (build・試験の道具は devDependencies)。
//   この前提は「束に入る物が、みな dependencies に載っている」時だけ成り立つ。上流を取り込む時に確かめる
//   (docs サイトの Following upstream)。
// - 実行時の依存は、配る物より広い。Electron 版 (配っていない) の electron-updater の下の物も入る。
//   そこに出て、直せず、配る物に届かない勧告だけを、下の ACCEPTED に置く。**足すなら、なぜ・いつ外すかを
//   一緒に書くこと** (pnpm-workspace.yaml の auditConfig と同じ決まり)。直せる物は、置かずに直す
//   (lockfile の中の版で足りるなら `corepack yarn dedupe <名>`)。
// - 除外は yarn の旗 (--ignore・--exclude) でなく、ここで照らす。--ignore は npm の勧告の番号しか受けず
//   (GHSA では外れない。番号は勧告が直されると変わる)、--exclude は package の名ごと外すので、同じ名の
//   配る側の版も見えなくなる。ここでは、勧告 (GHSA)・package・版・引いている親の 4 つが合う物だけを外す。
// - ACCEPTED に在るのに、もう出ない勧告も誤りにする。除外の訳は「この版が、この親の下に在る」ことなので、
//   出なくなった除外を残すと、後で同じ勧告が別の所に出た時に、確かめずに隠してしまう。
// - yarn が勧告の報告を返さずに終わった時・出力を読めなかった時は、誤りにする (「勧告なし」と読まない)。
//   通信の失敗を緑と読むと、見張りが黙って止まる。
// - 非推奨 (deprecated) の知らせは見ない (--no-deprecations)。見るのは勧告だけ。
//
// 判じる所 (judge) の試験は test/audit-upstream.test.ts。
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["upstream/wabac.js", "upstream/replayweb.page"];

/**
 * 直せず、配る物に届かないと確かめた勧告。
 * @type {import("./audit-upstream.d.mts").Accepted[]}
 */
export const ACCEPTED = [
  {
    dir: "upstream/replayweb.page",
    ghsa: "GHSA-rfgr-cjwv-66j6",
    name: "semver",
    versions: ["7.7.4"],
    via: ["electron-updater"],
    why:
      "electron-updater 6.8.9 が semver ~7.7.3 に留めていて、直った 7.8.6 に届かない。electron-updater を" +
      "読み込むのは src/electron-replay-app.ts (Electron 版の main) だけで、capture-player は browser の束 " +
      "(webpack.capture-player.cjs の ui.js) しか build しない。",
    until:
      "electron-updater が semver ^7.8.6 に届く版を出し、上流の取り込みで lockfile がそれに上がった時 " +
      "(その時は、この検査が「もう出ない」と言う)。",
  },
];

const GHSA = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/;
// "electron-updater@npm:6.8.9"・"@scope/name@npm:1.0.0" の名
const nameOf = (descriptor) => /^(@?[^@]+)@/.exec(descriptor)?.[1] ?? descriptor;
const isStrings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * yarn npm audit --json の 1 回の結果を、除外の表と照らす。
 * yarn は、勧告が無ければ何も出さずに 0、在れば 1 行に 1 つの JSON を出して 1 で終わる。
 * @param {string} dir
 * @param {{status: number | null, stdout: string, stderr: string, error?: string}} run
 * @param {import("./audit-upstream.d.mts").Accepted[]} acceptedAll
 * @returns {{lines: string[], problems: string[]}}
 */
export function judge(dir, run, acceptedAll) {
  const lines = [];
  const problems = [];
  const reported = [];
  let unreadable = run.error !== undefined || (run.status !== 0 && run.status !== 1);
  for (const line of run.stdout.split("\n").filter((text) => text.trim() !== "")) {
    try {
      const { value, children } = JSON.parse(line);
      const ghsa = GHSA.exec(children.URL)?.[0];
      if (
        typeof value !== "string" ||
        ghsa === undefined ||
        !isStrings(children["Tree Versions"]) ||
        !isStrings(children.Dependents)
      ) {
        unreadable = true;
        continue;
      }
      reported.push({
        name: value,
        ghsa,
        versions: children["Tree Versions"],
        parents: children.Dependents.map(nameOf),
        severity: String(children.Severity),
      });
    } catch {
      unreadable = true;
    }
  }
  if (
    unreadable ||
    (run.status === 1 && reported.length === 0) ||
    (run.status === 0 && reported.length > 0)
  ) {
    const said = `${run.error ?? ""} ${run.stderr} ${run.stdout}`.trim().slice(0, 400);
    problems.push(
      `${dir}: yarn の audit を読めなかった (終了コード ${run.status ?? "無し"})。${said}`,
    );
    return { lines, problems };
  }

  const accepted = acceptedAll.filter((entry) => entry.dir === dir);
  const used = new Set();
  for (const advisory of reported) {
    const label = `${dir}: ${advisory.name} ${advisory.versions.join("・")} (${advisory.ghsa}・${advisory.severity})`;
    const entry = accepted.find(
      (item) => item.ghsa === advisory.ghsa && item.name === advisory.name,
    );
    if (entry === undefined) {
      problems.push(`${label}: 直すか、届かないと確かめて ACCEPTED に訳と外す条件を書くこと`);
      continue;
    }
    used.add(entry);
    const versions = advisory.versions.filter((version) => !entry.versions.includes(version));
    const parents = advisory.parents.filter((parent) => !entry.via.includes(parent));
    if (versions.length > 0) {
      problems.push(
        `${label}: 除外に在る版は ${entry.versions.join("・")} だけ。${versions.join("・")} が届くかを確かめること`,
      );
    } else if (parents.length > 0) {
      problems.push(
        `${label}: 除外に在る親は ${entry.via.join("・")} だけ。${parents.join("・")} の下の物が届くかを確かめること`,
      );
    } else {
      lines.push(`除外  ${label}`);
    }
  }
  for (const entry of accepted) {
    if (!used.has(entry))
      problems.push(`${dir}: ${entry.name} (${entry.ghsa}) は、もう出ない。ACCEPTED から消すこと`);
  }
  lines.push(`見た  ${dir}: 勧告 ${reported.length} 件`);
  return { lines, problems };
}

function main() {
  const problems = [];
  for (const dir of DIRS) {
    const run = spawnSync(
      "corepack",
      [
        "yarn",
        "npm",
        "audit",
        "--recursive",
        "--environment",
        "production",
        "--no-deprecations",
        "--json",
      ],
      {
        cwd: resolve(root, dir),
        encoding: "utf8",
        env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" },
      },
    );
    const result = judge(
      dir,
      {
        status: run.status,
        stdout: run.stdout ?? "",
        stderr: run.stderr ?? "",
        error: run.error?.message,
      },
      ACCEPTED,
    );
    for (const line of result.lines) console.log(line);
    problems.push(...result.problems);
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`audit-upstream: ${problem}`);
    process.exit(1);
  }
  console.log("audit-upstream: 実行時の依存に、除外の外の勧告は無い");
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
