import {
  type LoadRecordFromSourceType,
  OnDemandPayloadArchiveDB,
} from "../remotearchivedb";
import { SingleRecordWARCLoader } from "../warcloader";
import { CDXLoader, CDX_COOKIE } from "../cdxloader";
import {
  AccessDeniedError,
  digestMessage,
  handleAuthNeeded,
  tsToDate,
  getTS,
  sleep,
  DeleteExpiredError,
  RangeError,
} from "../utils";
import { type AsyncIterReader, getSurt } from "warcio";
import { LiveProxy } from "../liveproxy";

import { type IDBPTransaction, type IDBPDatabase } from "idb";

import {
  INDEX_CDX,
  INDEX_IDX,
  INDEX_NOT_LOADED,
  type IndexType,
  NO_LOAD_WACZ,
  WACZFile,
  type WACZFileInitOptions,
  type WACZFileOptions,
  type WACZLoadSource,
  WACZ_LEAF,
  // capture-player: 2026-12-24 に足した（getVerifyInfo。CAPTURE-69）
  MULTI_WACZ,
} from "./waczfile";
import { type ADBOpts, type ADBType } from "../archivedb";
import { EXTRA_PAGES_JSON, WACZImporter } from "./waczimporter";
import {
  type BaseLoader,
  type BlockLoaderOpts,
  createLoader,
} from "../blockloaders";
import { type ArchiveResponse } from "../response";
import { type ArchiveRequest } from "../request";
import { type LoadWACZEntry } from "./ziprangereader";
import {
  type WACZPageEntry,
  type MultiWACZJsonSpec,
  type PageEntry,
  type RemoteResourceEntry,
  type WACZCollConfig,
} from "../types";

const MAX_BLOCKS = 6;

const MAX_FILE_LOAD_RETRIES = 3;

const MAX_ITER_DEPEND_FILES = 12;

const IS_SURT = /^([\w-]+,)*[\w-]+(:\d+)?,?\)\//;

export type IDXLine = {
  waczname: string;
  prefix: string;
  filename: string;
  offset: number;
  length: number;
  digest?: string;
  loaded: boolean;
};

interface MDBType extends ADBType {
  ziplines: {
    key: [string, string];
    value: unknown;
  };
  waczfiles: {
    key: string;
    value: unknown;
  };
  verification: {
    key: string;
    value: unknown;
  };
}

