// upstream/ の audit の決まり: 見る directory・除外の表・判じ方。scripts/audit-upstream.mjs が読む。
// 入口の script と分けてあるのは、試験 (test/audit-upstream.test.ts) が、audit を流さずに判じ方だけを
// 読めるようにするため。入口の側は、いつも audit を流す (「起こされたか」を見分けない。見分けを誤ると、
// 何も流さずに 0 で終わる)。
//
// - 直せず、配る物に届かない勧告だけを、下の ACCEPTED に置く。**足すなら、なぜ・いつ外すかを一緒に書くこと**
//   (pnpm-workspace.yaml の auditConfig と同じ決まり)。直せる物は、置かずに直す
//   (lockfile の中のバージョンで足りるなら `corepack yarn dedupe <名>`)。
// - 除外は、勧告 (GHSA)・package・バージョン・引いている親の 4 つが、報告と同じ時だけ効く。報告のバージョン・親が
//   表より多くても少なくても誤りにする。多ければ、同じ名の配る側のバージョンを隠しかねない。少なければ、
//   もう無いバージョン・親が表に残る。
// - ACCEPTED に在るのに、もう出ない勧告も誤りにする。除外の訳は「このバージョンが、この親の下に在る」ことなので、
//   出なくなった除外を残すと、後で同じ勧告が別の所に出た時に、確かめずに隠してしまう。
// - yarn が勧告の報告を返さずに終わった時・出力を読めなかった時は、誤りにする (「勧告なし」と読まない)。
//   通信の失敗を緑と読むと、見張りが黙って止まる。この repo の Dependabot security updates は無効にしてある
//   ので (2026-12-23。訳は docs サイトの Following upstream)、upstream/ の勧告を赤にするのは、この検査だけ。

/** 見る directory (それぞれが yarn.lock を持つ) */
export const DIRS = ["upstream/wabac.js", "upstream/replayweb.page"];

/**
 * 直せず、配る物に届かないと確かめた勧告。
 * @type {import("./audit-upstream-rules.d.mts").Accepted[]}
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
      "electron-updater が semver ^7.8.6 に届くバージョンを出し、上流の取り込みで lockfile がそれに上がった時 " +
      "(その時は、この検査が「もう出ない」と言う)。",
  },
];

const GHSA = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/;
// "electron-updater@npm:6.8.9"・"@scope/name@npm:1.0.0" の名
const nameOf = (descriptor) => /^(@?[^@]+)@/.exec(descriptor)?.[1] ?? descriptor;
const isStrings = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const sameSet = (left, right) => {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((item) => b.has(item));
};

/**
 * yarn npm audit --json の 1 回の結果を、除外の表と照らす。
 * yarn は、勧告が無ければ何も出さずに 0、在れば 1 行に 1 つの JSON を出して 1 で終わる。
 * @param {string} dir
 * @param {import("./audit-upstream-rules.d.mts").AuditRun} run
 * @param {import("./audit-upstream-rules.d.mts").Accepted[]} acceptedAll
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
    // 報告のバージョン・親が、表と同じ集まりか (多くても少なくても誤り)
    if (!sameSet(advisory.versions, entry.versions)) {
      problems.push(
        `${label}: 除外に在るバージョンは ${entry.versions.join("・")}。違うバージョンが届くかを確かめ、表を合わせること`,
      );
    } else if (!sameSet(advisory.parents, entry.via)) {
      problems.push(
        `${label}: 引いている親は ${advisory.parents.join("・")}、除外に在る親は ${entry.via.join("・")}。` +
          "違う親の下の物が届くかを確かめ、表を合わせること",
      );
    } else {
      lines.push(`除外  ${label}`);
    }
  }
  for (const entry of accepted) {
    if (!used.has(entry)) {
      problems.push(`${dir}: ${entry.name} (${entry.ghsa}) は、もう出ない。ACCEPTED から消すこと`);
    }
  }
  lines.push(`見た  ${dir}: 勧告 ${reported.length} 件`);
  return { lines, problems };
}
