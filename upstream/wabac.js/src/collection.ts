import { OriginalRecordMissingException } from "./remotearchivedb";
import { ProxyRewriter, Rewriter, TO_MP } from "./rewrite";
import { DISABLE_MEDIASOURCE_SCRIPT } from "./rewrite/dsruleset";

import {
  getTS,
  getSecondsStr,
  parseSetCookie,
  handleAuthNeeded,
  REPLAY_TOP_FRAME_NAME,
  getCSP,
  addProxyAllowPaths,
  // capture-player: 2026-11-14 に足した（CAPTURE-378）
  isAjaxRequest,
  isInChromeExtension,
  isRedirectStatus,
} from "./utils";

import { ArchiveResponse } from "./response";

import { getAdBlockCSSResponse } from "./adblockcss";
import { notFound, notFoundByTypeResponse } from "./notfound";
// capture-player: 2026-12-23 に改変（CAPTURE-24）。download の出口が要求を作り直すので、型でなく値で読む。
import { ArchiveRequest } from "./request";
import {
  type CollMetadata,
  type CollConfig,
  type ExtraConfig,
  type DBStore,
  type InitColl,
} from "./types";
import { getDownloadAttachmentFilename } from "./detectfiletype";
// capture-player: 2026-11-12 に足した
import { TRUNCATED_HEADER } from "./warcloader";
// capture-player: 2026-11-14 に足した（CAPTURE-378）
import {
  buildRandomInsert,
  getRandomLines,
  isRandomSource,
  selectRandomDocument,
} from "./capturePlayerRandom";
// capture-player: 2026-11-14 に足した（CAPTURE-422）
import {
  buildEnvInsert,
  chooseDocumentDpr,
  getCaptureEnv,
} from "./capturePlayerEnv";
// capture-player: 2026-12-24 に足した（CAPTURE-585）
import {
  buildLanguageInsert,
  getCaptureLanguages,
  isLanguageSource,
} from "./capturePlayerLanguage";
// capture-player: 2026-11-15 に足した（CAPTURE-147）
import {
  isBrowserHiveSnapshot,
  SCRIPT_MARKS_INSERT,
} from "./capturePlayerSnapshot";

export type Prefixes = {
  static: string;
  root: string;
  main: string;
  proxy: string;
  api: string;
};

// ===========================================================================
export class Collection {
  name: string;
  store: DBStore;

  config: CollConfig;
  metadata: CollMetadata;

  injectScripts: string[];

  noRewritePrefixes: string[] | null;

  noPostToGet: boolean;
  convertPostToGet: boolean;

  coHeaders: boolean;
  csp: string;
  injectRelCanon: boolean;

  baseFramePrefix: string;
  baseFrameUrl: string;
  baseFrameHashReplay = false;
  baseFrameAppendReplay = false;

  liveRedirectOnNotFound = false;

  rootPrefix: string;
  isRoot: boolean;

  prefix: string;

  adblockUrl?: string;

  excludeUrlPaths?: string[];

  staticPrefix: string;
  proxyPrefix: string;

  proxyBannerUrl = "";
  proxyCustomInsert = "";

  proxyHomePageUrl?: string;

  constructor(opts: InitColl, prefixes: Prefixes, defaultConfig = {}) {
    const { name, store, config } = opts;

    this.name = name;
    this.store = store;
    this.config = config;
    this.metadata = this.config.metadata ? this.config.metadata : {};

    const extraConfig: ExtraConfig = {
      ...defaultConfig,
      ...this.config.extraConfig,
    };

    this.injectScripts = extraConfig.injectScripts || [];
    this.noRewritePrefixes = extraConfig.noRewritePrefixes || null;

    this.noPostToGet = !!extraConfig.noPostToGet;

    this.convertPostToGet = !!extraConfig.convertPostToGet;

    this.coHeaders = extraConfig.coHeaders || false;

    this.injectRelCanon = extraConfig.injectRelCanon || false;

    this.baseFramePrefix = extraConfig.baseUrlSourcePrefix!;
    this.baseFrameUrl = extraConfig.baseUrl!;
    this.baseFrameHashReplay = extraConfig.baseUrlHashReplay || false;
    this.baseFrameAppendReplay = extraConfig.baseUrlAppendReplay || false;

    this.liveRedirectOnNotFound = extraConfig.liveRedirectOnNotFound || false;

    this.rootPrefix = prefixes.root || prefixes.main;

    this.proxyHomePageUrl = extraConfig.proxyHomePageUrl;

    this.adblockUrl = extraConfig.adblockUrl;

    this.excludeUrlPaths = extraConfig.excludeUrlPaths;

    this.prefix = prefixes.main;

    this.proxyBannerUrl = extraConfig.proxyBannerUrl || "";
    if (this.proxyBannerUrl) {
      addProxyAllowPaths([this.proxyBannerUrl]);
    }
    this.proxyCustomInsert = extraConfig.proxyCustomInsert || "";

    // support root collection hashtag nav
    if (this.config.root) {
      this.isRoot = true;
      this.csp = extraConfig.csp || getCSP();
    } else {
      this.prefix += this.name + "/";
      this.isRoot = false;
      this.csp = extraConfig.csp || getCSP() + this.name + "/";
    }

    this.staticPrefix = prefixes.static;
    this.proxyPrefix = prefixes.proxy;
  }