// ==========================================================================
export class MultiWACZ
  extends OnDemandPayloadArchiveDB
  implements WACZLoadSource
{
  config: WACZCollConfig;
  waczfiles: Record<string, WACZFile>;
  waczNameForHash: Record<string, string>;
  ziploadercache: Record<string, Promise<void>>;
  updating: Promise<void> | null;
  rootSourceType: "wacz" | "json";
  sourceLoader: BaseLoader | undefined;
  externalSource: LiveProxy | null;
  textIndex: string;
  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fuzzyUrlRules: { match: RegExp; replace: any }[];

  pagesQueryUrl = "";
  referrerMap = new Map<string, string>();
  notAPage = new Set<string>();

  maxFallbackLookups = 3;

  totalPages?: number = undefined;

  preloadResources: string[] = [];
  seedPageWACZs: Map<string, Set<string>> = new Map<string, Set<string>>();

  constructor(
    config: WACZCollConfig,
    sourceLoader: BaseLoader,
    rootSourceType: "wacz" | "json" = "wacz",
  ) {
    super(config.dbname, config.noCache);

    this.config = config;

    this.waczfiles = {};
    this.waczNameForHash = {};
    this.ziploadercache = {};

    this.updating = null;

    this.rootSourceType = rootSourceType;

    this.sourceLoader = sourceLoader;

    this.externalSource = null;
    this.fuzzyUrlRules = [];

    this.textIndex = config.metadata?.textIndex || EXTRA_PAGES_JSON;

    if (config.extraConfig) {
      this.initConfig(config.extraConfig);
    }

    if (config.metadata) {
      this.pagesQueryUrl = config.metadata.pagesQueryUrl || "";

      if (config.metadata.preloadResources?.length) {
        for (const { name } of config.metadata.preloadResources) {
          this.preloadResources.push(name);
        }
      }

      if (typeof config.metadata.totalPages === "number") {
        this.totalPages = config.metadata.totalPages;
      }
    }
  }

  initConfig(extraConfig: NonNullable<WACZCollConfig["extraConfig"]>) {
    if (extraConfig.decodeResponses !== undefined) {
      this.config.decode = !!extraConfig.decodeResponses;
    }
    if (extraConfig.hostProxy) {
      this.externalSource = new LiveProxy(extraConfig, { hostProxyOnly: true });
    }
    if (extraConfig.fuzzy) {
      for (const [matchStr, replace] of extraConfig.fuzzy) {
        const match = new RegExp(matchStr);
        this.fuzzyUrlRules.push({ match, replace });
      }
    }
    if (extraConfig.textIndex) {
      this.textIndex = extraConfig.textIndex;
    }
  }

  updateHeaders(headers: Record<string, string>) {
    if (this.sourceLoader) {
      this.sourceLoader.headers = headers;
    }

    void this.checkUpdates().catch(() =>
      console.warn("Error updating JSON even after auth update"),
    );
  }

  // @ts-expect-error [TODO @emma-sg] - TS2416 - Property '_initDB' in type 'MultiWACZ' is not assignable to the same property in base type 'RemoteSourceArchiveDB'.
  override _initDB(
    db: IDBPDatabase<MDBType>,
    oldV: number,
    newV: number,
    tx: IDBPTransaction<
      MDBType,
      (keyof MDBType)[],
      "readwrite" | "versionchange"
    >,
  ) {
    // @ts-expect-error [TODO @emma-sg] - TS2345 - Argument of type 'IDBPDatabase<MDBType>' is not assignable to parameter of type 'IDBPDatabase<DBType>'.
    super._initDB(db, oldV, newV, tx);

    if (!oldV) {
      db.createObjectStore("ziplines", { keyPath: ["waczname", "prefix"] });

      db.createObjectStore("waczfiles", { keyPath: "waczname" });

      db.createObjectStore("verification", { keyPath: "id" });
    }

    if (oldV === 2) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.convertV2WACZDB(db, tx);
    }

    if (oldV === 3) {
      db.createObjectStore("verification", { keyPath: "id" });
    }
  }

  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async convertV2WACZDB(db: any, tx: any) {
    try {
      const ziplines = await tx.objectStore("ziplines").getAll();
      const entries = await tx.objectStore("zipEntries").getAll();

      db.deleteObjectStore("ziplines");

      db.deleteObjectStore("zipEntries");

      db.createObjectStore("ziplines", { keyPath: ["waczname", "prefix"] });

      db.createObjectStore("waczfiles", { keyPath: "waczname" });

      db.createObjectStore("verification", { keyPath: "id" });

      const waczname = this.config.loadUrl;

      for (const line of ziplines) {
        line.waczname = waczname;
        tx.objectStore("ziplines").put(line);
      }

      const indexType = ziplines.length > 0 ? INDEX_IDX : INDEX_CDX;
      const hash = await this.computeFileHash(waczname, "");
      const filedata = new WACZFile({
        waczname,
        hash,
        path: waczname,
        entries,
        indexType,
      });

      tx.objectStore("waczfiles").put(filedata.serialize());

      await tx.done;
    } catch (e) {
      console.warn(e);
    }
  }

  addWACZFile(file: WACZFileOptions) {
    const waczfile = new WACZFile(file);
    this.waczfiles[file.waczname] = waczfile;
    this.waczNameForHash[file.hash] = file.waczname;
    return waczfile;
  }

  override async init() {
    await super.init();

    // @ts-expect-error [TODO] - TS2345 - Argument of type '"waczfiles"' is not assignable to parameter of type 'StoreNames<DBType>'.
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    const fileDatas = (await this.db!.getAll("waczfiles")) || [];

    for (const file of fileDatas) {
      // @ts-expect-error [TODO] - TS2345 - Argument of type '{ parent: this; } | { parent: this; url: string; ts: number; digest?: string | null | undefined; status?: number | undefined; mime?: string | undefined; respHeaders?: Record<string, string> | null | undefined; ... 15 more ...; "req.http:cookie"?: string | undefined; } | ... 4 more ... | { ...; }' is not assignable to parameter of type 'WACZFileOptions'.
      this.addWACZFile({ ...file, parent: this });
    }

    for (const [key, value] of Object.entries(this.waczfiles)) {
      value.path = value.path || key;

      // nested wacz will contain '#!/'
      const inx = value.path.lastIndexOf("#!/");
      if (inx > 0) {
        const parentName = value.path.slice(0, inx);
        const parent = this.waczfiles[parentName];
        // @ts-expect-error [TODO] - TS2322 - Type 'WACZFile | undefined' is not assignable to type 'WACZLoadSource | null'.
        value.parent = parent;
      } else if (this.rootSourceType !== "json") {
        // @ts-expect-error [TODO] - TS2322 - Type 'BaseLoader | undefined' is not assignable to type 'BaseLoader | null'.
        value.loader = this.sourceLoader;
      }
    }
  }

  override async close() {
    super.close();
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    caches.delete("cache:" + this.name.slice("db:".length));
  }

  async clearZipData() {
    const stores = ["waczfiles", "ziplines"];

    for (const store of stores) {
      // @ts-expect-error [TODO] - TS2345 - Argument of type 'string' is not assignable to parameter of type 'StoreNames<DBType>'.
      await this.db!.clear(store);
    }
  }

  override async addVerifyData(
    prefix = "",
    id: string,
    expected: string,
    actual: string | null = null,
    log = false,
  ) {
    // capture-player: 2026-12-24 に改変。実の hash が無い（まだ照らしていない）記録は null で残し、Validation の数に
    // 入れない（上流は false で残し、invalid に数えていた。1 本の pages.jsonl・合本の <名>:datapackageHash。CAPTURE-69）
    let matched: boolean | null = null;

    if (prefix) {
      id = prefix + id;
    }

    if (actual) {
      matched = expected === actual;
      if (log) {
        console.log(`verify ${id}: ${matched}`);
      }
    }
    // @ts-expect-error [TODO] - TS2345 - Argument of type '"verification"' is not assignable to parameter of type 'StoreNames<DBType>'.
    await this.db!.put("verification", { id, expected, matched });
  }

  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override async addVerifyDataList(prefix: string, datalist: any[]) {
    // @ts-expect-error [TODO] - TS2769 - No overload matches this call.
    const tx = this.db!.transaction("verification", "readwrite");

    for (const data of datalist) {
      if (prefix) {
        data.id = prefix + data.id;
      }
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-floating-promises, @typescript-eslint/no-unsafe-argument
      tx.store.put(data);
    }

    try {
      await tx.done;
    } catch (e) {
      console.warn(e);
    }
  }

  override async getVerifyInfo() {
    // @ts-expect-error [TODO] - TS2345 - Argument of type '"verification"' is not assignable to parameter of type 'StoreNames<DBType>'.
    const results = await this.db!.getAll("verification");

    let numValid = 0;
    let numInvalid = 0;
    // capture-player: 2026-11-12 に足した。署名の無い WACZ の数
    let numUnsigned = 0;
    // capture-player: 2026-12-25 に足した。待つ hash は在るのに、まだ照らしていない file の数（CAPTURE-590）。
    // 索引は、その WACZ の索引を初めて読む時に照らすので、それまでの数は途中の数。画面がそれを言う
    let numPending = 0;
    // capture-player: 2026-12-25 に足した。datapackage.json が挙げるのに zip に無い file の数（CAPTURE-69）
    let numMissing = 0;
    // file の記録の id は <WACZ の名><file の path>（区切りが無い）。署名と metadata の記録（signature・domain・
    // <名>:signature・<名>:unchecked など）は「:」と語で終わり、file でない
    const isFileRecord = (id: string) =>
      !/:[A-Za-z]+$/.test(id) &&
      (id.endsWith("datapackage.json") || id.includes("pages/") || id.includes("indexes/"));
    // 取り込めなかった・読めなかった WACZ（<名>:unchecked の在る物）の file の記録は、照らす手が無いことがあるので
    // 数えない（取り込みが途中で落ちると、pages.jsonl と索引の待つ hash が残る。その WACZ は「could not be
    // checked」の側で言う）。下の合本の数（numArchivesUnchecked）も、この名を使う
    const unchecked = results
      // @ts-expect-error [TODO] - TS2339 - Property 'id' does not exist on type
      .map((res) => String(res.id))
      .filter((id) => id.endsWith(":unchecked"))
      .map((id) => id.slice(0, -":unchecked".length));
    // capture-player: 2026-12-25 に足した。pagesQueryUrl の合本で開けなかった WACZ（:unreadable）。後で照らせたら、
    // 照らした側に数える（取り込みが途中で落ちた :unchecked は、照らした側に数えない。CAPTURE-69）
    const unreadable = (results as unknown as { id: unknown }[])
      .map((res) => String(res.id))
      .filter((id) => id.endsWith(":unreadable"))
      .map((id) => id.slice(0, -":unreadable".length));
    const ofFailed = (id: string) =>
      [...unchecked, ...unreadable].some(
        (n) =>
          id === n + "datapackage.json" ||
          id.startsWith(n + "pages/") ||
          id.startsWith(n + "indexes/"),
      );
    type VerifyRecord = {
      id: unknown;
      expected?: unknown;
      matched?: unknown;
      missing?: boolean;
    };
    const isPending = ({ id, expected, matched, missing }: VerifyRecord) =>
      matched === null &&
      !missing &&
      !!expected &&
      isFileRecord(String(id)) &&
      !ofFailed(String(id));

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const info: Record<string, any> = {};

    const includeProps = [
      "domain",
      "created",
      "certFingerprint",
      "software",
      "datapackageHash",
      "publicKey",
    ];

    // capture-player: 2026-12-25 に足した。WACZ を包んだ file（multi-wacz-package・CAPTURE-33）。中の WACZ の名は
    // <外の名>#!/<中の path>（waczfile.ts の getName）なので、ほかの名の頭になる名が、包んだ file（wrappers）。
    // 包んだ file はアーカイブに数えない。包んだ file を 1 つ開いた時（ほかの名がみなその中）は wrapped で、外の
    // 署名の記録（id が signature）が署名なし（expected が空）なら「署名の無い WACZ」に数えず、outerSignature で言う。
    // 外が署名を持つ時は、ふつうの WACZ と同じく有効・無効に数える（fileType は保存されず、service worker を起こし
    // 直すと消えるので、名の形で見分ける）
    const names = Object.keys(this.waczfiles);
    const wrappers = names.filter(
      (n) => !n.includes("#!/") && names.some((m) => m.startsWith(n + "#!/")),
    );
    const wrapped =
      wrappers.length === 1 &&
      names.every((n) => n === wrappers[0] || n.startsWith(wrappers[0] + "#!/"));
    // 包んだ file の署名の記録: 1 つ開いた時は名の頭が無い（signature）、JSON の合本の中では <名>:signature
    const isOuterSignature = (id: string) =>
      (wrapped && id === "signature") || wrappers.some((w) => id === w + ":signature");
    // @ts-expect-error [TODO] - TS2339 - Property 'id' does not exist on type
    const outer = wrapped ? results.find((res) => res.id === "signature") : undefined;
    // @ts-expect-error [TODO] - TS2339 - Property 'expected' does not exist on type
    const outerUnsigned = outer !== undefined && outer.expected === "";

    for (const res of results) {
      // 包んだ file が署名を持たない（expected が空）のは、包んだ物だから。署名の無い WACZ に数えない
      // @ts-expect-error [TODO] - TS2339 - Property 'id' does not exist on type
      if (isOuterSignature(String(res.id)) && res.expected === "") {
        continue;
      }
      // @ts-expect-error [TODO] - TS2531 - Object is possibly 'null'. | TS2339 - Property 'id' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      if (includeProps.includes(res.id)) {
        // @ts-expect-error [TODO] - TS2531 - Object is possibly 'null'. | TS2339 - Property 'id' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'. | TS2531 - Object is possibly 'null'. | TS2339 - Property 'expected' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
        info[res.id] = res.expected;
        // @ts-expect-error [TODO] - TS2531 - Object is possibly 'null'. | TS2339 - Property 'id' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
      } else if (res.id === "signature" || String(res.id).endsWith(":signature")) {
        // capture-player: 2026-11-12 に改変。署名は照合の結果で数える（上流は matched を見ずに有効に数えていた）。
        // 署名の無い WACZ（expected が空）は、有効にも無効にも数えない。合本の中の WACZ（id が <名>:signature）も同じ
        // @ts-expect-error [TODO] - TS2339 - Property 'expected' does not exist on type
        if (res.expected === "") {
          numUnsigned++;
          // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
        } else if (res.matched === true) {
          numValid++;
        } else {
          numInvalid++;
        }
        // capture-player: 2026-12-25 に足した。zip に無い file（registerExpectedHash の missing）は、無効でなく、無い物と
        // 数える（CAPTURE-69）
      } else if ((res as unknown as { missing?: boolean }).missing === true) {
        numMissing++;
        // @ts-expect-error [TODO] - TS2531 - Object is possibly 'null'. | TS2339 - Property 'matched' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
      } else if (res.matched === true) {
        numValid++;
        // @ts-expect-error [TODO] - TS2531 - Object is possibly 'null'. | TS2339 - Property 'matched' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
      } else if (res.matched === false) {
        numInvalid++;
      } else if (isPending(res as unknown as VerifyRecord)) {
        numPending++;
      }
    }

    // capture-player: 2026-12-24 に足した。合本（WACZ が 2 本以上）では、署名の記録の在る（照らした）WACZ の数と、
    // 無効の記録の在る WACZ の名を出す。pagesQueryUrl の在る合本は、索引を読んだ WACZ だけを照らすので、照らした
    // 数は WACZ の数より少ないことがある（CAPTURE-69）
    // 外側の package（multi-wacz-package・CAPTURE-33）の署名の記録は、名の頭が無い。無効なら、その名を出す
    const packages = Object.values(this.waczfiles)
      .filter((f) => f.fileType === MULTI_WACZ)
      .map((f) => f.waczname || "the package");
    const archives = [
      ...new Set([
        ...Object.values(this.waczfiles)
          .filter((f) => f.fileType !== MULTI_WACZ)
          .map((f) => f.waczname || ""),
        ...unchecked,
        ...unreadable,
      ]),
    ]
      .filter((n) => n !== "")
      // 包んだ file（ほかの名の頭になる名）を数えない（CAPTURE-33）
      .filter((n) => !wrappers.includes(n))
      // 長い名から当てる（a.wacz と a.wacz.1 のような、頭の同じ名）
      .sort((a, b) => b.length - a.length);
    // 包んだ file は、中の WACZ が 1 本でも数える（外の file は署名を持たないので、中の数が要る。CAPTURE-33）
    if (archives.length > 1 || (wrapped && archives.length > 0)) {
      const checked = new Set<string>();
      const invalid = new Set<string>();
      const missingIn = new Set<string>();
      for (const res of results) {
        // @ts-expect-error [TODO] - TS2339 - Property 'id' does not exist on type
        const id = String(res.id);
        // 署名の記録は <名>:…、file の記録は <名><知っている path>（区切りが無いので、path まで見て当てる）
        const name = archives.find(
          (n) =>
            id.startsWith(n + ":") ||
            id === n + "datapackage.json" ||
            id.startsWith(n + "pages/") ||
            id.startsWith(n + "indexes/"),
        );
        if (!name) {
          // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
          if (res.matched === false && wrapped) {
            // 包んだ file を 1 つ開いた時の、外の記録（名の頭が無い）。外の file の無効（CAPTURE-33）
            invalid.add(wrappers[0]!);
            // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
          } else if (res.matched === false && packages.length) {
            packages.forEach((p) => invalid.add(p));
          }
          continue;
        }
        if (id === name + ":signature") {
          checked.add(name);
        }
        // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
        if (res.matched === false) {
          invalid.add(name);
        }
        // capture-player: 2026-12-25 に足した。zip に無い file の在る WACZ（無効でなく、欠けた物。CAPTURE-69）
        if ((res as unknown as { missing?: boolean }).missing === true) {
          missingIn.add(name);
        }
      }
      // capture-player: 2026-12-25 に足した。取り込みが途中で落ちた WACZ（:unchecked の在る物）は、署名を照らしていても
      // 照らした側に数えない（照らせなかった側で言う。CAPTURE-69）
      unchecked.forEach((n) => checked.delete(n));
      info["numArchives"] = archives.length;
      info["numArchivesChecked"] = checked.size;
      if (wrapped) {
        // 包んだ file の中の署名: 照合に通った WACZ の数と、その署名の者（照合した証明書の CN だけ。公開鍵だけの署名の
        // 名乗る domain は確かめていないので出さない。重ねない）。名は外の名を外して出し、外の file は「this file」
        const inner = (n: string) => {
          const at = n.lastIndexOf("#!/");
          return at < 0 ? n : n.slice(at + 3);
        };
        const valid = new Set<string>();
        // capture-player: 2026-12-25 に足した。署名の無い中の WACZ（signature の expected が空）と、署名した中の WACZ
        // （expected が空でない）。どちらも記録から数え、取り込みが途中で落ちた WACZ（:unchecked）は外す（CAPTURE-69）
        const unsigned = new Set<string>();
        const signed = new Set<string>();
        const domains = new Map<string, string>();
        for (const res of results) {
          // @ts-expect-error [TODO] - TS2339 - Property 'id' does not exist on type
          const id = String(res.id);
          const name = archives.find((n) => id === n + ":signature" || id === n + ":domain");
          if (!name) {
            continue;
          }
          // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
          const { matched } = res;
          const { expected } = res as unknown as VerifyRecord;
          if (id === name + ":signature" && matched === true) {
            valid.add(name);
          }
          if (id === name + ":signature" && expected === "") {
            unsigned.add(name);
          } else if (id === name + ":signature" && expected !== undefined) {
            signed.add(name);
          }
          // capture-player: 2026-12-25 に改変。証明書の CN が、署名の名乗る domain（expected）と合う時だけ、署名の者として
          // 出す（合わない名を、確かめた名として出さない。CAPTURE-69）
          if (
            id === name + ":domain" &&
            typeof matched === "string" &&
            matched &&
            typeof expected === "string" &&
            matched.toLowerCase() === expected.toLowerCase()
          ) {
            domains.set(name, matched);
          }
        }
        info["wrappedPackage"] = true;
        // 外の署名: 無い（expected が空）・有効・無効・まだ照らしていない（記録が無いか matched が null）
        // @ts-expect-error [TODO] - TS2339 - Property 'matched' does not exist on type
        const outerMatched = outer?.matched;
        info["outerSignature"] = outerUnsigned
          ? "none"
          : outerMatched === true
            ? "valid"
            : outerMatched === false
              ? "invalid"
              : "unknown";
        unchecked.forEach((n) => {
          valid.delete(n);
          unsigned.delete(n);
          signed.delete(n);
        });
        // 署名の者の名も、取り込みの落ちた物を外した後に作る
        const signers = [...valid].map((n) => domains.get(n)).filter((d) => d !== undefined);
        info["numArchivesValid"] = valid.size;
        // 署名の無い・署名した中の WACZ の数（「0 of 5 valid」と言って、無効と読ませないため。足りない分は、署名を
        // 読めていない物。CAPTURE-69）
        info["numArchivesUnsigned"] = unsigned.size;
        info["numArchivesSigned"] = signed.size;
        info["innerSigners"] = [...new Set(signers)].sort();
        const shown = [...invalid].map((n) => (wrappers.includes(n) || packages.includes(n) ? "this file" : inner(n)));
        invalid.clear();
        shown.forEach((n) => invalid.add(n));
        const shownMissing = [...missingIn].map((n) => inner(n));
        missingIn.clear();
        shownMissing.forEach((n) => missingIn.add(n));
      }
      // 取り込めなかった・読めなかった WACZ（後で照らせない物。照らせた物は除く）
      info["numArchivesUnchecked"] = new Set(
        [...unchecked, ...unreadable].filter((n) => !checked.has(n)),
      ).size;
      info["invalidArchives"] = [...invalid].sort();
      info["missingArchives"] = [...missingIn].sort();
      // 照らしていない WACZ を、後で照らすか（pagesQueryUrl の在る合本）・照らせなかったか（取り込みが落ちた）
      info["checkedOnRead"] = !!this.pagesQueryUrl;
    }

    // @ts-expect-error [TODO] - TS4111 - Property 'numInvalid' comes from an index signature, so it must be accessed with ['numInvalid'].
    info.numInvalid = numInvalid;
    // @ts-expect-error [TODO] - TS4111 - Property 'numValid' comes from an index signature, so it must be accessed with ['numValid'].
    info.numValid = numValid;
    // capture-player: 2026-11-12 に足した
    // @ts-expect-error [TODO] - TS4111 - Property 'numUnsigned' comes from an index signature
    info.numUnsigned = numUnsigned;
    // capture-player: 2026-12-25 に足した（CAPTURE-590）
    // @ts-expect-error [TODO] - TS4111 - Property 'numPending' comes from an index signature
    info.numPending = numPending;
    // capture-player: 2026-12-25 に足した（CAPTURE-69）。zip に無い file の数と、名の頭の無い（1 本の）署名の結び:
    // 署名が照合に通ったか（signatureValid）と、そのうえで証明書の CN が署名の名乗る domain と合ったか
    // （signerVerified）。画面は、通らない時に、署名した者の名・証明書・署名した側の Package Hash を確かめた物のように
    // 見せない
    info["numMissing"] = numMissing;
    const records = results as unknown as VerifyRecord[];
    const rootSignature = records.find((res) => res.id === "signature");
    const rootDomain = records.find((res) => res.id === "domain");
    info["signatureValid"] = rootSignature?.matched === true;
    info["signerVerified"] =
      rootSignature?.matched === true &&
      typeof rootDomain?.matched === "string" &&
      rootDomain.matched !== "" &&
      typeof rootDomain.expected === "string" &&
      rootDomain.matched.toLowerCase() === rootDomain.expected.toLowerCase();

    return info;
  }

  async getVerifyExpected(id: string) {
    // @ts-expect-error [TODO] - TS2345 - Argument of type '"verification"' is not assignable to parameter of type 'StoreNames<DBType>'.
    const res = await this.db!.get("verification", id);
    // @ts-expect-error [TODO] - TS2339 - Property 'expected' does not exist on type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; }'.
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return res?.expected;
  }

  override async clearAll() {
    await super.clearAll();
    // capture-player: 2026-12-24 に足した（照らしの記録も消えるため。CAPTURE-69）
    this.verified.clear();

    await this.clearZipData();
  }

  override async loadRecordFromSource(
    cdx: RemoteResourceEntry,
  ): LoadRecordFromSourceType {
    const { start, length, path, wacz } = cdx.source;
    const params = { offset: start, length, unzip: true, computeHash: true };
    const waczname = wacz!;

    const { reader, hasher } = await this.loadFileFromNamedWACZ(
      waczname,
      "archive/" + path,
      params,
    );

    const loader = new SingleRecordWARCLoader(reader);

    // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
    await this.waczfiles[waczname].save(this.db);

    const remote = await loader.load();

    if (cdx[CDX_COOKIE] && remote?.respHeaders) {
      remote.respHeaders["x-wabac-preset-cookie"] = cdx[CDX_COOKIE];
    }

    return { remote, hasher };
  }

  // capture-player: 2026-12-24 に足した。WACZ の名ごとの、走っている照らし（同じ WACZ の索引を、いくつもの要求が
  // 同時に引く時に、照らしを重ねない。CAPTURE-69）
  verifying = new Map<string, Promise<void>>();
  // 照らしの記録が在ると分かった WACZ の名（索引を引くたびに IndexedDB を読まないため）
  verified = new Set<string>();
  // 読めずに照らせなかった時刻（読めない WACZ を、索引を引くたびに読み直さない。30 秒あける）
  verifyFailedAt = new Map<string, number>();

  // capture-player: 2026-12-24 に足した。その WACZ の署名の記録（<名>:signature）が無ければ、照らす。照らしたかは
  // 記録の有る無しで決める（読めなかった時は verify() が何も書かないので、次に索引を引く時に照らし直す）。
  // 照らしが落ちても再生は止めない。同じ名で中身の替わった WACZ は、前の照らしの記録を使う（索引も上流から名ごとに
  // 残るのと揃える。capture-ledger の合本では、同じ名の WACZ は替わらない）（CAPTURE-69）
  async verifyOnce(waczname: string) {
    if (this.verified.has(waczname)) {
      return;
    }
    const running = this.verifying.get(waczname);
    if (running) {
      return await running;
    }
    const failedAt = this.verifyFailedAt.get(waczname);
    if (failedAt !== undefined && Date.now() - failedAt < 30_000) {
      return;
    }
    const recorded = async () =>
      (await this.getVerifyExpected(waczname + ":signature")) !== undefined;
    // 照らしの中の誤り（IndexedDB の読みも）は、みなここで拾う。再生は止めない
    const run = (async () => {
      try {
        if (!(await recorded())) {
          await new WACZImporter(this, this.waczfiles[waczname]!, false).verify();
        }
        if (await recorded()) {
          // 索引を計り終えてから照らし済みにする（計る読みが投げたら、30 秒より後にまた計る。CAPTURE-590）
          await this.hashLoadedIndexes(waczname);
          this.verified.add(waczname);
          this.verifyFailedAt.delete(waczname);
        } else {
          this.verifyFailedAt.set(waczname, Date.now());
        }
      } catch (e) {
        console.warn(`verify ${waczname}`, e);
        this.verifyFailedAt.set(waczname, Date.now());
      }
    })();
    this.verifying.set(waczname, run);
    try {
      await run;
    } finally {
      this.verifying.delete(waczname);
    }
  }

  // capture-player: 2026-12-25 に足した。索引をもう読んだ WACZ（初めの照らしが読めずに落ちた後に索引を読んだ物・前の
  // バージョンで索引を読んだ合本）は、照らし（verify）が索引の待つ hash を書いても、loadIndex が indexType で戻り、loadCDX・
  // loadIDX はもう走らない。待つ hash が在り、まだ照らしていない索引を、ここでまるごと読んで計る。計らないと、
  // 照らす手の無い記録が Validation の「not checked yet」に残り続ける（CAPTURE-590）
  async hashLoadedIndexes(waczname: string) {
    const file = this.waczfiles[waczname];
    if (!file?.indexType) {
      return;
    }
    for (const filename of file.iterContainedFiles()) {
      if (!/\.(cdxj?|idx)$/.test(filename)) {
        continue;
      }
      // @ts-expect-error [TODO] - TS2345 - Argument of type '"verification"' is not assignable to parameter of type 'StoreNames<DBType>'.
      const res = await this.db!.get("verification", waczname + filename);
      // @ts-expect-error [TODO] - TS2339 - Property 'expected' does not exist on type
      if (!res?.expected || res.matched !== null) {
        continue;
      }
      // loadCDX・loadIDX と同じく、索引はいつも計る（ziprangereader.ts）
      const { reader, hasher } = await this.loadFileFromNamedWACZ(waczname, filename, {
        computeHash: "always",
      });
      await reader.readFully();
      if (hasher) {
        // @ts-expect-error [TODO] - TS2339 - Property 'expected' does not exist on type
        await this.addVerifyData(waczname, filename, res.expected, hasher.getHash());
      }
    }
  }

  async loadIndex(waczname: string) {
    if (!this.waczfiles[waczname]) {
      throw new Error("unknown waczfile: " + waczname);
    }

    if (!this.waczfiles[waczname].entries) {
      try {
        await this.waczfiles[waczname].init();
      } catch (e) {
        // capture-player: 2026-12-24 に足した。pagesQueryUrl の在る合本で読めない（無い）WACZ は、照らせなかったと
        // 言うため、記録を残す（matched は null で、数えない。CAPTURE-69）。後で読めて照らせることがあるので、取り込みが
        // 落ちた物（:unchecked）と分けて :unreadable にする（照らせた後は、照らした側に数える。2026-12-25）
        if (this.pagesQueryUrl) {
          try {
            await this.addVerifyDataList(waczname + ":", [
              { id: "unreadable", expected: true, matched: null },
            ]);
          } catch (e2) {
            console.warn(e2);
          }
        }
        throw e;
      }
    }

    // capture-player: 2026-12-24 に足した。pagesQueryUrl の在る合本は WACZ ごとの取り込みをしない（addNewWACZ）ので、
    // 署名を何も照らしていなかった。その WACZ の索引を引く時に、まだ照らしていなければ照らす（verifyOnce）。
    // 索引を前に読んだ WACZ（indexType が残る。前のバージョンで開いた合本など）も照らすので、indexType の前に置く（CAPTURE-69）
    if (this.pagesQueryUrl) {
      await this.verifyOnce(waczname);
    }

    if (this.waczfiles[waczname].indexType) {
      return { indexType: this.waczfiles[waczname].indexType, isNew: false };
    }

    //const indexloaders = [];
    let indexType = INDEX_NOT_LOADED;

    // load CDX and IDX
    for (const filename of this.waczfiles[waczname].iterContainedFiles()) {
      if (filename.endsWith(".cdx") || filename.endsWith(".cdxj")) {
        console.log(`Loading CDX for ${waczname}`);

        await this.loadCDX(filename, waczname);

        indexType = INDEX_CDX;
      } else if (filename.endsWith(".idx")) {
        // For compressed indices
        console.log(`Loading IDX for ${waczname}`);

        await this.loadIDX(filename, waczname);

        indexType = INDEX_IDX;
      }
    }

    this.waczfiles[waczname].indexType = indexType as IndexType;

    await this.waczfiles[waczname].save(this.db, true);

    return { indexType, isNew: true };
  }

  async loadCDX(
    filename: string,
    waczname: string,
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    progressUpdate?: any,
    total?: number,
  ) {
    const { reader, hasher } = await this.loadFileFromNamedWACZ(
      waczname,
      filename,
      // capture-player: 2026-12-24 に改変。索引はまるごと読むので、いつも計る（ziprangereader.ts。CAPTURE-69）
      { computeHash: "always" },
    );

    const loader = new CDXLoader(reader, null, waczname, { wacz: waczname });

    const res = await loader.load(this, progressUpdate, total);

    if (hasher) {
      // capture-player: 2026-12-24 に改変。待つ hash の記録の id は <WACZ の名><file の名>（addVerifyData が前に付ける）。
      // 上流は file の名だけで引いて見つけられず、索引を照らさなかった（CAPTURE-69）
      const expected = await this.getVerifyExpected(waczname + filename);
      if (expected) {
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-floating-promises, @typescript-eslint/no-unsafe-argument
        this.addVerifyData(waczname, filename, expected, hasher.getHash());
      }
    }

    return res;
  }

  async loadIDX(
    filename: string,
    waczname: string,
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    progressUpdate?: any,
    total?: number,
  ): Promise<void> {
    const { reader, hasher } = await this.loadFileFromNamedWACZ(
      waczname,
      filename,
      // capture-player: 2026-12-24 に改変。索引はまるごと読むので、いつも計る（ziprangereader.ts。CAPTURE-69）
      { computeHash: "always" },
    );

    const batch: IDXLine[] = [];
    let defaultFilename = "";

    // start out as non surt, if surt detected, set to false
    let nonSurt = true;

    let currOffset = 0;

    for await (const line of reader.iterLines()) {
      currOffset += line.length;

      // first line
      if (currOffset === line.length) {
        if (line.startsWith("!meta")) {
          const inx = line.indexOf(" {");
          if (inx < 0) {
            console.warn("Invalid Meta Line: " + line);
            continue;
          }

          const indexMetadata = JSON.parse(line.slice(inx));

          if (indexMetadata.filename) {
            defaultFilename = indexMetadata.filename;
          }
          if (indexMetadata.format !== "cdxj-gzip-1.0") {
            console.log(
              `Unknown CDXJ format "${indexMetadata.format}", archive may not parse correctly`,
            );
          }
          nonSurt = false;
          continue;
        }
      }

      let entry: IDXLine;

      if (line.indexOf("\t") > 0) {
        const [prefix, filename, offsetStr, lengthStr] = line.split("\t");
        const offset = Number(offsetStr);
        const length = Number(lengthStr);

        // @ts-expect-error [TODO] - TS2322 - Type 'string | undefined' is not assignable to type 'string'.
        entry = { waczname, prefix, filename, offset, length, loaded: false };

        nonSurt = false;
      } else {
        const inx = line.indexOf(" {");
        if (inx < 0) {
          console.log("Invalid Index Line: " + line);
          continue;
        }

        const prefix = line.slice(0, inx);
        // [TODO]
        // eslint-disable-next-line prefer-const
        let { offset, length, filename, digest } = JSON.parse(line.slice(inx));

        nonSurt = nonSurt && !IS_SURT.test(prefix);

        filename = filename || defaultFilename;

        entry = {
          waczname,
          prefix,
          filename,
          offset,
          length,
          digest,
          loaded: false,
        };
      }

      if (progressUpdate && total) {
        progressUpdate(currOffset / total, currOffset, total);
      }

      batch.push(entry);
    }

    if (hasher) {
      // capture-player: 2026-12-24 に改変。待つ hash の記録の id は <WACZ の名><file の名>（addVerifyData が前に付ける）。
      // 上流は file の名だけで引いて見つけられず、索引を照らさなかった（CAPTURE-69）
      const expected = await this.getVerifyExpected(waczname + filename);
      if (expected) {
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-floating-promises, @typescript-eslint/no-unsafe-argument
        this.addVerifyData(waczname, filename, expected, hasher.getHash());
      }
    }

    // @ts-expect-error [TODO] - TS2769 - No overload matches this call.
    const tx = this.db!.transaction("ziplines", "readwrite");

    for (const entry of batch) {
      // @ts-expect-error [TODO] - TS2345 - Argument of type 'IDXLine' is not assignable to parameter of type 'ResourceEntry | PageEntry | DigestRefCount | (PageEntry & { size?: number | undefined; }) | { pages?: unknown[] | undefined; show?: boolean | undefined; title?: string | undefined; desc?: string | undefined; slug?: string | undefined; } | { ...; } | null'.
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      tx.store.put(entry);
    }

    try {
      await tx.done;
    } catch (e) {
      console.log("Error loading ziplines index: ", e);
    }

    // set only if nonSurt is true (defaults to false)
    // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
    if (nonSurt && nonSurt !== this.waczfiles[waczname].nonSurt) {
      // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
      this.waczfiles[waczname].nonSurt = nonSurt;
      // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
      await this.waczfiles[waczname].save(this.db, true);
    }
  }

  async loadCDXFromIDX(
    waczname: string,
    url: string,
    datetime = 0,
    isPrefix = false,
    useExactQuery = false,
  ) {
    //const timestamp = datetime ? getTS(new Date(datetime).toISOString()) : "";

    // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
    const surt = this.waczfiles[waczname].nonSurt ? url : getSurt(url);

    const upperBound = isPrefix ? this.prefixUpperBound(surt) : surt + " 9999";

    const key = IDBKeyRange.upperBound([waczname, upperBound], true);

    // @ts-expect-error [TODO] - TS2769 - No overload matches this call.
    const tx = this.db!.transaction("ziplines", "readonly");

    const values: IDXLine[] = [];

    const surtNoQuery = surt.split("?")[0]!;

    const matchKey = useExactQuery ? surt : surtNoQuery;

    for await (const cursor of tx.store.iterate(key, "prev")) {
      const value = cursor.value as IDXLine | null;
      // restrict to specific waczname
      if (!value || value.waczname !== waczname) {
        break;
      }

      const surtKey = value.prefix.split(" ")[0]!;

      // add to beginning as processing entries in reverse here
      values.unshift(value);

      if (!surtKey.startsWith(matchKey)) {
        break;
      }
    }

    // Added to mitigate issue from off-by-1 error in some WACZ CDX,
    // (https://github.com/webrecorder/browsertrix-crawler/issues/1121)
    // in rare circumstances, requires reading the next block to obtain the CDX.
    for await (const cursor of tx.store.iterate(
      IDBKeyRange.lowerBound([waczname, surt]),
      "next",
    )) {
      const value = cursor.value as IDXLine | null;

      if (!value || value.waczname !== waczname) {
        break;
      }

      if (values.indexOf(value) === -1) {
        values.push(value);
      }
      break;
    }

    await tx.done;

    const cdxloaders: Promise<void>[] = [];

    if (matchKey === surt && values.length > MAX_BLOCKS && datetime) {
      values.sort((a, b) => {
        const ts1 = a.prefix.split(" ")[1];
        const ts2 = b.prefix.split(" ")[1];
        if (!ts1 || !ts2) {
          return 0;
        }
        const diff1 = Math.abs(tsToDate(ts1).getTime() - datetime);
        const diff2 = Math.abs(tsToDate(ts2).getTime() - datetime);
        if (diff1 === diff2) {
          return 0;
        }
        return diff1 < diff2 ? -1 : 1;
      });
    }

    let count = 0;

    for (const zipblock of values) {
      if (zipblock.loaded) {
        continue;
      }

      const cacheKey =
        waczname + ":" + zipblock.filename + ":" + zipblock.offset;

      let cachedLoad = this.ziploadercache[cacheKey];

      if (!cachedLoad) {
        cachedLoad = this.doCDXLoad(cacheKey, zipblock, waczname);
        this.ziploadercache[cacheKey] = cachedLoad;
      }
      cdxloaders.push(cachedLoad);

      if (++count > MAX_BLOCKS) {
        break;
      }
    }

    if (cdxloaders.length) {
      await Promise.allSettled(cdxloaders);
    }

    // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
    await this.waczfiles[waczname].save(this.db);

    return cdxloaders.length > 0;
  }

  async doCDXLoad(
    cacheKey: string,
    zipblock: IDXLine,
    waczname: string,
  ): Promise<void> {
    try {
      const filename = "indexes/" + zipblock.filename;
      const params = {
        offset: zipblock.offset,
        length: zipblock.length,
        unzip: true,
        computeHash: !!zipblock.digest,
      };
      const { reader, hasher } = await this.loadFileFromNamedWACZ(
        waczname,
        filename,
        params,
      );

      const loader = new CDXLoader(reader, null, "", { wacz: waczname });
      await loader.load(this);

      if (hasher) {
        const hash = hasher.getHash();
        const id = `${filename}:${zipblock.offset}-${zipblock.length}`;
        await this.addVerifyData(waczname, id, zipblock.digest || "", hash);
      }

      zipblock.loaded = true;
      // @ts-expect-error [TODO] - TS2345 - Argument of type '"ziplines"' is not assignable to parameter of type 'StoreNames<DBType>'.
      await this.db!.put("ziplines", zipblock);
    } catch (e) {
      if (!(await handleAuthNeeded(e, this.config))) {
        console.warn(e);
      }
    } finally {
      delete this.ziploadercache[cacheKey];
    }
  }

  async findPageAtUrl(url: string, ts: number) {
    const pages = await this.db!.getAllFromIndex("pages", "url", url);
    let currPage = null;
    let minDiff = Number.MAX_SAFE_INTEGER;

    for (const page of pages) {
      // @ts-expect-error [TODO] - TS2362 - The left-hand side of an arithmetic operation must be of type 'any', 'number', 'bigint' or an enum type. | TS2532 - Object is possibly 'undefined'.
      const diff = Math.abs(page.ts - ts);
      if (diff < 1000) {
        return page;
      }
      if (diff < minDiff) {
        currPage = page;
        minDiff = diff;
      }
    }

    return currPage;
  }

  override async lookupUrl(
    url: string,
    datetime: number,
    opts: ADBOpts & { waczname: string } = { waczname: "" },
  ) {
    const { waczname, noRevisits, isPage } = opts;

    const useExactQuery = noRevisits || isPage || false;

    if (waczname && waczname !== NO_LOAD_WACZ) {
      await this.preloadUrlFromWACZ(waczname, url, datetime, useExactQuery);
    }

    let result = await super.lookupUrl(url, datetime, opts);

    let count = 0;

    // if revisit lookup, attempt fallback brute force search through dependency WACZ list
    if (
      !result &&
      opts.noRevisits &&
      this.waczfiles[waczname]?.reqFiles.length
    ) {
      for (const name of this.waczfiles[waczname].reqFiles) {
        if (await this.preloadUrlFromWACZ(name, url, datetime, useExactQuery)) {
          result = await super.lookupUrl(url, datetime, opts);
          if (result) {
            return result;
          }
          if (count++ >= MAX_ITER_DEPEND_FILES) {
            break;
          }
        }
      }
    }

    return result;
  }

  async preloadUrlFromWACZ(
    waczname: string,
    url: string,
    datetime: number,
    useExactQuery: boolean,
  ): Promise<boolean> {
    try {
      const { indexType, isNew } = await this.loadIndex(waczname);

      switch (indexType) {
        case INDEX_IDX:
          if (
            !(await this.loadCDXFromIDX(
              waczname,
              url,
              datetime,
              false,
              useExactQuery,
            ))
          ) {
            // no new idx lines loaded
            return false;
          }
          break;

        case INDEX_CDX:
          if (!isNew) {
            return false;
          }
          break;

        default:
          return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  override async resourcesByUrlAndMime(
    url: string,
    ...args: [string, number, boolean, string, string]
  ) {
    let results = await super.resourcesByUrlAndMime(url, ...args);

    if (results.length > 0) {
      return results;
    }

    for (const waczname of Object.keys(this.waczfiles)) {
      if (waczname && waczname !== "local") {
        const { indexType, isNew } = await this.loadIndex(waczname);

        switch (indexType) {
          case INDEX_IDX:
            if (!(await this.loadCDXFromIDX(waczname, url, 0, true))) {
              // no new idx lines loaded
              continue;
            }
            break;

          case INDEX_CDX:
            if (!isNew) {
              continue;
            }
            break;

          default:
            continue;
        }

        const newRes = await super.resourcesByUrlAndMime(url, ...args);
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/prefer-optional-chain
        if (newRes && newRes.length) {
          results = results.concat(newRes);
        }
      }
    }

    return results;
  }

  async loadFileFromWACZ(
    waczfile: WACZFile,
    filename: string,
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    opts: Record<string, any>,
    numRetries = 0,
  ): LoadWACZEntry {
    try {
      return await waczfile.loadFile(filename, opts);
    } catch (e) {
      if (numRetries <= MAX_FILE_LOAD_RETRIES && (await this.retryLoad(e))) {
        return await this.loadFileFromWACZ(
          waczfile,
          filename,
          opts,
          numRetries + 1,
        );
      } else {
        throw e;
      }
    }
  }

  async loadFileFromNamedWACZ(
    waczname: string,
    filename: string,
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    opts: Record<string, any>,
  ): LoadWACZEntry {
    const waczfile = this.waczfiles[waczname];

    if (!waczfile) {
      throw new Error("No WACZ Found for: " + waczname);
    }

    return await this.loadFileFromWACZ(waczfile, filename, opts);
  }

  async computeFileHash(waczname: string, hash?: string): Promise<string> {
    if (!hash) {
      hash = await digestMessage(waczname, "sha-256", "");
    } else if (hash.indexOf(":") > 0) {
      hash = hash.split(":")[1];
    }
    // @ts-expect-error [TODO] - TS2322 - Type 'string | undefined' is not assignable to type 'string'.
    return hash;
  }

  async addNewWACZ({
    name,
    hash,
    path,
    crawlId,
    parent,
    loader = null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }: WACZFileInitOptions & { name: string }): Promise<Record<string, any>> {
    const waczname = name || path || "";

    hash = await this.computeFileHash(waczname, hash);

    const file = this.addWACZFile({
      waczname,
      hash,
      crawlId,
      path,
      parent,
      loader,
    });

    let res = {};

    if (!this.pagesQueryUrl) {
      try {
        await file.init();

        const importer = new WACZImporter(this, file, !parent);
        res = await importer.load();
      } catch (e) {
        // capture-player: 2026-12-24 に足した。取り込めなかった WACZ は保存されず、service worker が起こし直されると
        // waczfiles から消える。合本の数（getVerifyInfo の numArchives）に残し、照らせなかったと言うため、記録を残す
        // （matched は null で、数えない。CAPTURE-69）
        if (parent) {
          await this.addVerifyDataList(waczname + ":", [
            { id: "unchecked", expected: true, matched: null },
          ]);
        }
        throw e;
      }
    }

    await file.save(this.db, true);

    return res;
  }

  async loadWACZFiles(json: MultiWACZJsonSpec, parent: WACZLoadSource = this) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const promises: Promise<any>[] = [];

    const update = async (name: string, path: string) => {
      const waczfile = this.waczfiles[name];
      if (!waczfile) {
        return;
      }
      if (!this.pagesQueryUrl) {
        waczfile.path = path;
      } else {
        await waczfile.init(path);
      }
      await waczfile.save(this.db, true);
    };

    const files = json.resources.map((res) => {
      const path = parent.getLoadPath(res.path);
      const name = parent.getName(res.name);
      const hash = res.hash;
      const crawlId = res.crawlId;
      return { name, hash, path, crawlId };
    });

    for (const { name, hash, path, crawlId } of files) {
      if (!this.waczfiles[name]) {
        promises.push(this.addNewWACZ({ name, hash, path, parent, crawlId }));
      } else if (this.waczfiles[name].path !== path) {
        promises.push(update(name, path));
      }
    }

    if (promises.length) {
      await Promise.allSettled(promises);
    }

    if (json.preloadResources?.length) {
      for (const { name } of json.preloadResources) {
        this.preloadResources.push(name);
      }
    }

    if (json.initialPages?.length) {
      await this.addInitialPages(json.initialPages);
    }

    if (typeof json.totalPages === "number") {
      this.totalPages = json.totalPages;
    }
  }

  async addInitialPages(pagesImport: WACZPageEntry[]) {
    const pages: PageEntry[] = [];
    for (const {
      id,
      url,
      title,
      ts,
      mime,
      status,
      depth,
      favIconUrl,
      filename,
      isSeed,
      crawl_id,
    } of pagesImport) {
      const file = this.waczfiles[filename];
      const waczhash = file ? file.hash : "";
      pages.push({
        id,
        url,
        title,
        ts,
        mime,
        status,
        depth,
        favIconUrl,
        wacz: filename,
        waczhash,
        isSeed,
      });
      if (isSeed) {
        const set: Set<string> =
          this.seedPageWACZs.get(crawl_id || "") || new Set<string>();
        set.add(filename);
        this.seedPageWACZs.set(crawl_id || "", set);
      }
    }

    return await this.addPages(pages);
  }

  async getTextIndex() {
    const headers: Record<string, string> = {
      "Content-Type": "application/ndjson",
    };

    const keys = Object.keys(this.waczfiles);

    if (this.pagesQueryUrl || !this.textIndex || !keys.length) {
      return new Response("", { headers });
    }

    const MAX_TEXT_INDEX = 1024 * 1024;

    if (keys.length === 1) {
      const waczname = keys[0];

      let result;

      try {
        // @ts-expect-error [TODO] - TS2345 - Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
        result = await this.loadFileFromNamedWACZ(waczname, this.textIndex, {
          unzip: true,
          offset: 0,
          // read a max of 1M of text index
          length: MAX_TEXT_INDEX,
        });
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (e) {
        return new Response("", { headers });
      }

      const { reader } = result;

      // @ts-expect-error [TODO] - TS2538 - Type 'undefined' cannot be used as an index type.
      const size = this.waczfiles[waczname].getSizeOf(this.textIndex);

      if (size > 0) {
        headers["Content-Length"] =
          "" + Math.min(size as number, MAX_TEXT_INDEX);
      }

      return new Response(reader.getReadableStream(), { headers });
    } else {
      const readers: AsyncIterReader[] = [];

      for (const waczname of keys) {
        try {
          const { reader } = await this.loadFileFromNamedWACZ(
            waczname,
            this.textIndex,
            { unzip: true },
          );
          // [TODO]
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (reader) {
            readers.push(reader);
          }
          // [TODO]
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
        } catch (e) {
          continue;
        }
      }

      const rs = new ReadableStream({
        async pull(controller) {
          for (const reader of readers) {
            for await (const chunk of reader) {
              controller.enqueue(chunk);
            }
          }
          controller.close();
        },
      });

      return new Response(rs, { headers });
    }
  }

  override async getResource(
    request: ArchiveRequest,
    prefix: string,
    event: FetchEvent,
    { pageId, noRedirect }: ADBOpts = {},
  ): Promise<ArchiveResponse | Response | null> {
    await this.initing;

    if (this.externalSource) {
      const res = await this.externalSource.getResource(request, prefix);
      if (res) {
        return res;
      }
    }

    // capture-player: 2026-11-12 に改変。<frame> の中の遷移（destination が "frame"）も、iframe と同じく頁の遷移と見る（CAPTURE-245）。
    const isPage =
      request.destination === "document" ||
      request.destination === "iframe" ||
      request.destination === "frame";

    const hash = pageId;
    let waczname: string | null = null;

    let resp: ArchiveResponse | Response | null = null;

    if (hash) {
      // @ts-expect-error [TODO] - TS2322 - Type 'string | undefined' is not assignable to type 'string | null'.
      waczname = this.waczNameForHash[hash];
      if (!waczname) {
        return null;
      }
      // capture-player: 2026-11-15 に足した。BrowserHive の節目のスクリーンショット（頁の一覧の絵）は、名指した WACZ の、
      // その名前の記録だけを返す。query だけ違う別の頁の絵（fuzzy）も、他の WACZ の記録（索引は合本の WACZ で共有）も
      // 返さず、名指した WACZ に無ければ他の WACZ も探さない。束ねて開いたとき、絵の無い行に別の取り込みの絵を
      // 出さないため（CAPTURE-440）
      if (request.url.startsWith("urn:browserhive:screenshot:")) {
        resp = await super.getResource(request, prefix, event, {
          waczname,
          noFuzzyCheck: true,
          skip5xx: request.isProxyOrigin,
          isPage,
        });
        return resp && "waczName" in resp && resp.waczName === waczname
          ? resp
          : null;
      }
      resp = await super.getResource(request, prefix, event, {
        waczname,
        skip5xx: request.isProxyOrigin,
        isPage,
      });
      if (resp) {
        return resp;
      }
    }

    const waczFilesToTry: string[] = await this.getWACZFilesToTry(
      request,
      waczname,
    );

    if (!waczFilesToTry.length) {
      return null;
    }

    const foundMap = new Map<
      number,
      { name: string; hash?: string; resp: ArchiveResponse }
    >();

    for (const name of waczFilesToTry) {
      const file = this.waczfiles[name];
      if (!file) {
        continue;
      }

      if (file.fileType !== WACZ_LEAF) {
        continue;
      }

      // already checked this file above, don't check again
      if (file.hash === hash) {
        continue;
      }

      resp = await super.getResource(request, prefix, event, {
        waczname: name,
        noFuzzyCheck: !request.isProxyOrigin,
        skip5xx: request.isProxyOrigin,
        isPage,
      });
      if (resp) {
        const arResponse = resp as ArchiveResponse;
        const ts = arResponse.date.getTime();
        foundMap.set(ts, { name, hash: file.hash, resp: arResponse });
      }
    }

    if (foundMap.size > 0) {
      const requestTS = tsToDate(request.timestamp);
      let min = -1;
      let timestamp;
      let foundHash;
      let bestResponse: ArchiveResponse;

      for (const ts of foundMap.keys()) {
        const dist = Math.abs(ts - requestTS.getTime());
        if (min < 0 || dist < min) {
          const { name, hash, resp } = foundMap.get(ts)!;
          waczname = name;
          foundHash = hash;
          timestamp = getTS(resp.date.toISOString());
          min = dist;
          bestResponse = resp;
        }
      }

      if (noRedirect) {
        return bestResponse!;
      }

      return Response.redirect(
        `${prefix}:${foundHash}/${timestamp}${request.mod}/${request.url}`,
      );
    }

    if (this.fuzzyUrlRules.length) {
      for (const { match, replace } of this.fuzzyUrlRules) {
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        const newUrl = decodeURIComponent(request.url.replace(match, replace));
        if (newUrl && newUrl !== request.url) {
          request.url = newUrl;
          const res = await super.getResource(request, prefix, event);
          if (res) {
            return res;
          }
        }
      }
    }

    return null;
  }
  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async retryLoad(e: any) {
    if (this.rootSourceType !== "json") {
      return false;
    }

    if (e instanceof AccessDeniedError || e instanceof RangeError) {
      try {
        await this.checkUpdates();
        return true;
      } catch (_) {
        return false;
      }
    } else {
      return await handleAuthNeeded(e, this.config);
    }
  }

  async queryPages(
    search = "",
    page = 1,
    pageSize = 25,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<{ pages: Record<string, any>[]; total: number }> {
    const params = new URLSearchParams();
    if (search) {
      params.set("search", search);
    }
    params.set("page", page + "");
    params.set("pageSize", pageSize + "");
    const res = await fetch(this.pagesQueryUrl + "?" + params.toString(), {
      headers: this.sourceLoader?.headers,
    });
    if (res.status !== 200) {
      return { pages: [], total: 0 };
    }
    const json = await res.json();
    if (!json) {
      return { pages: [], total: 0 };
    }

    const total = json.total;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pages: Record<string, any>[] = json.items.map((x: any) => {
      x.wacz = x.filename;
      const file = this.waczfiles[x.filename];
      if (file) {
        x.waczhash = file.hash;
      }
      if (typeof x.ts === "string") {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        x.ts = new Date(x.ts).getTime();
      }
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      return x;
    });

    return { pages, total };
  }

  async getWACZFilesToTry(request: ArchiveRequest, waczname: string | null) {
    let names: string[] = [];

    // always try WACZ files with no pages
    if (this.preloadResources.length) {
      names = [...this.preloadResources];
    }

    let pageUrl;

    // if top-level doc, and has page query, query for which WACZ files should be tried
    // capture-player: 2026-11-12 に改変。<frame> の中の遷移（destination が "frame"）も、iframe と同じく頁の遷移と見る（CAPTURE-245）。
    if (
      this.pagesQueryUrl &&
      (request.destination === "document" ||
        request.destination === "iframe" ||
        request.destination === "frame")
    ) {
      pageUrl = request.url;
      // thumbnail or other custom resource for page, lookup corresponding page url
    } else if (this.pagesQueryUrl && request.url.startsWith("urn:")) {
      const inx = request.url.indexOf("http");
      if (inx > 0) {
        pageUrl = request.url.slice(inx);
      }
    } else if (
      request.isProxyOrigin &&
      request.referrer &&
      request.destination !== "document"
    ) {
      pageUrl = request.referrer;
      this.referrerMap.set(request.url, pageUrl);
      let topLevelPage: string | undefined = "";
      while (pageUrl) {
        topLevelPage = this.referrerMap.get(pageUrl);
        if (topLevelPage && topLevelPage !== pageUrl) {
          pageUrl = topLevelPage;
        } else {
          break;
        }
      }
    }

    if (pageUrl && this.pagesQueryUrl) {
      if (pageUrl.startsWith("//")) {
        const scheme =
          request.referrer && request.referrer.indexOf("/http:") > 0
            ? "http:"
            : "https:";
        pageUrl = scheme + pageUrl;
      }

      let res = await this.getWACZFilesForPagesQuery(pageUrl);
      if (res) {
        names = [...names, ...res];
        return names;
      }

      if (pageUrl.startsWith("https://www.")) {
        const url = new URL(pageUrl);
        if (url.pathname === "/") {
          url.hostname = url.hostname.replace("www.", "");
          res = await this.getWACZFilesForPagesQuery(url.href);
          if (res) {
            names = [...names, ...res];
            return names;
          }
        }
      }
    }

    // if already has a WACZ files, try others from same crawl
    if (waczname) {
      const file = this.waczfiles[waczname];
      if (file?.crawlId) {
        const res = this.seedPageWACZs.get(file.crawlId);
        if (res) {
          names = [...names, ...res.values()];
          return names;
        }
      }
    }

    // finally, fall back to all wacz files if no other choice
    const allFiles = Object.keys(this.waczfiles);
    if (
      this.maxFallbackLookups > 0 &&
      this.rootSourceType === "json" &&
      this.pagesQueryUrl
    ) {
      return allFiles.slice(0, this.maxFallbackLookups);
    }
    return allFiles;
  }

  async getWACZFilesForPagesQuery(
    requestUrl: string,
  ): Promise<string[] | null> {
    const selectFiles = [];

    if (!this.pagesQueryUrl) {
      return null;
    }

    const pages = await this.getPagesByUrl(requestUrl);
    for (const page of pages) {
      if (page.wacz) {
        selectFiles.push(page.wacz);
      }
    }
    if (selectFiles.length) {
      return selectFiles;
    }

    if (this.notAPage.has(requestUrl)) {
      return null;
    }

    const params = new URLSearchParams();
    const url = new URL(requestUrl);
    url.hash = "";
    params.set("url", url.href);
    params.set("pageSize", "25");
    let res = await fetch(this.pagesQueryUrl + "?" + params.toString(), {
      headers: this.sourceLoader?.headers,
    });
    if (res.status !== 200) {
      return null;
    }
    let json = await res.json();
    if (!json?.items.length && url.search) {
      // remove query string and try again
      url.search = "";
      params.delete("url");
      params.set("search", url.href);
      res = await fetch(this.pagesQueryUrl + "?" + params.toString(), {
        headers: this.sourceLoader?.headers,
      });
      json = await res.json();
    }
    const items: { filename: string; url: string }[] = json.items;
    for (const file of items) {
      if (!file.url.startsWith(url.href)) {
        break;
      }
      if (file.filename) {
        selectFiles.push(file.filename);
      }
    }
    if (!selectFiles.length) {
      this.notAPage.add(requestUrl);
      return null;
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    this.addInitialPages(json.items).catch((e) =>
      console.log(e, "additional page add failed"),
    );

    return selectFiles;
  }

  async checkUpdates() {
    if (this.rootSourceType !== "json") {
      return;
    }

    const doUpdate = async () => {
      try {
        await this.loadFromJSON();
        return;
      } catch (_) {
        await sleep(500);
      }

      throw new DeleteExpiredError();
    };

    if (!this.updating) {
      this.updating = doUpdate();
    }

    try {
      await this.updating;
    } finally {
      this.updating = null;
    }
  }

  async loadFromJSON(response: Response | null = null) {
    if (!response) {
      // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
      const result = await this.sourceLoader.doInitialFetch(false, false);
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/prefer-optional-chain
      response = result && result.response;
    }

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!response || (response.status !== 206 && response.status !== 200)) {
      console.warn(
        "WACZ update failed from: " +
          (this.config.loadUrl || this.config.sourceUrl),
      );
      throw new AccessDeniedError();
    }

    const data: MultiWACZJsonSpec = await response.json();

    if (data.pagesQueryUrl) {
      this.pagesQueryUrl = data.pagesQueryUrl;
    }

    switch (data.profile) {
      case "data-package":
      case "wacz-package":
      //fallthrough

      default:
        await this.loadWACZFiles(data);
    }

    return data;
  }

  getLoadPath(path: string) {
    return new URL(path, this.config.loadUrl).href;
  }

  getName(name: string) {
    return name;
  }

  async createLoader(opts: BlockLoaderOpts): Promise<BaseLoader> {
    return await createLoader(opts);
  }
}
