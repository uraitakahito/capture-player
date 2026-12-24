import yaml from "js-yaml";

import { verifyWACZSignature } from "./certutils";
import { type MultiWACZ } from "./multiwacz";
import { type WACZFile } from "./waczfile";
import { type PageEntry } from "../types";
// capture-player: 2026-11-12 に足した
import { summarizeBrowserHive } from "./browserhive";

export const MAIN_PAGES_JSON = "pages/pages.jsonl";
export const EXTRA_PAGES_JSON = "pages/extraPages.jsonl";

export const DATAPACKAGE_JSON = "datapackage.json";
export const DATAPACKAGE_DIGEST_JSON = "datapackage-digest.json";
const WEBARCHIVE_YAML = "webarchive.yaml";

const PAGE_BATCH_SIZE = 500;

// capture-player: 2026-12-24 に足した。照らす索引の file（CAPTURE-69）
function isIndexPath(path: string) {
  return (
    path.endsWith(".idx") || path.endsWith(".cdx") || path.endsWith(".cdxj")
  );
}

// ==========================================================================
export class WACZImporter {
  store: MultiWACZ;
  file: WACZFile;
  isRoot: boolean;
  waczname: string;
  // capture-player: 2026-12-24 に足した。datapackage.json を計り、署名した hash と合ったか（CAPTURE-69）
  datapackageMatched = false;

  constructor(store: MultiWACZ, file: WACZFile, isRoot = true) {
    this.file = file;
    this.waczname = file.waczname || "";
    this.store = store;
    this.isRoot = isRoot;
  }

  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async loadFileFromWACZ(filename: string, opts: Record<string, any>) {
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (this.store.loadFileFromWACZ) {
      return await this.store.loadFileFromWACZ(this.file, filename, opts);
    } else {
      return await this.file.loadFile(filename, opts);
    }
  }

  async load() {
    // process loading
    let metadata;

    let datapackageDigest = null;

    if (this.file.containsFile(DATAPACKAGE_DIGEST_JSON)) {
      datapackageDigest = await this.loadDigestData(DATAPACKAGE_DIGEST_JSON);
    } else {
      // capture-player: 2026-12-24 に足した。datapackage-digest.json の無い WACZ は「not signed」と数える
      // （上流は署名の記録を書かず、Validation に何も出さなかった。CAPTURE-69）
      await this.store.addVerifyData(this.sigPrefix, "signature", "");
    }

    if (this.file.containsFile(DATAPACKAGE_JSON)) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      metadata = await this.loadPackage(DATAPACKAGE_JSON, datapackageDigest);
    } else if (this.file.containsFile(WEBARCHIVE_YAML)) {
      metadata = await this.loadOldPackageYAML(WEBARCHIVE_YAML);
    }

