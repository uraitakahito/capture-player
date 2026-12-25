// capture-player: 2026-11-12 に足した。DER の署名を照合できるか（上流は DER のまま WebCrypto に渡し、常に false だった）。
import test from "ava";
import fs from "node:fs";
import * as x509 from "@peculiar/x509";

import { verifyWACZSignature } from "../src/wacz/certutils";

// ブラウザでは x509 が globalThis.crypto を自分で見つける。Node の試験では渡す
x509.cryptoProvider.set(globalThis.crypto);

type SignedData = Parameters<typeof verifyWACZSignature>[0];

async function signatureMatched(name: string): Promise<unknown> {
  const json = JSON.parse(
    fs.readFileSync(`test/data/capture-player/signature-${name}.json`, "utf8"),
  ) as { signedData: SignedData };
  const results = await verifyWACZSignature(json.signedData);
  return results.find((r) => r.id === "signature")?.matched;
}

test("DER の署名を照合できる", async (t) => {
  t.is(await signatureMatched("der"), true);
});

test("1 ビット変えた DER の署名は通らない", async (t) => {
  t.is(await signatureMatched("tampered"), false);
});

test("r‖s の署名は今までどおり通る", async (t) => {
  t.is(await signatureMatched("raw"), true);
});

// capture-player: 2026-12-25 に足した（CAPTURE-69）。証明書が名乗る domain を覆うか（SAN が在れば SAN、無ければ CN）。
// 鍵と証明書は、ここで作る（試験のためだけの物。どこにも置かない）
import { certificateCovers, hostMatches } from "../src/wacz/certutils";

const ECDSA_P256 = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" } as const;

async function signedWithCert(
  subject: string,
  domain: string,
  dnsNames: string[] = [],
): Promise<SignedData> {
  const keys = await crypto.subtle.generateKey(ECDSA_P256, true, ["sign", "verify"]);
  const extensions = dnsNames.length
    ? [new x509.SubjectAlternativeNameExtension(dnsNames.map((value) => ({ type: "dns" as const, value })))]
    : [];
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: "01",
    name: subject,
    notBefore: new Date("2026-01-01T00:00:00Z"),
    notAfter: new Date("2027-01-01T00:00:00Z"),
    signingAlgorithm: ECDSA_P256,
    keys,
    extensions,
  });
  const hash = "sha256:" + "a".repeat(64);
  const sig = await crypto.subtle.sign(ECDSA_P256, keys.privateKey, new TextEncoder().encode(hash));
  return {
    hash,
    signature: Buffer.from(sig).toString("base64"),
    publicKey: "",
    domain,
    domainCert: cert.toString("pem"),
    created: "2026-12-25T00:00:00Z",
    software: "test",
  };
}

async function results(data: SignedData) {
  const r = await verifyWACZSignature(data);
  return {
    signature: r.find((x) => x.id === "signature")?.matched,
    domain: r.find((x) => x.id === "domain")?.matched,
  };
}

test("SAN の DNS 名が名乗る domain と合えば、domain の記録はその名", async (t) => {
  // SAN の 2 つ目の名で合う（覆わなければ、初めの名 first.example を記録するので、区別できる）
  const r = await results(
    await signedWithCert("CN=other.example", "signer.example", ["first.example", "signer.example"]),
  );
  t.deepEqual(r, { signature: true, domain: "signer.example" });
});

test("SAN が在るのに合わなければ、CN が合っても覆わない（SAN の初めの名を記録する）", async (t) => {
  const r = await results(await signedWithCert("CN=signer.example", "signer.example", ["other.example"]));
  t.deepEqual(r, { signature: true, domain: "other.example" });
});

test("SAN の無い証明書は、subject の中の CN で照らす（C=…, O=…, CN=x の形も）", async (t) => {
  const r = await results(await signedWithCert("C=JP, O=Test, CN=signer.example", "signer.example"));
  t.deepEqual(r, { signature: true, domain: "signer.example" });
});

test("大文字と小文字は区別しない", async (t) => {
  const r = await results(await signedWithCert("CN=x", "Signer.Example", ["signer.EXAMPLE"]));
  t.deepEqual(r, { signature: true, domain: "Signer.Example" });
});

test("ワイルドカードは左端の 1 つのラベルだけを覆う", async (t) => {
  t.is((await results(await signedWithCert("CN=x", "a.signer.example", ["*.signer.example"]))).domain, "a.signer.example");
  t.is((await results(await signedWithCert("CN=x", "signer.example", ["*.signer.example"]))).domain, "*.signer.example");
  t.is((await results(await signedWithCert("CN=x", "a.b.signer.example", ["*.signer.example"]))).domain, "*.signer.example");
});

test("hostMatches: ワイルドカードの細かい形（Node の checkHost と同じ答え）", (t) => {
  // ラベルの頭か終わりの * は受け、空にも当たる。真ん中の * は受けない
  t.true(hostMatches("b*.example.com", "buzz.example.com"));
  t.true(hostMatches("b*.example.com", "b.example.com"));
  t.false(hostMatches("b*.example.com", "abuzz.example.com"));
  t.true(hostMatches("*z.example.com", "buzz.example.com"));
  t.true(hostMatches("*z.example.com", "z.example.com"));
  t.false(hostMatches("b*z.example.com", "buzz.example.com"));
  t.false(hostMatches("xn--b*.example.com", "xn--bar.example.com"));
  t.false(hostMatches("*.com", "example.com"));
  t.false(hostMatches("a.*.example.com", "a.b.example.com"));
  t.false(hostMatches("**.example.com", "a.example.com"));
  // 名乗る名の側の * は、まるごと同じ時だけ
  t.false(hostMatches("*.example.com", "x*.example.com"));
  t.true(hostMatches("*.example.com", "*.example.com"));
  t.true(hostMatches("example.com.", "EXAMPLE.com"));
});

test("certificateCovers は SAN が在れば CN を見ない", async (t) => {
  const pem = (await signedWithCert("CN=signer.example", "signer.example", ["other.example"])).domainCert;
  const cert = new x509.X509Certificate(pem);
  t.false(certificateCovers(cert, "signer.example"));
  t.true(certificateCovers(cert, "other.example"));
});

test("公開鍵だけの署名（証明書なし）は照合し、名を確かめた記録を残さない", async (t) => {
  const P384 = { name: "ECDSA", namedCurve: "P-384", hash: "SHA-256" } as const;
  const keys = await crypto.subtle.generateKey(P384, true, ["sign", "verify"]);
  const spki = await crypto.subtle.exportKey("spki", keys.publicKey);
  const hash = "sha256:" + "b".repeat(64);
  const sig = await crypto.subtle.sign(P384, keys.privateKey, new TextEncoder().encode(hash));
  const r = await results({
    hash,
    signature: Buffer.from(sig).toString("base64"),
    publicKey: Buffer.from(spki).toString("base64"),
    domain: "claimed.example",
    domainCert: "",
    created: "2026-12-25T00:00:00Z",
    software: "test",
  });
  t.deepEqual(r, { signature: true, domain: undefined });
});
