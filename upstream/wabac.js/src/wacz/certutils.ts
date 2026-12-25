import {
  toByteArray as decodeBase64,
  fromByteArray as encodeBase64,
} from "base64-js";
import { base16 } from "../utils";

import * as x509 from "@peculiar/x509";
// import { AsnParser } from "@peculiar/asn1-schema";
// import { ECDSASigValue } from "@peculiar/asn1-ecc";
//import { ASN1 } from "asn1-parser";

//import { concatChunks } from "warcio";

const SPLIT_PEM = /-{5}(BEGIN|END) .*-{5}/gm;

type VerifySigData = {
  hash: string;
  signature: string;
  publicKey: string;
  domain: string;
  domainCert: string;
  created: string;
  software: string;
};

type VerifyResult = {
  id: string;
  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expected: any;
  // [TODO]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-redundant-type-constituents
  matched: any | null;
};

export async function verifyWACZSignature({
  hash,
  signature,
  publicKey,
  domain,
  domainCert,
  created,
  software,
}: VerifySigData) {
  let domainActual;
  const results: VerifyResult[] = [];

  const signatureBuff = decodeBase64(signature);

  let publicKeyCrypto: CryptoKey;

  if (domainCert && domain && !publicKey) {
    const certs = domainCert.split("\n\n");

    const certBuffer = decodeBase64(
      // @ts-expect-error [TODO] - TS2532 - Object is possibly 'undefined'.
      certs[0].replace(SPLIT_PEM, "").replace(/\s/gm, ""),
    );

    const fingerprint = base16(
      await crypto.subtle.digest("SHA-256", certBuffer),
    );
    results.push({
      id: "certFingerprint",
      expected: fingerprint,
      matched: null,
    });

    const cert = new x509.X509Certificate(certBuffer);

    publicKeyCrypto = await cert.publicKey.export();

    const publicKeyEncoded = encodeBase64(
      new Uint8Array(cert.publicKey.rawData),
    );
    results.push({
      id: "publicKey",
      expected: publicKeyEncoded,
      matched: null,
    });

    // capture-player: 2026-12-25 に改変。証明書が名乗る domain を覆うかを、TLS のクライアントと同じ規則で照らす
    // （certificateCovers）。覆えば domain の記録の matched を名乗る domain に、覆わなければ証明書の名（SAN の初めの
    // DNS 名か CN）にする。上流は subject の頭の CN= だけを取り、比べもしなかった。この結果で、署名した者の名を出す
    // かを決める（CAPTURE-69）
    domainActual = certificateCovers(cert, domain)
      ? domain
      : (certificateNames(cert).dns[0] ?? certificateNames(cert).cn);

    //signature = parseASN1Signature(signature);
  } else {
    const ecdsaImportParams = {
      name: "ECDSA",
      namedCurve: "P-384",
    };

    results.push({ id: "publicKey", expected: publicKey, matched: null });

    publicKeyCrypto = await crypto.subtle.importKey(
      "spki",
      decodeBase64(publicKey),
      ecdsaImportParams,
      true,
      ["verify"],
    );
  }

  const ecdsaSignParams = {
    name: "ECDSA",
    hash: "SHA-256",
  };

  const encoder = new TextEncoder();

  const sigValid = await crypto.subtle.verify(
    ecdsaSignParams,
    publicKeyCrypto,
    // capture-player: 2026-11-12 に改変。DER の署名を r‖s に直してから照合する（上流は DER のまま渡し、常に false）
    derToRawSignature(signatureBuff, publicKeyCrypto),
    encoder.encode(hash),
  );

  results.push({ id: "signature", expected: true, matched: sigValid });

  if (created) {
    results.push({ id: "created", expected: created, matched: null });
  }

  if (software) {
    results.push({ id: "software", expected: software, matched: null });
  }

  if (domain) {
    results.push({ id: "domain", expected: domain, matched: domainActual });
  }

  return results;
}

// function parseASN1Signature(signature: Uint8Array) {
//   // extract r|s values from asn1
//   try {
//     const sig = AsnParser.parse(signature, ECDSASigValue);

//     const sigR = sig.r as Uint8Array;
//     const sigS = sig.s as Uint8Array;

//     const r = sigR[0] === 0 ? sigR.slice(1) : sigR;
//     const s = sigS[0] === 0 ? sigS.slice(1) : sigS;
//     signature = concatChunks([r, s], r.length + s.length);
//   } catch (se) {
//     console.log(se);
//   }

//   return signature;
// }

// function parseSignature2(signature) {
//   // extract r|s values from asn1
//     try {
//       signature = decodeBase64(signature);