    await this.markUnboundSignature(datapackageDigest);

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return metadata || {};
  }

  // capture-player: 2026-12-24 に足した。署名を有効に残すのは、datapackage.json を計り、署名した hash と合った時
  // だけ。合わない・計れない・datapackage.json が無い時は、署名はこのアーカイブの datapackage.json を覆わない
  // ので、署名を無効にする（上流は署名した hash に対して照合するだけで、署名を有効に数えた。CAPTURE-69）
  async markUnboundSignature(datapackageDigest: string | null | undefined) {
    if (datapackageDigest && !this.datapackageMatched) {
      await this.store.addVerifyDataList(this.sigPrefix, [
        { id: "signature", expected: true, matched: false },
      ]);
    }
  }

  // capture-player: 2026-12-24 に足した。照らすだけで、ページも metadata も取り込まない（CAPTURE-69）。
  // pagesQueryUrl の在る合本は WACZ ごとの取り込み（load）をしないので、署名を何も照らしていなかった。
  // multiwacz.ts の loadIndex が、その WACZ の索引を初めて読む前に呼ぶ: 署名・datapackage.json を照らし、
  // 索引の待つ hash を残す（索引は、この後の loadCDX・loadIDX が照らす）
  async verify() {
    // 読む（通信）。読めなかったら何も書かずに投げる（multiwacz.ts の verifyOnce が拾い、照らしていない物として
    // 残す。次にその WACZ の索引を引く時に照らし直す）。読めなかった事を、無効や「not signed」と取り違えない
    const digest = this.file.containsFile(DATAPACKAGE_DIGEST_JSON)
      ? await this.readFileWithHash(DATAPACKAGE_DIGEST_JSON)
      : null;
    const datapackage = this.file.containsFile(DATAPACKAGE_JSON)
      ? await this.readFileWithHash(DATAPACKAGE_JSON)
      : null;

    // 照らす（通信なし）。中身の誤り（JSON の崩れ・hash の違い・照合で投げる）は記録する
    let datapackageDigest: string | undefined;
    if (digest) {
      datapackageDigest = await this.judgeDigest(digest.text);
    } else {
      await this.store.addVerifyData(this.sigPrefix, "signature", "");
    }

    if (datapackage && datapackageDigest) {
      await this.store.addVerifyData(
        this.waczname,
        DATAPACKAGE_JSON,
        datapackageDigest,
        datapackage.hash,
      );
      if (datapackage.hash === datapackageDigest) {
        this.datapackageMatched = true;
      }
    }

    if (datapackage) {
      try {
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const root = JSON.parse(datapackage.text);
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        for (const res of root.resources || []) {
          // [TODO]
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument
          if (isIndexPath(res.path)) {
            // [TODO]
            // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument
            await this.registerExpectedHash(res.path, res.hash);
          }
        }
      } catch (e) {
        console.warn(e);
      }
    }

    await this.markUnboundSignature(datapackageDigest);
  }

  // capture-player: 2026-12-24 に足した。file をまるごと読み、字と sha256 を返す（verify() が使う。CAPTURE-69）
  async readFileWithHash(filename: string) {
    const { reader, hasher } = await this.loadFileFromWACZ(filename, {
      computeHash: "always",
    });
    const text = new TextDecoder().decode(await reader.readFully());
    return { text, hash: hasher ? hasher.getHash() : "" };
  }

  async loadTextFileFromWACZ(
    filename: string,
    expectedHash = "",
  ): Promise<string> {
    const { reader, hasher } = await this.loadFileFromWACZ(filename, {
      // capture-player: 2026-12-24 に改変。待つ hash があれば、いつも計る（ziprangereader.ts。CAPTURE-69）
      computeHash: expectedHash ? "always" : false,
    });
    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!reader) {
      return "";
    }

    const text = new TextDecoder().decode(await reader.readFully());
    // capture-player: 2026-12-24 に改変（下の datapackage.json の照らしで使うため、計った hash を先に取る）
    const actualHash = hasher ? hasher.getHash() : null;
    if (expectedHash && actualHash) {
      await this.store.addVerifyData(
        this.waczname,
        filename,
        expectedHash,
        actualHash,
      );
    }
    // capture-player: 2026-12-24 に足した。datapackage.json を待つ hash は、署名した hash（loadDigestData が返す）。
    // 計って合った時だけ覚える（load() が、合わなければ署名を無効にする。CAPTURE-69）
    if (
      filename === DATAPACKAGE_JSON &&
      expectedHash &&
      actualHash === expectedHash
    ) {
      this.datapackageMatched = true;
    }
    return text;
  }

  // capture-player: 2026-12-25 に足した（CAPTURE-69）。datapackage.json が挙げる file の待つ hash を残す。zip に無い file
  // は、照らす手が無いまま「まだ照らしていない」に残っていた。無いと分かる記録（missing: true。照らしていないので
  // matched は null）にし、getVerifyInfo が「N missing」と数える（欠けている事を隠さない。替えた物とは言わない）
  async registerExpectedHash(path: string, hash: string) {
    if (this.file.containsFile(path)) {
      await this.store.addVerifyData(this.waczname, path, hash);
    } else {
      await this.store.addVerifyDataList(this.waczname, [
        { id: path, expected: hash, matched: null, missing: true },
      ]);
    }
  }

  // capture-player: 2026-12-24 に足した（loadDigestData から移した）。合本の中の WACZ の署名の記録は <名>: で始まる
  get sigPrefix() {
    return this.isRoot ? "" : this.waczname + ":";
  }

  async loadDigestData(filename: string) {
    // capture-player: 2026-12-24 に改変。読む所と照らす所（judgeDigest）を分けた（verify() が、読めなかった時に
    // 何も書かないため）。ここでは、読めなかった時も今までどおり「not signed」と記録する（CAPTURE-69）
    let text: string;
    try {
      text = await this.loadTextFileFromWACZ(filename);
    } catch (e) {
      console.warn(e);
      await this.store.addVerifyData(this.sigPrefix, "signature", "");
      return;
    }
    return await this.judgeDigest(text);
  }

  // capture-player: 2026-12-24 に足した（loadDigestData から分けた）。読んだ datapackage-digest.json の字で、署名を
  // 照らして記録する。署名した hash を返す（署名が無い・照らせない時は undefined。CAPTURE-69）
  async judgeDigest(text: string) {
    // capture-player: 2026-12-24 に改変（catch で読めた所を見るため、try の外で持つ）
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let digestData: any = null;
    try {
      digestData = JSON.parse(text);
      let datapackageHash;

      if (digestData.path === DATAPACKAGE_JSON && digestData.hash) {
        datapackageHash = digestData.hash;
      }

      const store = this.store;
      const sigPrefix = this.sigPrefix;

      if (!digestData.signedData) {
        await store.addVerifyData(sigPrefix, "signature", "");
        return;
      }

      // capture-player: 2026-12-24 に改変。署名が在るのに、署名した hash が datapackage-digest.json の hash と違う
      // なら、署名はこの datapackage.json を覆っていないので、署名を無効にする（上流は署名の無い物と同じに数え、
      // 替えた跡が「not signed」に紛れた。CAPTURE-69）
      if (digestData.signedData.hash !== datapackageHash) {
        await store.addVerifyDataList(sigPrefix, [
          { id: "signature", expected: true, matched: false },
        ]);
        return;
      }

      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await store.addVerifyData(sigPrefix, "datapackageHash", datapackageHash);

      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      const results = await verifyWACZSignature(digestData.signedData);

      await store.addVerifyDataList(sigPrefix, results);

      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      return datapackageHash;
    } catch (e) {
      console.warn(e);
      // capture-player: 2026-12-24 に足した。読めない digest・照合で投げた署名（証明書や鍵が崩れている）も、
      // 記録を残す。署名が読めていれば無効、読めなければ「not signed」（上流は何も書かず、Validation から署名が
      // 消えた。CAPTURE-69）
      await this.store.addVerifyDataList(this.sigPrefix, [
        digestData?.signedData
          ? { id: "signature", expected: true, matched: false }
          : { id: "signature", expected: "", matched: null },
      ]);
    }
  }

  async loadPackage(filename: string, expectedDigest: string) {
    const text = await this.loadTextFileFromWACZ(filename, expectedDigest);

    const root = JSON.parse(text);

    //todo: check
    if (this.isRoot && root.config !== undefined) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      this.store.initConfig(root.config);
    }

    switch (root.profile) {
      case "data-package":
      case "wacz-package":
      case undefined:
      case null:
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument
        return await this.loadLeafWACZPackage(root);

      case "multi-wacz-package":
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        return await this.loadMultiWACZPackage(root);

      default:
        throw new Error(`Unknown package profile: ${root.profile}`);
    }
  }

  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async loadMultiWACZPackage(root: any) {
    this.file.markAsMultiWACZ();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    await this.store.loadWACZFiles(root, this.file);

    this.store.maxFallbackLookups = -1;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return root;
  }

  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async loadLeafWACZPackage(datapackage: Record<string, any>) {
    // @ts-expect-error [TODO] - TS4111 - Property 'metadata' comes from an index signature, so it must be accessed with ['metadata'].
    const metadata = datapackage.metadata || {};

    // capture-player: 2026-11-12 に改変。BrowserHive の欄の要約を、Archive Info に出す metadata に足す
    const browserhive = summarizeBrowserHive(datapackage["browserhive:capture"]);
    if (browserhive) {
      metadata.browserhive = browserhive;
    }

    let pagesHash = null;

    // @ts-expect-error [TODO] - TS4111 - Property 'resources' comes from an index signature, so it must be accessed with ['resources'].
    for (const res of datapackage.resources) {
      if (res.path === MAIN_PAGES_JSON) {
        pagesHash = res.hash;
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        await this.registerExpectedHash(res.path, res.hash);
        // capture-player: 2026-12-24 に改変。.cdxj も照らす（上流は .idx と .cdx だけを待ち、BrowserHive の
        // indexes/index.cdxj は計っても捨てていた。CAPTURE-69）
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      } else if (isIndexPath(res.path)) {
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        await this.registerExpectedHash(res.path, res.hash);
      }
    }

    // All Pages
    if (this.file.containsFile(MAIN_PAGES_JSON)) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument
      const pageInfo: any = await this.loadPages(MAIN_PAGES_JSON, pagesHash);

      if (pageInfo.hasText) {
        this.store.textIndex = metadata.textIndex = MAIN_PAGES_JSON;
      }
    }

    if (this.file.containsFile(EXTRA_PAGES_JSON)) {
      this.store.textIndex = metadata.textIndex = EXTRA_PAGES_JSON;
    }

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return metadata;
  }

  // Old WACZ 0.1.0 Format
  async loadOldPackageYAML(filename: string) {
    const text = await this.loadTextFileFromWACZ(filename);

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const root: Record<string, any> = yaml.load(text) as Record<string, any>;

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const metadata: Record<string, any> = {
      // @ts-expect-error [TODO] - TS4111 - Property 'desc' comes from an index signature, so it must be accessed with ['desc'].
      desc: root.desc,
      // @ts-expect-error [TODO] - TS4111 - Property 'title' comes from an index signature, so it must be accessed with ['title'].
      title: root.title,
    };

    // @ts-expect-error [TODO] - TS4111 - Property 'textIndex' comes from an index signature, so it must be accessed with ['textIndex'].
    if (root.textIndex) {
      // @ts-expect-error [TODO] - TS4111 - Property 'textIndex' comes from an index signature, so it must be accessed with ['textIndex']. | TS4111 - Property 'textIndex' comes from an index signature, so it must be accessed with ['textIndex'].
      metadata.textIndex = root.textIndex;
      // @ts-expect-error [TODO] - TS4111 - Property 'config' comes from an index signature, so it must be accessed with ['config'].
      if (!root.config) {
        // @ts-expect-error [TODO] - TS4111 - Property 'config' comes from an index signature, so it must be accessed with ['config'].
        root.config = {};
      }
      // @ts-expect-error [TODO] - TS4111 - Property 'config' comes from an index signature, so it must be accessed with ['config']. | TS4111 - Property 'textIndex' comes from an index signature, so it must be accessed with ['textIndex'].
      root.config.textIndex = root.textIndex;
    }

    // @ts-expect-error [TODO] - TS4111 - Property 'config' comes from an index signature, so it must be accessed with ['config'].
    if (this.isRoot && root.config !== undefined) {
      // @ts-expect-error [TODO] - TS4111 - Property 'config' comes from an index signature, so it must be accessed with ['config'].
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      this.store.initConfig(root.config);
    }

    // @ts-expect-error [TODO] - TS4111 - Property 'title' comes from an index signature, so it must be accessed with ['title'].
    if (!metadata.title) {
      // @ts-expect-error [TODO] - TS4111 - Property 'title' comes from an index signature, so it must be accessed with ['title']. | TS2339 - Property 'sourceName' does not exist on type 'Config'.
      metadata.title = this.store.config.sourceName;
    }

    // All pages
    // @ts-expect-error [TODO] - TS4111 - Property 'pages' comes from an index signature, so it must be accessed with ['pages'].
    const pages = root.pages || [];

    if (pages?.length) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await this.store.addPages(pages);
    }

    // Curated Pages
    // @ts-expect-error [TODO] - TS4111 - Property 'pageLists' comes from an index signature, so it must be accessed with ['pageLists'].
    const pageLists = root.pageLists || [];

    if (pageLists?.length) {
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      await this.store.addCuratedPageLists(pageLists, "pages", "show");
    }

    return metadata;
  }

  async loadPages(
    filename = MAIN_PAGES_JSON,
    expectedHash = null, // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<Record<string, any>[]> {
    const { reader, hasher } = await this.loadFileFromWACZ(filename, {
      unzip: true,
      // capture-player: 2026-12-24 に改変。いつも計る（ziprangereader.ts。CAPTURE-69）
      computeHash: "always",
    });

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!reader) {
      return [];
    }

    let pageListInfo = null;

    let pages: PageEntry[] = [];

    for await (const textLine of reader.iterLines()) {
      const page = JSON.parse(textLine);

      if (this.waczname) {
        page.wacz = this.waczname;
      }

      if (!pageListInfo) {
        pageListInfo = page;
        continue;
      }

      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      pages.push(page);

      if (pages.length === PAGE_BATCH_SIZE) {
        await this.store.addPages(pages);
        pages = [];
      }
    }

    if (pages.length) {
      await this.store.addPages(pages);
    }

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (hasher && expectedHash) {
      await this.store.addVerifyData(
        this.waczname,
        filename,
        expectedHash,
        hasher.getHash(),
      );
    }

    // [TODO]
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return pageListInfo;
  }
}
