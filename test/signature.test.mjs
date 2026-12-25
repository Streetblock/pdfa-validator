/* Copyright 2026 Streetblock
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { checkSignatureContents } from "../index.js";

// Synthetic OpenSSL SignedData for "Streetblock PDF/A fixture\n" with
// a self-issued test certificate. No PDF signature or private key required.
const original = Buffer.from(
  "MIICXAYJKoZIhvcNAQcCoIICTTCCAkkCAQExDTALBglghkgBZQMEAgEwCwYJKoZIhvcNAQcBoIIBjzCC" +
    "AYswggEyoAMCAQICAXswCgYIKoZIzj0EAwIwJTEjMCEGA1UEAwwaU3RyZWV0YmxvY2sgU3ludGhldGlj" +
    "IFRlc3QwHhcNMjYxMjI1MTUxNzE4WhcNMzYxMjIyMTUxNzE4WjAlMSMwIQYDVQQDDBpTdHJlZXRibG9j" +
    "ayBTeW50aGV0aWMgVGVzdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABMQWBOGcvtty1Vpqv61q14DB" +
    "W90ckdzvYqn9xMSavfogh6lbNZCxElyZMooYvT4QTC6lRAGuhK/Tq3bCQhKVoASjUzBRMB0GA1UdDgQW" +
    "BBSLo+vIS0W73QfgsPraNY9HIB5aizAfBgNVHSMEGDAWgBSLo+vIS0W73QfgsPraNY9HIB5aizAPBgNV" +
    "HRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0cAMEQCICQ24uOaCRyvqMOtkk+y9QV0syYoeVonA+g1Auce" +
    "ZH4bAiB+wilorVWfnjndYljHfmpkQJnBXlclgSYaL3V6Zht8sTGBlDCBkQIBATAqMCUxIzAhBgNVBAMM" +
    "GlN0cmVldGJsb2NrIFN5bnRoZXRpYyBUZXN0AgF7MAsGCWCGSAFlAwQCATAKBggqhkjOPQQDAgRHMEUC" +
    "IChnpc3w1o25KcJlzcsQ2hrIjT2scI8NEsNirPpMgtRPAiEAxz6LebIXE8TIADJteqzgICuGB1g5aawm" +
    "gQSstyogCDE=",
  "base64",
);
const section = (start, end) => original.subarray(start, end);
const cert = section(58, 457),
  signer = section(460, 608);

function der(tag, ...parts) {
  const data = Buffer.concat(parts);
  const n = data.length;
  const length = n < 128 ? [n] : n < 256 ? [129, n] : [130, n >> 8, n & 255];
  return Buffer.concat([Buffer.of(tag, ...length), data]);
}

function signed({
  certs = [cert],
  signers = [signer],
  version = 1,
  crls = [],
  info = section(41, 54),
} = {}) {
  return der(
    48,
    section(4, 15),
    der(
      160,
      der(
        48,
        Buffer.of(2, 1, version),
        section(26, 41),
        info,
        ...(certs.length ? [der(160, ...certs)] : []),
        ...crls,
        der(49, ...signers),
      ),
    ),
  );
}
function change(offset, byte) {
  const data = Buffer.from(original);
  data[offset] = byte;
  return data;
}
function verify(data, expected) {
  const findings = checkSignatureContents(data);
  assert.deepEqual(
    findings.map((f) => f.id),
    ["6.4.3-2", "6.4.3-3"],
  );
  assert.deepEqual(
    findings.map((f) => f.status),
    expected,
    JSON.stringify(findings),
  );
  assert.ok(
    findings.every((f) => f.detail && !f.detail.includes("Streetblock")),
  );
}
const ok = ["pass", "pass"],
  invalid = ["fail", "fail"],
  missing = ["fail", "pass"];
test("the public API inspects only the supplied view and accepts null padding", () => {
  assert.deepEqual(signed(), original);
  const input = Buffer.concat([
    Buffer.of(4, 3),
    original,
    Buffer.alloc(64),
    Buffer.of(5),
  ]);
  const untouched = Buffer.from(input);
  verify(input.subarray(2, -1), ok);
  verify(input.subarray(2), invalid);
  assert.deepEqual(input, untouched);
});
test("certificate presence and top-level signer count are independent", () => {
  verify(signed({ certs: [] }), missing);
  verify(signed({ signers: [] }), invalid);
  verify(signed({ signers: [signer, signer] }), ["pass", "fail"]);
  verify(signed({ signers: [signer, signer], certs: [] }), invalid);
  verify(signed({ signers: [der(48)] }), invalid);
  verify(signed({ certs: [der(48)] }), missing);
  verify(signed({ certs: [der(161, cert)] }), missing);
  verify(signed({ certs: [der(160, signer)] }), missing);
  verify(signed({ certs: [], crls: [der(161, cert)] }), missing);
});
test("match issuer and serial in TBSCertificate, independent of subject and signature bytes", () => {
  verify(change(509, 124), missing);
  verify(change(73, 122), missing);
  verify(change(99, 65), missing);
  verify(change(99, 115), ["unknown", "pass"]);
  verify(change(170, 65), ok);
  verify(change(607, 0), ok);
  verify(change(198, 4), missing);
  verify(change(219, 4), missing);
  verify(change(129, 65), missing);
});
test("CMS SubjectKeyIdentifier is taken only from the actual certificate extension", () => {
  const ski = section(302, 322);
  const keySigner = (id) =>
    der(48, Buffer.of(2, 1, 3), der(128, id), section(510, 608));
  verify(signed({ signers: [keySigner(ski)], version: 3 }), ok);
  verify(signed({ signers: [keySigner(ski)] }), invalid);
  verify(
    signed({ signers: [keySigner(Buffer.alloc(20))], version: 3 }),
    missing,
  );
  const noKey = change(297, 16).subarray(58, 457);
  verify(
    signed({ certs: [noKey], signers: [keySigner(ski)], version: 3 }),
    missing,
  );
});
test("nested SignedData in unsigned attributes does not add an outer signer", () => {
  const attribute = der(48, section(4, 15), der(49, original));
  const withTimestamp = der(48, section(463, 608), der(161, attribute));
  verify(signed({ signers: [withTimestamp] }), ok);
  verify(signed({ signers: [withTimestamp], certs: [] }), missing);
});
test("wrong DER structure, non-minimal lengths and truncated data are rejected", () => {
  for (const data of [
    Buffer.alloc(0),
    Buffer.alloc(40),
    change(0, 31),
    Buffer.of(0x7f, 1, 2, 0x99, 0xff),
    original.subarray(0, -1),
    change(14, 1),
    change(1, 128),
    change(24, 0),
    change(457, 48),
    change(460, 4),
    change(509, 255),
    change(535, 3),
    change(455, 1).subarray(0, 456),
    Buffer.concat([Buffer.of(48, 131, 0), section(2, 608)]),
    Buffer.concat([original, original]),
    der(48, der(6, Buffer.of(1)), der(160, original)),
  ])
    verify(data, invalid);
});
test("unavailable bytes, high tags and resource limits stay open", () => {
  let nested = der(48);
  for (let i = 0; i < 34; i++) nested = der(48, nested);
  for (const input of [
    undefined,
    null,
    "",
    [],
    new Uint8Array(2 * 1024 * 1024 + 1),
    nested,
    change(4, 31),
    // 32,768 empty NULL values plus the enclosing sequence exceed the node budget.
    Buffer.concat([
      Buffer.of(48, 131, 1, 0, 0),
      Buffer.alloc(65536, Buffer.of(5, 0)),
    ]),
  ]) {
    verify(input, ["unknown", "unknown"]);
  }
});

test("signed attributes bind the content type and provide one digest field", () => {
  const withAttrs = (...attrs) =>
    der(48, section(463, 523), der(160, ...attrs), section(523, 608));
  const attr = (id, value) =>
    der(
      48,
      der(6, Buffer.of(42, 134, 72, 134, 247, 13, 1, 9, id)),
      der(49, value),
    );
  const type = attr(3, section(43, 54));
  const digest = attr(4, der(4, Buffer.alloc(32)));
  verify(signed({ signers: [withAttrs(type, digest)] }), ok);
  for (const attrs of [
    [],
    [type],
    [digest],
    [type, type, digest],
    [attr(3, section(4, 15)), digest],
    [digest, type],
  ]) {
    verify(signed({ signers: [withAttrs(...attrs)] }), invalid);
  }
  verify(signed({ signers: [der(48, section(463, 608), der(161))] }), invalid);
  verify(signed({ info: der(48, section(4, 15)) }), invalid);
  // An unlisted digest algorithm may prevent cryptographic verification.
  // It does not change the identifier, certificate or number of signers.
  verify(change(40, 2), ok);
});

test("X.509 calendar dates are structural, independent of certificate trust or expiry", () => {
  for (const [t, status] of [
    ["240229120000Z", ok],
    ["230229120000Z", missing],
    ["269925121212Z", missing],
    ["260100121212Z", missing],
    ["261231240000Z", missing],
    ["261231106000Z", missing],
  ]) {
    const data = Buffer.from(original);
    data.write(t, 129, "ascii");
    verify(data, status);
  }
});
