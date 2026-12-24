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
// - bucket/signed/: signed-der.wacz の写し 2 本（a・b）と、signed-tampered.wacz・signed-changed-package.wacz の写し。
//   replay.json は正しい 2 本の合本、mixed.json は正しい 1 本と壊した 2 本の合本
//
// 変えないエントリは、元の ZIP の圧縮したバイト列をそのまま写す。何度流しても同じバイト列になる。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

const bucket = join(DIR, "bucket", PLACE);
mkdirSync(bucket, { recursive: true });
const copies: [string, string][] = [
  ["a.wacz", SIGNED],
  ["b.wacz", SIGNED],
  ["tampered.wacz", "signed-tampered.wacz"],
  ["changed-package.wacz", "signed-changed-package.wacz"],
];
for (const [name, from] of copies) writeFileSync(join(bucket, name), readFileSync(join(DIR, from)));

const bundle = (file: string, title: string, names: string[]): void => {
  const resources = names.map((name) => ({
    name,
    path: `/wacz/${PLACE}/${name}`,
    hash: `sha256:${createHash("sha256")
      .update(readFileSync(join(bucket, name)))
      .digest("hex")}`,
    crawlId: "00000000-0000-4000-8000-000000000069",
  }));
  writeFileSync(join(bucket, file), `${JSON.stringify({ title, resources }, null, 2)}\n`);
};
bundle("replay.json", "signed (CAPTURE-69)", ["a.wacz", "b.wacz"]);
bundle("mixed.json", "signed and changed (CAPTURE-69)", [
  "a.wacz",
  "tampered.wacz",
  "changed-package.wacz",
]);
