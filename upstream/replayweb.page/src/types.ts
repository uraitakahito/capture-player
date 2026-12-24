export type URLResource = {
  mime: string;
  status: string;
  date: Date;
  ts: string;
  url: string;
};

export type Page = {
  id: number;
  title: string;
  text?: string;
  url: string;
  mime: string;
  status: string;
  size: number;

  ts: number;
  timestamp: string;
  date: Date | null;

  favIconUrl?: string;
  waczhash?: string;
  seed?: boolean;
  isSeed?: boolean;
  desc?: string;
};

export type URLTsChange = {
  url?: string;
  ts?: string;
  waczhash?: string;
  currList?: number;
};

export type ItemType = {
  filename?: string;
  sourceUrl: string;
  replayPrefix: string;
  apiPrefix: string;

  /**
   * Archived Item ID
   */
  coll?: string;
  // TODO(emma) is `id` the same as `coll`? should they be merged?
  id?: string;
  name?: string;
  title?: string;
  loadUrl?: string;
  downloadUrl?: string | null;
  desc?: string;
  description?: string;
  resources?: { path: string; name: string }[];
  // capture-player: 2026-11-12 に足した。wabac の src/wacz/browserhive.ts の要約
  browserhive?: {
    profile?: string;
    build?: string;
    browser?: string;
    document?: string;
    snapshots: string[];
    signature?: string;
    viewport?: string;
    complete?: boolean;
    bodyless: number;
    truncated: number;
    unintercepted: number;
    crashed: number;
    examples: string[];
  };
  verify?: {
    numValid?: number;
    numInvalid?: number;
    // capture-player: 2026-11-12 に足した
    numUnsigned?: number;
    // capture-player: 2026-12-25 に足した（まだ照らしていない file の数。CAPTURE-590）
    numPending?: number;
    // capture-player: 2026-12-24 に足した（CAPTURE-69）
    numArchives?: number;
    numArchivesChecked?: number;
    invalidArchives?: string[];
    checkedOnRead?: boolean;
    numArchivesUnchecked?: number;
    // capture-player: 2026-12-25 に足した（CAPTURE-69）
    numMissing?: number;
    // capture-player: 2026-12-25 に足した。包んだ file の中の署名の無い WACZ の数（CAPTURE-69）
    numArchivesUnsigned?: number;
    numArchivesSigned?: number;
    missingArchives?: string[];
    signatureValid?: boolean;
    signerVerified?: boolean;
    // capture-player: 2026-12-25 に足した（元の WACZ を包んだ 1 つの file。CAPTURE-33）
    wrappedPackage?: boolean;
    numArchivesValid?: number;
    innerSigners?: string[];
    outerSignature?: "none" | "valid" | "invalid" | "unknown";
    domain?: string;
    certFingerprint?: string;
    datapackageHash?: string;
    publicKey?: string;
    software?: string;
  };
  onDemand?: boolean;
  pages: Page[];
  curatedPages: (Page & { list: string })[];
  lists: Page[];
  ctime?: string;
  totalSize?: unknown;
  size?: number | string;
  canQueryPages?: boolean;
  pageCount?: number;
};

export type FavIconEventDetail = {
  icons: {
    rel: string;
    href: string;
  }[];
};

// capture-player: 2026-11-14 に足した（CAPTURE-378）。再生の一番上の文書が送る、乱数の記録の数。
// recorded は選んだ文書の行の draw の数、returned は記録した値を返した呼び出し、fallback は返さなかった呼び出し
export type RandomCounts = {
  recorded: number;
  returned: number;
  fallback: number;
};

// capture-player: 2026-11-15 に足した（CAPTURE-147）。BrowserHive の写しの文書が数えた、スクリプトが足した要素
// （[data-capture-script]）の数。再生の中の文書（枠の中の子の写しも）の数を足した物。byId は属性の値ごと
export type ScriptMarks = {
  count: number;
  byId: Map<string, number>;
};

// capture-player: 2026-11-14 に足した（CAPTURE-422）。再生する文書の撮った時の窓（CSS の px）と DPR。
// dpr はその文書の値、dprs は取り込みが読み込んだ DPR の全部（順のまま）
export type CaptureEnvInfo = {
  width: number;
  height: number;
  dpr: number;
  dprs: number[];
};
