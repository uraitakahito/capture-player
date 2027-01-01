// scripts/audit-upstream-rules.mjs の型 (test/audit-upstream.test.ts が読む)。

/** 直せず、配る物に届かないと確かめた勧告 1 つ */
export interface Accepted {
  /** upstream/ の下の directory */
  dir: string;
  ghsa: string;
  /** package の名 */
  name: string;
  /** 届かないと確かめたバージョン (報告の Tree Versions と同じ集まり) */
  versions: string[];
  /** そのバージョンを引いている親 (報告の Dependents の名と同じ集まり) */
  via: string[];
  /** なぜ直せず、届かないか */
  why: string;
  /** いつ外すか */
  until: string;
}

/** yarn npm audit --json の 1 回の結果 */
export interface AuditRun {
  status: number | null;
  stdout: string;
  stderr: string;
  /** yarn を起こせなかった時の文 */
  error?: string | undefined;
}

export const DIRS: string[];
export const ACCEPTED: Accepted[];
export function judge(
  dir: string,
  run: AuditRun,
  accepted: Accepted[],
): { lines: string[]; problems: string[] };
