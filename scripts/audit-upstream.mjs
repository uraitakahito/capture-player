// upstream/ の 2 つの yarn.lock を、既知の勧告と照らす。.github/workflows/audit.yml が、PR・main の push・
// 毎日に流す。手元では `node scripts/audit-upstream.mjs` (corepack が要る。install は要らない)。
//
// - 見るのは実行時の依存 (それぞれの package.json の dependencies から届く物) だけ。配るビューア
//   (ui.js・sw.js) に入りうるのは、この中の物だけなので (build・試験の道具は devDependencies)。
//   この前提は「束に入る物が、みな dependencies に載っている」時だけ成り立つ。上流を取り込む時に確かめる
//   (docs サイトの Following upstream)。
// - 実行時の依存は、配る物より広い。Electron 版 (配っていない) の electron-updater の下の物も入る。
//   そこに出て、直せず、配る物に届かない勧告は、scripts/audit-upstream-rules.mjs の除外の表に置く。
//   判じ方も、その file に在る (試験は test/audit-upstream.test.ts)。
// - 除外は yarn の旗 (--ignore・--exclude) でなく、除外の表で照らす。--ignore は npm の勧告の番号しか
//   受けず (GHSA では外れない。番号は勧告が直されると変わる)、--exclude は package の名ごと外すので、
//   同じ名の配る側のバージョンも見えなくなる。
// - 非推奨 (deprecated) の知らせは見ない (--no-deprecations)。見るのは勧告だけ。
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ACCEPTED, DIRS, judge } from "./audit-upstream-rules.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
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
