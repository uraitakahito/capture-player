// e2e の見本（署名の後に中身を替えた WACZ と、署名した WACZ の合本）を、signed-der.wacz から書き出す（CAPTURE-69）。
//
//   node test-e2e/fixtures/derive-signed.ts
//
// どれも署名し直さない（datapackage-digest.json はそのまま。作り物の鍵は要らない）:
// - signed-changed-package.wacz: datapackage.json の wacz_version を 1.1.1 から 1.1.2 に替えた物。署名した hash と、
//   datapackage.json の実の hash が合わない
// - signed-changed-pages.wacz: pages/pages.jsonl の初めの "title":"ok" を "OK" に替えた物。datapackage.json の
//   resources の hash と、pages.jsonl の実の hash が合わない
// - signed-changed-digest.wacz: datapackage-digest.json の外側の hash の最後の字を替えた物。署名した hash
//   （signedData.hash）と合わない
// - signed-no-package.wacz: datapackage.json を抜いた物。署名が覆う物が無い
// - signed-no-digest.wacz: datapackage-digest.json を抜いた物。署名の無い物
// - signed-broken-digest.wacz: datapackage-digest.json の JSON を崩した物。署名が読めない
// - signed-broken-cert.wacz: datapackage-digest.json の証明書の base64 を崩した物。署名は読めるが照合で投げる
// - signed-broken-pages.wacz: pages/pages.jsonl の初めのページの行を JSON でなくした物。取り込みが途中で落ちる
//   （datapackage.json は照らし、pages.jsonl と索引の待つ hash を書いた後。CAPTURE-590）
// - bucket/signed/: signed-der.wacz の写し 2 本（a・b）と、signed-tampered.wacz・signed-changed-package.wacz の写し。
//   replay.json は正しい 2 本の合本、mixed.json は正しい 1 本と壊した 2 本の合本。signed-broken-pages.wacz の写し
//   （broken-pages.wacz）と、正しい 1 本と並べた broken-pages.json（CAPTURE-590）
//
// 変えないエントリは、元の ZIP の圧縮したバイト列をそのまま写す。何度流しても同じバイト列になる。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { content, readZip, replace, writeZip } from "./wacz-zip.ts";

const DIR = import.meta.dirname;
const SIGNED = "signed-der.wacz";
const PLACE = "signed";

/** 1 つのエントリの字を 1 か所だけ替える。当たらなければ止める */
const derive = (target: string, name: string, from: string, to: string): void => {
  const entries = readZip(readFileSync(join(DIR, SIGNED))).map((e) => {
    if (e.name !== name) return e;
    const text = content(e).toString("utf8");
    if (!text.includes(from)) throw new Error(`${name} に ${from} が無い`);
    return replace(e, Buffer.from(text.replace(from, to), "utf8"));
  });
  writeFileSync(join(DIR, target), writeZip(entries));
};

derive(
  "signed-changed-package.wacz",
  "datapackage.json",
  '"wacz_version": "1.1.1"',
  '"wacz_version": "1.1.2"',
);
derive("signed-changed-pages.wacz", "pages/pages.jsonl", '"title":"ok"', '"title":"OK"');
// datapackage-digest.json の外側の hash（署名した hash の前に在る、初めの 1 つ）の最後の字だけを替える
derive(
  "signed-changed-digest.wacz",
  "datapackage-digest.json",
  '"hash": "sha256:648f693c467b855ff7bc2f6abadc02bcb30d72122aeab67ed2372e2f984d7812",\n  "signedData"',
  '"hash": "sha256:648f693c467b855ff7bc2f6abadc02bcb30d72122aeab67ed2372e2f984d7813",\n  "signedData"',
);

/** 1 つのエントリを抜く */
const drop = (target: string, name: string): void => {
  const entries = readZip(readFileSync(join(DIR, SIGNED)));
  if (!entries.some((e) => e.name === name)) throw new Error(`${name} が無い`);
  writeFileSync(join(DIR, target), writeZip(entries.filter((e) => e.name !== name)));
};

