import { LitElement, html, css, nothing } from "lit";
import { property } from "lit/decorators.js";
import { wrapCss } from "./misc";
import { map } from "lit/directives/map.js";
import prettyBytes from "pretty-bytes";

import type { ItemType } from "./types";

import "./components/labeled-field";
import { dateTimeFormatter } from "./utils/dateTimeFormatter";
// capture-player: 2026-12-24 に足した（CAPTURE-69）
import {
  WARC_NOT_CHECKED,
  bundleLines,
  missingPart,
  pendingPart,
  signerNotVerified,
} from "./capture-player-validation";

// ===========================================================================
class ItemInfo extends LitElement {
  @property({ type: Object })
  item: ItemType | Record<string, never> | null = null;

  @property({ type: Boolean })
  detailed = false;

  @property({ type: Boolean })
  canDelete = false;

  static get styles() {
    return wrapCss(ItemInfo.compStyles);
  }

  static get compStyles() {
    return css`
      .columns {
        width: 100%;
      }
      .column {
        word-break: break-word;
        position: relative;
      }

      :host {
        width: 100%;
        height: 100%;
        min-width: 0px;
      }

      :host(.is-list) .columns {
        display: flex !important;
        flex-direction: column;
      }

      :host(.is-list) .column {
        width: 100% !important;
        flex: 1 1 auto;
      }

      .col-title:hover {
      }
      .col-title a {
        display: block;
        height: 100%;
      }
      .column:hover > .copy,
      .col-content:hover .copy,
      .copy:hover {
        color: inherit;
      }
      .copy {
        color: black;
        margin: 0px;
        margin: -4px 0 0;
        line-height: 0.4em;
        padding: 6px;
        border-radius: 10px;
        position: absolute;
      }
      .copy:active {
        background-color: lightgray;
      }
      .col-content {
        font-family: monospace;
        font-size: 14px;
        color: #1f2937;
      }
      .minihead {
        font-size: 12px;
        line-height: 16px;
        margin-bottom: 4px;
      }
    `;
  }

  renderSource(showItemID = true) {
    const item = this.item;
    return html`
      <wr-labeled-field
        label="Source"
        copy="${item!.sourceUrl}"
        class="column is-4"
        >${item!.sourceUrl &&
        (item!.sourceUrl.startsWith("http://") ||
          item!.sourceUrl.startsWith("https://"))
          ? html` <a href="${item!.sourceUrl}">${item!.sourceUrl}</a> `
          : html` ${item!.sourceUrl}`}
        ${item!.sourceUrl && item!.sourceUrl.startsWith("googledrive://")
          ? html` <i>(${item!.filename})</i>`
          : nothing}
      </wr-labeled-field>
      ${showItemID
        ? html`<wr-labeled-field
            label="Archived Item ID"
            .copy=${item!.coll}
            class="column"
          >
            ${item!.coll || "No ID"}
          </wr-labeled-field>`
        : nothing}
      <wr-labeled-field label="Date Loaded" class="column is-2">
        ${item!.ctime
          ? dateTimeFormatter.format(new Date(item!.ctime))
          : nothing}
      </wr-labeled-field>
      <wr-labeled-field label="Total Size" class="column is-2">
        ${prettyBytes(Number(item!.totalSize || item!.size || 0))}
      </wr-labeled-field>
    `;
  }

  renderSummaryView() {
    const item = this.item;

    return html` <div class="columns">
      <div class="column col-title is-4">
        <span class="subtitle has-text-weight-bold">
          <a href="?source=${encodeURIComponent(item!.sourceUrl)}"
            >${item!.name || item!.title || item!.filename}</a
          >
        </span>
      </div>
      ${this.renderSource(false)}
    </div>`;
  }