  async handleRequest(
    request: ArchiveRequest,
    event: FetchEvent,
  ): Promise<Response> {
    // capture-player: 2026-12-23 に改変（CAPTURE-24）。download の要求（dl_）の答えは、みな handleDownload の
    // 1 つの出口を通す。転送は中で辿り、ブラウザへ Location を返さない（外のサイトへ移らない）。
    if (request.mod === "dl_") {
      return this.handleDownload(request, event);
    }
    const found = await this.lookupResponse(request, event);
    if (found.kind === "custom") {
      return found.response;
    }
    return this.finishResponse(
      request,
      found.response,
      found.baseUrl,
      found.requestURL,
      found.requestTS,
    );
  }

  // capture-player: 2026-12-23 に足した（CAPTURE-24）。handleRequest の前半（記録を引くまで）。
  // 記録の答え（archive）か、wabac が作った答え（custom）かを分けて返す。
  async lookupResponse(
    request: ArchiveRequest,
    event: FetchEvent,
  ): Promise<LookupResult> {
    // force timestamp for root coll
    //if (!requestTS && this.isRoot) {
    //requestTS = "2";
    //}
    let requestURL = request.url;
    let requestTS = request.timestamp;

    if (!request.mod) {
      return custom(await this.makeTopFrame(requestURL, requestTS));
    }

    if (!this.noPostToGet) {
      requestURL = await request.convertPostToGet();
    }

    if (
      request.isProxyOrigin &&
      this.proxyHomePageUrl &&
      request.proxyOrigin &&
      requestURL.startsWith(request.proxyOrigin)
    ) {
      const url = new URL(requestURL);
      if (url.pathname === "/") {
        return custom(await fetch(this.proxyHomePageUrl, { mode: "no-cors" }));
      }
    }

    if (this.excludeUrlPaths?.length) {
      for (const exclude of this.excludeUrlPaths) {
        if (requestURL.startsWith(exclude)) {
          return custom(notFound(request.request));
        }
      }
    }

    // exact or fuzzy match
    let response: ArchiveResponse | Response | null = null;

    let baseUrl = requestURL;

    try {
      if (requestURL.startsWith("srcdoc:")) {
        response = this.getSrcDocResponse(
          requestURL,
          requestURL.slice("srcdoc:".length),
        );
      } else if (requestURL.startsWith("blob:")) {
        // the form of this url is now blob:<blob id>/<base url>
        // split on / to separate <blob id> and <base url>
        const inx = requestURL.indexOf("/");
        // blob url = blob:<origin>/<blob id>
        // skip blob prefix also
        const blobId = requestURL.slice(5, inx);
        const blobUrl = `blob:${self.location.origin}/${blobId}`;
        baseUrl = requestURL.slice(inx + 1);
        response = await this.getBlobResponse(blobUrl);
      } else if (requestURL === "about:blank") {
        response = await this.getSrcDocResponse(requestURL);
      } else if (requestURL === "__wb_module_decl.js") {
        response = await this.getWrappedModuleDecl();
      } else if (this.adblockUrl && requestURL.startsWith("adblock:")) {
        response = await getAdBlockCSSResponse(
          requestURL.slice("adblock:".length),
          this.adblockUrl,
        );
      } else {
        response = await this.getReplayResponse(request, event);

        if (response && request.mode !== "navigate" && isInChromeExtension()) {
          response = await this.resolveRedirect(response, request, event);
        }

        requestURL = request.url;
        if (
          response &&
          response instanceof ArchiveResponse &&
          response.updateTS
        ) {
          requestTS = response.updateTS;
        }
      }
    } catch (e) {
      // If we couldn't load this due to a missing dependency,
      // we're not going to be able to do anything else;
      // immediately serve up a page informing the user
      if (e instanceof OriginalRecordMissingException) {
        return custom(
          notFoundByTypeResponse(
            request.request,
            requestURL,
            requestTS,
            this.liveRedirectOnNotFound,
            "missingOriginalForDupe",
            404,
          ),
        );
      }
      if (await handleAuthNeeded(e, this.config)) {
        return custom(
          notFound(
            request.request,
            "Please wait, this page will reload after authentication...",
            401,
          ),
        );
      }
    }

    if (!response) {
      try {
        requestURL = decodeURIComponent(requestURL);
        requestURL += request.hash;
        // [TODO]
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (e) {
        // ignore invalid URL
      }

      return custom(
        notFoundByTypeResponse(
          request.request,
          requestURL,
          requestTS,
          this.liveRedirectOnNotFound,
        ),
      );
    } else if (response instanceof Response) {
      // custom Response, not an ArchiveResponse, just return
      return custom(response);
    }

    return { kind: "archive", response, baseUrl, requestURL, requestTS };
  }

  // capture-player: 2026-12-23 に足した（CAPTURE-24）。handleRequest の後半（記録の答えを整えて返す）。
  async finishResponse(
    request: ArchiveRequest,
    response: ArchiveResponse,
    baseUrl: string,
    requestURL: string,
    requestTS: string,
  ): Promise<Response> {
    // capture-player: 2026-11-12 に改変。本文を残さなかった文書（WARC-Truncated）は、白い頁の代わりに、
    // ビューアが出したと分かる知らせの頁を返す。画像などの部分の応答は今のまま。
    const truncated = response.headers.get(TRUNCATED_HEADER);
    // capture-player: 2026-11-12 に改変。<frame> の文書にも同じ知らせを出す（CAPTURE-245）。
    if (
      truncated &&
      (request.destination === "document" ||
        request.destination === "iframe" ||
        request.destination === "frame")
    ) {
      return truncatedNoticeResponse(requestURL, requestTS, truncated);
    }

    if (!response.noRW) {
      if (!request.isProxyOrigin) {
        response = await this.fullRewrite(
          request,
          response,
          baseUrl,
          requestURL,
          requestTS,
        );
      } else {
        response = await this.proxyRewrite(
          request,
          response,
          baseUrl,
          requestTS,
        );
      }
    }

    const range = request.headers.get("range");

    if (range && (response.status === 200 || response.status === 206)) {
      response.setRange(range);
    }

    let deleteDisposition = false;

    // add content-disposition header to always download
    if (request.mod === "dl_") {
      const orig = response.headers.get("Content-Disposition");
      if (!orig?.match(/^attachment\s*;/i)) {
        const value = await getDownloadAttachmentFilename(request, response);
        response.headers.set("Content-Disposition", `attachment; ${value}`);
      }
    } else {
      // capture-player: 2026-11-12 に改変。<frame> の文書も iframe と同じに扱う（CAPTURE-245）。
      deleteDisposition =
        request.destination === "iframe" ||
        request.destination === "frame" ||
        request.destination === "document";
    }
    return response.makeResponse(this.coHeaders, deleteDisposition);
  }

  // capture-player: 2026-12-23 に足した（CAPTURE-24）。download の要求（dl_）の、ただ 1 つの出口。
  // - 転送は、wabac が作る範囲の内の転送（WACZ を名指す形へ移す 302 など）も、記録された 3xx も、ここで辿る。
  //   ブラウザには Location を返さないので、記録の転送が外のサイトを指していても、頁は外へ移らない。
  // - 辿るのは DOWNLOAD_MAX_HOPS 回まで。輪も長い列も、この 1 つの規則で止まる。
  // - 記録を渡せない時（記録に無い・転送の先が無い・本文を残さなかった・上限）は、訳を書いた字の file を
  //   attachment で返す。頁は動かない。
  // - 記録された 2xx 以外（404・500 など）は、本文を attachment で落とす。Chrome は 2xx でない答えの
  //   attachment を落とさないので status を 200 にし、元の status を見出しと file の名に残す。
  async handleDownload(
    request: ArchiveRequest,
    event: FetchEvent,
  ): Promise<Response> {
    let current = request;
    for (let hop = 0; hop <= DOWNLOAD_MAX_HOPS; hop++) {
      const found = await this.lookupResponse(current, event);

      if (found.kind === "custom") {
        const next = this.downloadRedirectTarget(current, found.response);
        if (!next) {
          // custom の 2xx（externalSource・live proxy・blob など、記録でない 200）も、閉じる側に倒して「渡せない」に
          // する（capture-player は今どれも使わない。上流の取り込み直しで使うようになったら見直す）。
          return notInArchiveResponse(
            request,
            current,
            found.response.status === 401
              ? "the archive asked for authentication. Reload the page, then press the icon again"
              : `no archived response (${String(found.response.status)})`,
          );
        }
        current = next;
        continue;
      }

      const { response } = found;
      const truncated = response.headers.get(TRUNCATED_HEADER);
      if (truncated) {
        return notInArchiveResponse(
          request,
          current,
          `the archive did not keep the body (WARC-Truncated: ${truncated})`,
        );
      }

      if (response.status >= 300 && response.status < 400) {
        const next = this.archivedRedirectTarget(
          current,
          response,
          found.requestTS,
        );
        if (!next) {
          return notInArchiveResponse(
            request,
            current,
            `archived redirect (${String(response.status)}) without a target in the archive`,
          );
        }
        current = next;
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        const status = response.status;
        const value = await getDownloadAttachmentFilename(
          current,
          response,
          `.status-${String(status)}`,
        );
        response.headers.set("Content-Disposition", `attachment; ${value}`);
        response.headers.set(ARCHIVED_STATUS_HEADER, String(status));
        response.status = 200;
        response.statusText = "OK";
      }

      return this.finishResponse(
        current,
        response,
        found.baseUrl,
        found.requestURL,
        found.requestTS,
      );
    }
    return notInArchiveResponse(
      request,
      current,
      `more than ${String(DOWNLOAD_MAX_HOPS)} redirects`,
    );
  }

  // capture-player: 2026-12-23 に足した（CAPTURE-24）。wabac が作った転送（custom の 3xx）が、このコレクションの
  // 範囲の内を指すなら、その先の要求を返す。外を指す・転送でない時は null。
  downloadRedirectTarget(
    request: ArchiveRequest,
    response: Response,
  ): ArchiveRequest | null {
    if (response.status < 300 || response.status >= 400) {
      return null;
    }
    const location = response.headers.get("Location");
    if (!location?.startsWith(this.prefix)) {
      return null;
    }
    const next = new ArchiveRequest(
      location.slice(this.prefix.length),
      request.request,
      { isRoot: this.isRoot },
    );
    return next.url && next.mod === "dl_" ? next : null;
  }

  // capture-player: 2026-12-23 に足した（CAPTURE-24）。記録された 3xx の Location を、記録の URL に対して解き、
  // 同じ時刻・同じ WACZ で記録を引き直す要求を返す。http(s) でない・解けない時は null。
  archivedRedirectTarget(
    request: ArchiveRequest,
    response: ArchiveResponse,
    requestTS: string,
  ): ArchiveRequest | null {
    const location = response.headers.get("Location");
    if (!location) {
      return null;
    }
    let target: URL;
    try {
      target = new URL(location, request.url);
    } catch (_) {
      return null;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return null;
    }
    const page = request.pageId ? `:${request.pageId}/` : "";
    const next = new ArchiveRequest(
      `${page}${requestTS}dl_/${target.href}`,
      request.request,
      { isRoot: this.isRoot },
    );
    return next.url ? next : null;
  }

  async resolveRedirect(
    response: ArchiveResponse | Response | null,
    request: ArchiveRequest,
    event: FetchEvent,
  ) {
    let count = 0;

    while (response && isRedirectStatus(response.status)) {
      if (count++ > 5) {
        console.warn("Unsafe redirect resolving in loop");
        break;
      }

      const loc = response.headers.get("location");
      if (!loc) {
        break;
      }

      try {
        request.url = new URL(loc, request.url).href;
      } catch (_) {
        console.warn("Unsafe redirect to invalid URL");
        break;
      }

      response = await this.getReplayResponse(request, event);
      if (response) {
        response.headers.set("Content-Location", loc);
      }
    }

    return response;
  }

  async fullRewrite(
    request: ArchiveRequest,
    response: ArchiveResponse,
    baseUrl: string,
    requestURL: string,
    requestTS: string,
  ) {
    const basePrefix =
      this.prefix + (request.pageId ? `:${request.pageId}/` : "");
    const basePrefixTS = basePrefix + requestTS;
    const arResponse = response;

    // capture-player: 2026-11-14 に改変（CAPTURE-378）。乱数の記録から選んだ値を渡す断片（無ければ空）
    let randomInsert = "";
    // capture-player: 2026-11-14 に足した（CAPTURE-422）。撮った時の DPR と、画面へ環境を知らせる断片（記録が無ければ null）
    let capture: { pixelRatio: number; insert: string } | null = null;
    // capture-player: 2026-11-15 に足した（CAPTURE-147）。BrowserHive の写しの文書（主・子とも）にだけ、
    // スクリプトが足した要素（[data-capture-script]）を数えて画面へ送る断片
    const snapshotInsert = isBrowserHiveSnapshot(response.url)
      ? SCRIPT_MARKS_INSERT
      : "";
    // capture-player: 2026-12-24 に足した（CAPTURE-585）。撮った時の言語を navigator に返す断片（読めなければ空）
    let languageInsert = "";

    const headInsertFunc = (url: string) => {
      const topUrl = basePrefixTS + (requestTS ? "/" : "") + url;

      return this.makeHeadInsert(
        url,
        requestTS,
        topUrl,
        basePrefix,
        arResponse,
        request.referrer,
        randomInsert,
        capture,
        snapshotInsert,
        languageInsert,
      );
    };

    const workerInsertFunc = (isModule: boolean) => {
      const newWBWombat = `new WBWombat(
        {"prefix": "${basePrefixTS}",
         "mod": "wkr_",
         "originalURL": "${requestURL}"
        })`;

      if (isModule) {
        return `import '${this.staticPrefix}wombatWorkers.js'; if (!self.__wb_wombat) { self.__wb_wombat = ${newWBWombat} }`;
      }
      return `
      { if (!self.__wb_wombat) { self.importScripts('${this.staticPrefix}wombatWorkers.js'); \
        self.__wb_wombat = ${newWBWombat};}\
      }`;
    };

    const mod = TO_MP.includes(request.mod) ? "mp_" : request.mod;

    const noRewrite = mod === "id_" || mod === "wkrf_" || mod === "dl_";

    const prefix = basePrefixTS + mod + "/";

    const rewriteOpts = {
      baseUrl,
      responseUrl: response.url,
      prefix,
      headInsertFunc,
      workerInsertFunc,
      urlRewrite: !noRewrite,
      contentRewrite: !noRewrite,
      decode: this.config.decode,
    };

    const rewriter = new Rewriter(rewriteOpts);

    // capture-player: 2026-11-14 に足した（CAPTURE-378）。head に挿し込む HTML の文書だけ、その応答の記録を持つ WACZ の
    // 乱数の記録から、この文書の行を選ぶ。条件は rewriter.rewrite が rewriteHtml を呼ぶ条件と同じ。
    // 2026-11-14（CAPTURE-422）: 同じ WACZ の datapackage.json から撮った時の窓と DPR も読み、文書の DPR を決める。
    if (
      !noRewrite &&
      !isAjaxRequest(request) &&
      response.waczName &&
      isRandomSource(this.store) &&
      rewriter.getRewriteMode(request, response, baseUrl) === "html"
    ) {
      const lines = await getRandomLines(this.store, response.waczName);
      const selection = lines
        ? selectRandomDocument(lines, response.url, response.date)
        : null;
      if (lines) {
        randomInsert = buildRandomInsert(selection, this.staticPrefix);
      }
      const env = await getCaptureEnv(this.store, response.waczName);
      if (env) {
        const pixelRatio = chooseDocumentDpr(
          env,
          response.extraOpts?.pixelRatio,
          selection?.dpr,
        );
        capture = { pixelRatio, insert: buildEnvInsert(env, pixelRatio) };
      }
    }

    // capture-player: 2026-12-24 に足した（CAPTURE-585）。同じ条件の HTML の文書に、その応答の記録を持つ WACZ の
    // 撮った時の言語（主の文書の要求の記録の Accept-Language）を返す。乱数の記録が無い WACZ にも効く
    if (
      !noRewrite &&
      !isAjaxRequest(request) &&
      response.waczName &&
      isLanguageSource(this.store) &&
      rewriter.getRewriteMode(request, response, baseUrl) === "html"
    ) {
      const languages = await getCaptureLanguages(this.store, response.waczName);
      if (languages) {
        languageInsert = buildLanguageInsert(languages, response.url);
      }
    }

    response = await rewriter.rewrite(response, request);

    response.headers.set("Content-Security-Policy", this.csp);

    return response;
  }

  async proxyRewrite(
    request: ArchiveRequest,
    response: ArchiveResponse,
    baseUrl: string,
    requestTS: string,
  ) {
    const basePrefix =
      this.prefix + (request.pageId ? `:${request.pageId}/` : "");

    const timestamp = response.date.toISOString();

    // default to requestTS if any, otherwise us actual ts for iframe rw
    const basePrefixTS = basePrefix + (requestTS || getTS(timestamp));

    const headInsertFunc = (url: string) => {
      const presetCookieStr = this.getCookiePreset(
        response,
        request.proxyScheme,
      );

      const seconds = getSecondsStr(response.date);

      const extraOpts = response.extraOpts;

      const disableMSE = extraOpts?.disableMSE;

      return `
<!-- WB Insert -->
<script>
  const wbinfo = {};
  wbinfo.url = "${url}";
  wbinfo.request_ts = "${requestTS}";
  wbinfo.timestamp = "${timestamp}";
  wbinfo.proxyOrigin = "${request.proxyOrigin || ""}";
  wbinfo.localOrigin = "${request.localOrigin || ""}";
  wbinfo.localTLD = "${request.localTLD || ""}";
  wbinfo.proxyTLD = "${request.proxyTLD || ""}";
  wbinfo.prefix = "${basePrefixTS}";
  wbinfo.presetCookie = ${presetCookieStr};
  wbinfo.seconds = "${seconds}";
  self.__wbinfo = wbinfo;
</script>
<script src="${this.staticPrefix}wombatProxy.js"></script>
${
  this.proxyBannerUrl
    ? `
<script src="${this.proxyPrefix}${this.proxyBannerUrl}"></script>`
    : ``
}
${this.proxyCustomInsert ? this.proxyCustomInsert : ""}
${disableMSE ? DISABLE_MEDIASOURCE_SCRIPT : ""}
<!-- End WB Insert -->
    `;
    };

    const prefix = basePrefixTS + "mp_/";

    const rewriteOpts = {
      baseUrl,
      responseUrl: response.url,
      prefix,
      headInsertFunc,
      workerInsertFunc: null,
      urlRewrite: true,
      contentRewrite: true,
      decode: this.config.decode,
    };

    const extraConfig = this.config.extraConfig || {};

    const rewriter = new ProxyRewriter(rewriteOpts, request, {
      rewriteRelCanonical: extraConfig.proxyRewriteRelCanonical,
    });

    response = await rewriter.rewrite(response, request);

    return response;
  }

  getCookiePreset(response: ArchiveResponse, scheme: string) {
    let presetCookie = response.headers.get("x-wabac-preset-cookie") || "";
    const setCookie = response.headers.get("Set-Cookie");
    if (setCookie) {
      presetCookie = parseSetCookie(setCookie, scheme) + ";" + presetCookie;
    }
    return presetCookie ? JSON.stringify(presetCookie) : '""';
  }

  getCanonRedirect(request: ArchiveRequest) {
    // [TODO]
    // eslint-disable-next-line prefer-const
    let { url, timestamp, mod, referrer } = request;
    const schemeRel = url.startsWith("//");

    if (schemeRel) {
      const scheme =
        referrer && referrer.indexOf("/http://") > 0 ? "http:" : "https:";
      url = scheme + url;
    }

    try {
      const parsed = new URL(url);
      if (parsed.href !== url && !isInChromeExtension()) {
        if (parsed.pathname === "/") {
          let redirectUrl = this.prefix + timestamp + mod;
          if (timestamp || mod) {
            redirectUrl += "/";
          }
          redirectUrl += parsed.href;
          return Response.redirect(redirectUrl, 301);
          // if different due to canonical URL included, just update the URL
        } else if ((!schemeRel && url.indexOf(":443")) || url.indexOf(":80")) {
          request.url = parsed.href;
        }
      }
      // [TODO]
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (e) {
      // ignore invalid URLs, no redirect
    }

    return null;
  }

  getWrappedModuleDecl() {
    const string = `
    var wrapObj = function(name) {return (self._wb_wombat && self._wb_wombat.local_init && self._wb_wombat.local_init(name)) || self[name]; };
    if (!self.__WB_pmw) { self.__WB_pmw = function(obj) { this.__WB_source = obj; return this; } }

    const window = wrapObj("window");
    const document = wrapObj("document");
    const location = wrapObj("location");
    const top = wrapObj("top");
    const parent = wrapObj("parent");
    const frames = wrapObj("frames");
    const opener = wrapObj("opener");
    const __self = wrapObj("self");
    const __globalThis = wrapObj("globalThis");

    export { window, document, location, top, parent, frames, opener, __self as self, __globalThis as globalThis };
    `;

    const payload = new TextEncoder().encode(string);

    const status = 200;
    const statusText = "OK";
    const headers = new Headers({ "Content-Type": "application/javascript" });
    return new Response(payload, { headers, status, statusText });
  }

  getSrcDocResponse(url: string, base64str?: string) {
    const string = base64str
      ? decodeURIComponent(atob(base64str))
      : "<html><head></head><body></body></html>";
    const payload = new TextEncoder().encode(string);

    const status = 200;
    const statusText = "OK";
    const headers = new Headers({ "Content-Type": "text/html" });
    const date = new Date();
    return new ArchiveResponse({
      payload,
      status,
      statusText,
      headers,
      url,
      date,
    });
  }

  async getBlobResponse(url: string) {
    const resp = await fetch(url);

    const status = resp.status;
    const statusText = resp.statusText;
    const headers = new Headers(resp.headers);
    if (headers.get("content-type") === "application/xhtml+xml") {
      headers.set("content-type", "text/html");
    }
    const date = new Date();
    const payload = new Uint8Array(await resp.arrayBuffer());

    return new ArchiveResponse({
      payload,
      status,
      statusText,
      headers,
      url,
      date,
    });
  }

  async getReplayResponse(
    request: ArchiveRequest,
    event: FetchEvent,
  ): Promise<Response | ArchiveResponse | null> {
    let response: Response | ArchiveResponse | null =
      this.getCanonRedirect(request);

    if (response) {
      return response;
    }

    const opts = { pageId: request.pageId, noRedirect: request.isProxyOrigin };

    response = await this.store.getResource(request, this.prefix, event, opts);

    // if proxy rewrite mode, and alt origins provided, support looking up URL from one of the alt origins
    if (
      !response &&
      request.altProxyOrigins &&
      request.isProxyOrigin &&
      request.proxyOrigin &&
      request.url.startsWith(request.proxyOrigin)
    ) {
      const orig = request.url;
      for (const altOrigin of request.altProxyOrigins) {
        request.url = orig.replace(request.proxyOrigin, altOrigin);
        response = await this.store.getResource(
          request,
          this.prefix,
          event,
          opts,
        );
        if (response) {
          break;
        }
      }
    }

    return response;
  }

  async makeTopFrame(url: string, requestTS: string) {
    let baseUrl = "";

    if (this.baseFrameUrl && !this.baseFramePrefix) {
      baseUrl = this.baseFrameUrl;
    } else if (!this.isRoot && this.config.sourceUrl) {
      baseUrl = this.baseFramePrefix || "./";
      baseUrl += `?source=${this.config.sourceUrl}`;
    }

    if (baseUrl) {
      if (this.baseFrameAppendReplay) {
        baseUrl += `${requestTS}/${url}`;
      } else if (this.baseFrameHashReplay) {
        baseUrl += `#${requestTS}/${url}`;
      } else {
        const locParams = new URLSearchParams({
          url,
          ts: requestTS,
          view: "replay",
        });
        baseUrl += "#" + locParams.toString();
      }

      return Response.redirect(baseUrl);
    }

    let content = "";

    if (this.config.topTemplateUrl) {
      const resp = await fetch(this.config.topTemplateUrl);
      const topTemplate = await resp.text();
      content = topTemplate
        .replace("$URL", url)
        .replace("$TS", requestTS)
        .replace("$PREFIX", this.prefix);
    } else {
      content = `
<!DOCTYPE html>
<html>
<head>
<style>
html, body
{
  height: 100%;
  margin: 0px;
  padding: 0px;
  border: 0px;
  overflow: hidden;
}

</style>
<script src='${this.staticPrefix}wb_frame.js'> </script>

<script>
window.home = "${this.rootPrefix}";
</script>

<script src='${this.staticPrefix}default_banner.js'> </script>
<link rel='stylesheet' href='${this.staticPrefix}default_banner.css'/>

</head>
<body style="margin: 0px; padding: 0px;">
<div id="wb_iframe_div">
<iframe id="replay_iframe" name="${REPLAY_TOP_FRAME_NAME}" frameborder="0" seamless="seamless" scrolling="yes" class="wb_iframe" allow="autoplay; fullscreen"></iframe>
</div>
<script>
  var cframe = new ContentFrame({"url": "${url}",
                                 "app_prefix": "${this.prefix}",
                                 "content_prefix": "${this.prefix}",
                                 "request_ts": "${requestTS}",
                                 "iframe": "#replay_iframe"});

</script>
</body>
</html>
`;
    }

    const responseData = {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "text/html",
        "Content-Security-Policy": this.csp,
      },
    };

    return new Response(content, responseData);
  }

  makeHeadInsert(
    url: string,
    requestTS: string,
    topUrl: string,
    prefix: string,
    response: ArchiveResponse,
    referrer: string,
    // capture-player: 2026-11-14 に足した（CAPTURE-378）。空なら挿し込みは改変前と同じ
    randomInsert = "",
    // capture-player: 2026-11-14 に足した（CAPTURE-422）。null なら挿し込みは改変前と同じ
    capture: { pixelRatio: number; insert: string } | null = null,
    // capture-player: 2026-11-15 に足した（CAPTURE-147）。空なら挿し込みは改変前と同じ
    snapshotInsert = "",
    // capture-player: 2026-12-24 に足した（CAPTURE-585）。空なら挿し込みは改変前と同じ
    languageInsert = "",
  ) {
    const coll = this.name;

    const date = response.date;
    const isLive = response.isLive;
    const extraOpts = response.extraOpts;

    const seconds = getSecondsStr(date);

    const timestamp = getTS(date.toISOString());

    const urlParsed = new URL(url);

    let scheme;

    // protocol scheme (for relative urls): if not http/https, try to get actual protocol from referrer
    if (urlParsed.protocol !== "https:" && urlParsed.protocol !== "http:") {
      scheme = referrer && referrer.indexOf("/http://") > 0 ? "http" : "https";
    } else {
      scheme = urlParsed.protocol.slice(0, -1);
    }

    const presetCookieStr = this.getCookiePreset(response, scheme);

    // capture-player: 2026-11-14 に改変（CAPTURE-422）。撮った時の環境の記録が在れば、その DPR（上流は記録に値が無いと 2）
    const pixelRatio = capture
      ? capture.pixelRatio
      : extraOpts && Number(extraOpts.pixelRatio)
        ? extraOpts.pixelRatio
        : 2;

    const storage = extraOpts?.storage
      ? JSON.stringify(extraOpts.storage)
      : '""';

    const disableMSE = extraOpts?.disableMSE;

    const darkMode = extraOpts?.darkColorScheme;
    const colorScheme =
      darkMode !== undefined ? (darkMode ? "dark" : "light") : undefined;

    return `
<!-- WB Insert -->
${
  this.adblockUrl
    ? `
<link rel='stylesheet' href="${prefix}mp_/adblock:${urlParsed.hostname}"/>
<link rel='stylesheet' href="${prefix}mp_/adblock:"/>
`
    : ""
}
<style>
${
  colorScheme
    ? `
:host {
  color-scheme: ${colorScheme};
}
`
    : ``
}
body {
  font-family: inherit;
  font-size: inherit;
}
</style>
${this.injectRelCanon ? `<link rel="canonical" href="${url}"/>` : ""}
<script>
  wbinfo = {};
  wbinfo.top_url = "${topUrl}";
  // Fast Top-Frame Redirect
  if (window == window.top && wbinfo.top_url) {
    var loc = window.location.href.replace(window.location.hash, "");
    loc = decodeURI(loc);

    if (loc != decodeURI(wbinfo.top_url)) {
        window.location.href = wbinfo.top_url + window.location.hash;
    }
  }
  wbinfo.url = "${url}";
  wbinfo.timestamp = "${timestamp}";
  wbinfo.request_ts = "${requestTS}";
  wbinfo.prefix = decodeURI("${prefix}");
  wbinfo.mod = "mp_";
  wbinfo.is_framed = true;
  wbinfo.is_live = ${isLive ? "true" : "false"};
  wbinfo.coll = "${coll}";
  wbinfo.proxy_magic = "";
  wbinfo.static_prefix = "${this.staticPrefix}";
  wbinfo.enable_auto_fetch = true;
  wbinfo.presetCookie = ${presetCookieStr};
  wbinfo.storage = ${storage};
  wbinfo.isSW = true;
  wbinfo.injectDocClose = true;
  wbinfo.pixel_ratio = ${pixelRatio};
  wbinfo.convert_post_to_get = ${this.convertPostToGet};
  wbinfo.target_frame = "${REPLAY_TOP_FRAME_NAME}";
${colorScheme ? `  wbinfo.colorScheme = "${colorScheme}";` : ``}
</script>
<script src='${this.staticPrefix}wombat.js'> </script>
<script>
  wbinfo.wombat_ts = "${isLive ? timestamp : requestTS}";
  wbinfo.wombat_sec = "${seconds}";
  wbinfo.wombat_scheme = "${scheme}";
  wbinfo.wombat_host = "${urlParsed.host}";

  ${
    this.noRewritePrefixes
      ? `
  wbinfo.wombat_opts = {"no_rewrite_prefixes": ${JSON.stringify(this.noRewritePrefixes)}}`
      : `
  wbinfo.wombat_opts = {}
  `
  }

  if (window && window._WBWombatInit) {
    window._WBWombatInit(wbinfo);
  }
    ${disableMSE ? DISABLE_MEDIASOURCE_SCRIPT : ""}
</script>
${randomInsert}${languageInsert}${capture ? capture.insert : ""}${snapshotInsert}${this.injectScripts.map((script) => `<script src='${this.proxyPrefix}${script}'> </script>`).join("")}
<!-- End WB Insert -->
`;
  }
}

// capture-player: 2026-11-12 に足した。本文を残さなかった文書の代わりに見せる頁。記録の中身ではないことを書く。
function truncatedNoticeResponse(url: string, ts: string, reason: string) {
  const esc = (v: string) =>
    v.replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
          c
        ]!,
    );
  const body = `<!doctype html>
<html><head><meta charset="utf-8"><title>Body not kept</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem;max-width:42rem;line-height:1.6;color:#1f2330}
.box{border-left:4px solid #b86f00;background:#fdf1dc;padding:1rem 1.25rem}code{word-break:break-all}</style>
</head><body><div class="box">
<p><strong>The archive did not keep the body of this document.</strong></p>
<p>URL: <code>${esc(url)}</code><br>Captured: <code>${esc(ts)}</code><br>WARC-Truncated: <code>${esc(reason)}</code></p>
<p>This notice is shown by capture-player. It is not part of the archived page. An unmodified ReplayWeb.page shows an empty page here.</p>
</div></body></html>`;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      [TRUNCATED_HEADER]: reason,
    },
  });
}