drop("signed-no-package.wacz", "datapackage.json");
drop("signed-no-digest.wacz", "datapackage-digest.json");
// pages/pages.jsonl を抜いた物（datapackage.json は挙げたまま。署名は通る）。無い file を「まだ」でなく「無い」と言うか
drop("signed-no-pages.wacz", "pages/pages.jsonl");
// 署名の名乗る domain（signedData.domain）だけを替えた物。署名は hash だけを覆うので照合に通るが、証明書の CN
// （signer.example.invalid）と合わない。名を、確かめた名として出さないか
derive(
  "signed-other-domain.wacz",
  "datapackage-digest.json",
  '"domain": "signer.example.invalid",',
  '"domain": "other.example.invalid",',
);
// 署名の欄より前で JSON を閉じずに切る（"signedData" の前の改行を、閉じない字に替える）
derive(
  "signed-broken-digest.wacz",
  "datapackage-digest.json",
  ',\n  "signedData"',
  ',\n  "signedData\\',
);
// datapackage.json を JSON として読めなくした物（初めの { を消す）
derive("signed-broken-package.wacz", "datapackage.json", '{\n  "profile"', '\n  "profile"');
// 初めのページの行の title を引用符で囲まない（JSON でない。取り込みの loadPages が JSON.parse で投げる）
derive("signed-broken-pages.wacz", "pages/pages.jsonl", '"title":"ok"', '"title":ok');
// 証明書の base64 の初めを、base64 でない字に替える（署名は読めるが、照合で投げる）
derive(
  "signed-broken-cert.wacz",
  "datapackage-digest.json",
  "-----BEGIN CERTIFICATE-----\\nMIIC",
  "-----BEGIN CERTIFICATE-----\\n!!!!",
);

const bucket = join(DIR, "bucket", PLACE);
mkdirSync(bucket, { recursive: true });
const copies: [string, string][] = [
  ["a.wacz", SIGNED],
  ["b.wacz", SIGNED],
  ["tampered.wacz", "signed-tampered.wacz"],
  ["changed-package.wacz", "signed-changed-package.wacz"],
  ["broken-package.wacz", "signed-broken-package.wacz"],
  ["broken-pages.wacz", "signed-broken-pages.wacz"],
  ["other-domain.wacz", "signed-other-domain.wacz"],
  ["no-pages.wacz", "signed-no-pages.wacz"],
  // 署名の無い WACZ（snapshots.wacz の写し 2 本）。包んだ file の見本の元
  ["unsigned-1.wacz", "snapshots.wacz"],
  ["unsigned-2.wacz", "snapshots.wacz"],
];
for (const [name, from] of copies) writeFileSync(join(bucket, name), readFileSync(join(DIR, from)));

const bundle = (file: string, title: string, names: string[]): void => {
  const resources = names.map((name) => ({
    name,
    path: `/wacz/${PLACE}/${name}`,
    // 置き場に無い WACZ（missing.wacz）は hash を書かない
    ...(existsSync(join(bucket, name))
      ? {
          hash: `sha256:${createHash("sha256")
            .update(readFileSync(join(bucket, name)))
            .digest("hex")}`,
        }
      : {}),
    crawlId: "00000000-0000-4000-8000-000000000069",
  }));
  writeFileSync(join(bucket, file), `${JSON.stringify({ title, resources }, null, 2)}\n`);
};
bundle("replay.json", "signed (CAPTURE-69)", ["a.wacz", "b.wacz"]);
// 取り込めない WACZ（置き場に無い）が 1 本混ざる合本。照らせなかった WACZ は「could not be checked」
bundle("missing.json", "one missing (CAPTURE-69)", ["a.wacz", "missing.wacz"]);
// zip に無い file（pages.jsonl）の在る WACZ が混ざる合本。無効でなく、欠けた物と名指すか
bundle("missing-file.json", "one with a missing file (CAPTURE-69)", ["a.wacz", "no-pages.wacz"]);
// 取り込みが途中で落ちる WACZ が 1 本混ざる合本。落ちた WACZ の照らせない記録を「not checked yet」に数えない
bundle("broken-pages.json", "one fails in import (CAPTURE-590)", ["a.wacz", "broken-pages.wacz"]);
bundle("mixed.json", "signed and changed (CAPTURE-69)", [
  "a.wacz",
  "tampered.wacz",
  "changed-package.wacz",
]);