  renderDetailed() {
    const item = this.item;

    const {
      numValid = 0,
      numInvalid = 0,
      // capture-player: 2026-11-12 に足した。署名の無い WACZ の数（wabac の multiwacz.ts）
      numUnsigned = 0,
      // capture-player: 2026-12-25 に足した。まだ照らしていない file の数（CAPTURE-590）
      numPending = 0,
      // capture-player: 2026-12-25 に足した。zip に無い file の数（CAPTURE-69）
      numMissing = 0,
      // capture-player: 2026-12-24 に足した。合本の WACZ の数（下の bundleLines が残りを言う。CAPTURE-69）
      numArchives = 0,
      // capture-player: 2026-12-25 に足した。元の WACZ を包んだ 1 つの file（CAPTURE-33）
      wrappedPackage = false,
      domain,
      certFingerprint,
      datapackageHash,
      publicKey,
      software,
    } = this.item!.verify || {};

    const certFingerprintUrl = certFingerprint
      ? `https://crt.sh/?q=${certFingerprint}`
      : "";

    // capture-player: 2026-12-25 に足した。署名した者を確かめられない訳（確かめられたら null。CAPTURE-69）
    const notVerified =
      domain || publicKey ? signerNotVerified(this.item!.verify) : null;
    // 署名した側の Package Hash と公開鍵は、署名が通った時だけ出す
    const signedSideShown = !!(this.item!.verify ?? {}).signatureValid;

    return html` <div class="columns">
      ${item!.name || item!.title
        ? html`<wr-labeled-field label="Title" class="column">
            ${item!.name || item!.title}
          </wr-labeled-field>`
        : nothing}
      <wr-labeled-field label="Filename" class="column">
        ${item!.filename}
      </wr-labeled-field>
      ${item!.resources
        ? html`<wr-labeled-field label="Files" class="column">
            <ol style="padding: revert">
              ${map(
                item!.resources,
                (resource) =>
                  html`<li>
                    <a href="${resource.path}">${resource.name + "\n"}</a>
                  </li>`,
              )}
            </ol>
          </wr-labeled-field>`
        : nothing}
      ${this.renderSource()}
      ${domain && !notVerified
        ? html`
            <wr-labeled-field label="Observed By" class="column">
              <p>${domain}</p>
              ${certFingerprintUrl
                ? html`<span
                    ><a target="_blank" href="${certFingerprintUrl}"
                      >&nbsp;View Certificate</a
                    ></span
                  >`
                : nothing}
            </wr-labeled-field>
          `
        : nothing}
      ${(domain || publicKey) && notVerified
        ? html`
            <wr-labeled-field label="Observed By" class="column">
              <p class="signer-not-verified">${notVerified}</p>
            </wr-labeled-field>
          `
        : nothing}
      ${software
        ? html`
            <wr-labeled-field label="Created With" class="column">
              ${software || "Unknown"}
            </wr-labeled-field>
          `
        : nothing}

      <wr-labeled-field label="Validation" class="column">
        ${numValid > 0 ||
        numInvalid > 0 ||
        numUnsigned > 0 ||
        numPending > 0 ||
        numMissing > 0 ||
        numArchives > 1 ||
        wrappedPackage
          ? html` <div style="display: block">
              <p>
                ${numValid} hashes
                verified${numInvalid
                  ? html`, ${numInvalid} invalid`
                  : nothing}${pendingPart(numPending)}${missingPart(
                  numMissing,
                )}${numUnsigned
                  ? wrappedPackage
                    ? html`, ${numUnsigned} inside not signed`
                    : html`, not signed`
                  : nothing}
              </p>
              ${bundleLines(this.item!.verify)}
              ${WARC_NOT_CHECKED}
            </div>`
          : html` Not Available`}
      </wr-labeled-field>

      ${this.renderBrowserHive()}

      <!-- capture-player: 2026-12-25 に改変。署名した側の hash と公開鍵は、署名が通った時だけ出す（CAPTURE-69） -->
      <wr-labeled-field
        label="Package Hash"
        class="column"
        .copy=${signedSideShown ? datapackageHash : undefined}
      >
        ${datapackageHash
          ? signedSideShown
            ? datapackageHash
            : "Not verified: the signature did not verify"
          : "Not Available"}
      </wr-labeled-field>

      <wr-labeled-field
        label="Observer Public Key"
        class="column"
        .copy=${signedSideShown ? publicKey : undefined}
      >
        ${publicKey
          ? signedSideShown
            ? publicKey
            : "Not verified: the signature did not verify"
          : "Not Available"}
      </wr-labeled-field>

      <wr-labeled-field label="Loading Mode" class="column">
        ${item!.onDemand ? "Download On-Demand" : "Fully Local"}
      </wr-labeled-field>
    </div>`;
  }

  // capture-player: 2026-11-12 に改変。BrowserHive WACZ の欄（datapackage.json の browserhive:capture）の要約を出す。
  // 上流の Archive Info は、この欄を読まない。
  renderBrowserHive() {
    const bh = this.item?.browserhive;
    if (!bh) {
      return nothing;
    }
    const missing = bh.truncated + bh.bodyless + bh.unintercepted + bh.crashed;
    return html`<wr-labeled-field label="BrowserHive" class="column">
      <div style="display: block">
      <p>
        ${bh.complete === false
          ? html`<strong>Incomplete:</strong> ${bh.truncated} body truncated,
              ${bh.bodyless} without a body, ${bh.unintercepted} not
              intercepted, ${bh.crashed} crashed`
          : missing === 0
            ? "Complete: every response body was kept"
            : html`${missing} responses not fully kept`}
      </p>
      ${bh.examples.length
        ? html`<ul style="padding: revert; word-break: break-all">
            ${map(bh.examples, (url) => html`<li>${url}</li>`)}
          </ul>`
        : nothing}
      ${bh.document ? html`<p>Document: ${bh.document}</p>` : nothing}
      ${bh.snapshots.length
        ? html`<p>Snapshots: ${bh.snapshots.join(", ")}</p>`
        : nothing}
      ${bh.viewport ? html`<p>Viewport: ${bh.viewport}</p>` : nothing}
      ${bh.signature ? html`<p>Signature policy: ${bh.signature}</p>` : nothing}
      ${bh.build || bh.browser
        ? html`<p>
            Captured with BrowserHive ${bh.build || ""}${bh.browser
              ? html` on ${bh.browser}`
              : nothing}
          </p>`
        : nothing}
      ${bh.profile
        ? html`<p><a href="${bh.profile}" target="_blank">BrowserHive WACZ Profile</a></p>`
        : nothing}
      <p>
        Pages replay with their own JavaScript. A page can still send WebRTC
        (UDP) traffic out; this viewer does not stop it.
      </p>
      </div>
    </wr-labeled-field>`;
  }

  render() {
    return this.detailed ? this.renderDetailed() : this.renderSummaryView();
  }

  onCopy(event: Event, text: string | undefined) {
    event.preventDefault();
    event.stopPropagation();
    // TODO: Fix this the next time the file is edited.
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    if (text) navigator.clipboard.writeText(text);
    return false;
  }

  // @ts-expect-error [// TODO: Fix this the next time the file is edited.] - TS7006 - Parameter 'reload' implicitly has an 'any' type.
  onPurge(reload) {
    const detail = { reload };
    this.dispatchEvent(new CustomEvent("item-purge", { detail }));
  }
}

customElements.define("wr-item-info", ItemInfo);

export { ItemInfo };