//       const result = ASN1.parse(signature);
//
//       if (result && result.children && result.children.length == 2) {
//         const r = result.children[0].value;
//         const s = result.children[1].value;
//
//         signature = concatChunks([r, s], r.length + s.length);
//       }
//
//     } catch (se) {
//       console.log(se);
//     }
//
//     return signature;
//   }

// capture-player: 2026-11-12 に足した。WebCrypto の ECDSA は r‖s の形しか読まない。DER（ASN.1 の SEQUENCE { INTEGER r, INTEGER s }）で
// 来た署名は、曲線の長さに左を 0 で詰めて r‖s に直す。r‖s で来た物と、読めない物はそのまま返す。
export function derToRawSignature(
  sig: Uint8Array,
  key: CryptoKey,
): Uint8Array {
  const curve = (key.algorithm as EcKeyAlgorithm).namedCurve;
  const size = curve === "P-384" ? 48 : curve === "P-521" ? 66 : 32;
  if (sig.length === size * 2 || sig[0] !== 0x30) {
    return sig;
  }
  let i = 1;
  let len = sig[i++]!;
  if (len & 0x80) {
    const bytes = len & 0x7f;
    len = 0;
    for (let k = 0; k < bytes; k++) {
      len = (len << 8) | sig[i++]!;
    }
  }
  if (i + len !== sig.length) {
    return sig;
  }
  const ints: Uint8Array[] = [];
  for (let k = 0; k < 2; k++) {
    if (sig[i++] !== 0x02) {
      return sig;
    }
    const n = sig[i++]!;
    let v = sig.subarray(i, i + n);
    i += n;
    while (v.length > size && v[0] === 0) {
      v = v.subarray(1);
    }
    if (v.length > size) {
      return sig;
    }
    const padded = new Uint8Array(size);
    padded.set(v, size - v.length);
    ints.push(padded);
  }
  if (i !== sig.length) {
    return sig;
  }
  const out = new Uint8Array(size * 2);
  out.set(ints[0]!, 0);
  out.set(ints[1]!, size);
  return out;
}

// capture-player: 2026-12-25 に足した（CAPTURE-69）。証明書の名: SAN（subjectAltName）の DNS 名と、subject の CN。
// CN は subject の中の CN= を探す（「C=US, O=…, CN=x」の形も）
export function certificateNames(cert: x509.X509Certificate): {
  dns: string[];
  cn?: string;
} {
  const san = cert.getExtension(x509.SubjectAlternativeNameExtension);
  const dns = san
    ? san.names.items.filter((n) => n.type === "dns").map((n) => n.value)
    : [];
  const cn = /(?:^|,\s*)CN=([^,]+)/.exec(cert.subject || "")?.[1]?.trim();
  return cn === undefined ? { dns } : { dns, cn };
}

// capture-player: 2026-12-25 に足した（CAPTURE-69）。証明書が host を覆うか。Node の X509Certificate.checkHost の既定
// （OpenSSL の X509_check_host。wacz-validator が使う）と同じ規則: SAN に DNS 名が在れば、それだけを見る（CN は見ない）。
// 無ければ CN を見る。照らし方は hostMatches。答えが Node と同じになることを、openssl で作った証明書で確かめた
export function certificateCovers(
  cert: x509.X509Certificate,
  host: string,
): boolean {
  const { dns, cn } = certificateNames(cert);
  const names = dns.length ? dns : cn === undefined ? [] : [cn];
  return names.some((name) => hostMatches(name, host));
}

// 大小を区別せず、末尾の . を外して比べる。名がまるごと同じなら覆う。ワイルドカードは左端のラベルに 1 つだけ、
// ラベルの頭か終わりに在る時（「*」「b*」「*z」。「b*z」は受けない）で、空にも当たる。ラベルが 3 つより少ない名
// （「*.com」）と、xn-- で始まるラベルには使わない。host の左端のラベルは、英数字と - だけの時に当てる
export function hostMatches(pattern: string, host: string): boolean {
  const pat = pattern.toLowerCase().replace(/\.$/, "");
  const name = host.toLowerCase().replace(/\.$/, "");
  if (pat === name) {
    return true;
  }
  const p = pat.split(".");
  const h = name.split(".");
  if (p.length !== h.length || p.length < 3 || h.some((l) => l === "")) {
    return false;
  }
  const [first, ...rest] = p as [string, ...string[]];
  if (rest.some((l, k) => l.includes("*") || l !== h[k + 1])) {
    return false;
  }
  const stars = first.split("*").length - 1;
  if (stars !== 1 || first.startsWith("xn--")) {
    return false;
  }
  const [pre, post] = first.split("*") as [string, string];
  if (pre !== "" && post !== "") {
    return false;
  }
  const label = h[0]!;
  return (
    /^[a-z0-9-]+$/.test(label) &&
    label.length >= pre.length + post.length &&
    label.startsWith(pre) &&
    label.endsWith(post)
  );
}