// pagesQueryUrl と initialPages の在る合本（capture-ledger が書く形。CAPTURE-69）。置き場ごとに replay.json と
// pages.json（/q/ が答える元）を書く。ページの行は signed-der.wacz の pages.jsonl から、`pages` に挙げた WACZ の分だけ
// 作る（挙げない WACZ は、どのページの行からも引かれない）。WACZ は bucket/signed/ の物を指す
const CRAWL = "00000000-0000-4000-8000-000000000069";
const signedPages = content(
  readZip(readFileSync(join(DIR, SIGNED))).find((e) => e.name === "pages/pages.jsonl")!,
)
  .toString("utf8")
  .split("\n")
  .filter((l) => l.trim() !== "")
  .map((l) => JSON.parse(l) as { id?: string; url?: string; ts?: string; title?: string })
  .filter((p) => p.url !== undefined);
const queryBundle = (rev: number, title: string, names: string[], pages: string[]): void => {
  const dir = join(DIR, "bucket", "org", "test", "crawls", CRAWL, `r${String(rev)}`);
  mkdirSync(dir, { recursive: true });
  const rows = pages.flatMap((filename) =>
    signedPages.map((p) => ({
      id: `${p.id!}-${filename}`,
      url: p.url!,
      ts: p.ts!,
      title: p.title ?? "",
      filename,
    })),
  );
  const resources = names.map((name) => ({
    name,
    path: `/wacz/${PLACE}/${name}`,
    ...(existsSync(join(bucket, name))
      ? {
          hash: `sha256:${createHash("sha256")
            .update(readFileSync(join(bucket, name)))
            .digest("hex")}`,
        }
      : {}),
    crawlId: CRAWL,
  }));
  const replay = {
    title,
    resources,
    initialPages: rows.map((r) => ({ ...r, isSeed: true, crawl_id: CRAWL })),
    totalPages: rows.length,
    pagesQueryUrl: `/q/org/test/crawls/${CRAWL}/r${String(rev)}/pages`,
  };
  const index = {
    version: 1,
    crawlId: CRAWL,
    rev,
    pages: rows.map((r) => ({ ...r, depth: 0, stage: null, keys: [r.url] })),
  };
  writeFileSync(join(dir, "replay.json"), `${JSON.stringify(replay, null, 2)}\n`);
  // prettier の形に合わせる（1 行に収まる配列は 1 行。printWidth は 100）
  const pagesJson = JSON.stringify(index, null, 2).replace(
    /^( +)"keys": \[\n\s+("[^"]*")\n\s+\]/gm,
    (whole: string, indent: string, key: string) => {
      const line = `${indent}"keys": [${key}]`;
      return line.length <= 100 ? line : whole;
    },
  );
  writeFileSync(join(dir, "pages.json"), `${pagesJson}\n`);
};
queryBundle(1, "signed, page query (CAPTURE-69)", ["a.wacz", "b.wacz"], ["a.wacz", "b.wacz"]);
// 壊した WACZ のページだけを引く合本と、置き場に無い WACZ が混ざる合本
queryBundle(2, "tampered, page query (CAPTURE-69)", ["a.wacz", "tampered.wacz"], ["tampered.wacz"]);
queryBundle(3, "one missing, page query (CAPTURE-69)", ["a.wacz", "missing.wacz"], ["a.wacz"]);
// datapackage.json の読めない WACZ だけの合本（照らしは落ちるが、再生は止まらない）
queryBundle(
  4,
  "broken datapackage, page query (CAPTURE-69)",
  ["broken-package.wacz"],
  ["broken-package.wacz"],
);