// capture-player: 2026-12-23 に足した（CAPTURE-24）。download の出口が辿る転送の上限（ブラウザの 20 回より少なく）。
const DOWNLOAD_MAX_HOPS = 10;
// capture-player: 2026-12-23 に足した（CAPTURE-24）。記録された 2xx 以外を 200 で落とす時に、元の status を残す見出し。
export const ARCHIVED_STATUS_HEADER = "x-capture-player-archived-status";
// capture-player: 2026-12-23 に足した（CAPTURE-24）。記録を渡せない時の、訳の字の file の印の見出し。
export const NOT_IN_ARCHIVE_HEADER = "x-capture-player-not-in-archive";

// capture-player: 2026-12-23 に足した（CAPTURE-24）。handleRequest の前半の答え。
type LookupResult =
  | { kind: "custom"; response: Response }
  | {
      kind: "archive";
      response: ArchiveResponse;
      baseUrl: string;
      requestURL: string;
      requestTS: string;
    };

// capture-player: 2026-12-23 に足した（CAPTURE-24）
function custom(response: Response): LookupResult {
  return { kind: "custom", response };
}

// capture-player: 2026-12-23 に足した（CAPTURE-24）。記録を渡せない時に落とす、訳の字の file。頁は動かない
// （attachment）。字の file なので、撮ったサイトが決めた URL が入っても、手元で開いて動く物が無い。
// 名と URL は押した行（first）の物。転送を辿った先（last）が違えば、それも書く。
async function notInArchiveResponse(
  first: ArchiveRequest,
  last: ArchiveRequest,
  reason: string,
) {
  const value = await getDownloadAttachmentFilename(
    first,
    null,
    ".not-in-archive.txt",
  );
  const body = [
    "capture-player could not download this resource from the archive.",
    "",
    `URL: ${first.url}`,
    `Requested time: ${first.timestamp || "(none)"}`,
    ...(last.url !== first.url ? [`Last redirect target: ${last.url}`] : []),
    `Reason: ${reason}`,
    "",
    "This file was made by capture-player. It is not part of the archive.",
    "",
  ].join("\n");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; ${value}`,
      "Cache-Control": "no-store",
      [NOT_IN_ARCHIVE_HEADER]: encodeURIComponent(reason),
    },
  });
}
