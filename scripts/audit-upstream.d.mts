// scripts/audit-upstream.mjs の型 (test/audit-upstream.test.ts が読む)。

/** 直せず、配る物に届かないと確かめた勧告 1 つ */
export interface Accepted {
  /** upstream/ の下の directory */
  dir: string;
  ghsa: string;
  /** package の名 */
  name: string;
  /** 届かないと確かめた版 */
  versions: string[];
  /** その版を引いている親 (yarn の報告の Dependents の名) */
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

export const ACCEPTED: Accepted[];
export function judge(
  dir: string,
  run: AuditRun,
  accepted: Accepted[],
): { lines: string[]; problems: string[] };
