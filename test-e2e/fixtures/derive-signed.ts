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

/** 1 つのエントリを抜く */
const drop = (target: string, name: string): void => {
  const entries = readZip(readFileSync(join(DIR, SIGNED)));
  if (!entries.some((e) => e.name === name)) throw new Error(`${name} が無い`);
  writeFileSync(join(DIR, target), writeZip(entries.filter((e) => e.name !== name)));
};

drop("signed-no-package.wacz", "datapackage.json");
drop("signed-no-digest.wacz", "datapackage-digest.json");
// 署名の欄より前で JSON を閉じずに切る（"signedData" の前の改行を、閉じない字に替える）
derive(
  "signed-broken-digest.wacz",
  "datapackage-digest.json",
  ',\n  "signedData"',
  ',\n  "signedData\\',
);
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
