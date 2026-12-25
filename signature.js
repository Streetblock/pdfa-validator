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

// ISO 19005-3, 6.4.3. Structural checks on a PDF signature's Contents.
// No digest or signature verification, trust decisions or network access.
const CERTIFICATE = "6.4.3-2";
const SIGNERS = "6.4.3-3";
const SIGNED_DATA = [42, 134, 72, 134, 247, 13, 1, 7, 2];
const DATA = [42, 134, 72, 134, 247, 13, 1, 7, 1];
const CONTENT_TYPE = [42, 134, 72, 134, 247, 13, 1, 9, 3];
const MESSAGE_DIGEST = [42, 134, 72, 134, 247, 13, 1, 9, 4];
const SUBJECT_KEY_ID = [85, 29, 14];
const INVALID = Symbol("invalid DER");
const LIMIT = Symbol("unsupported or over budget");
const MAX_BYTES = 2 * 1024 * 1024;

function requireValue(condition) {
  if (!condition) {
    throw INVALID;
  }
}

function same(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

// A single, bounded tree, with all offsets relative to the supplied view.
// Never search arbitrary payload bytes for a certificate or a signer.
function readDer(bytes, budget, at = 0, end = bytes.length, depth = 0) {
  if (depth > 32 || --budget.nodes < 0) {
    throw LIMIT;
  }
  requireValue(at + 2 <= end);
  const start = at;
  const tag = bytes[at++];
  requireValue(tag !== 0);
  if ((tag & 31) === 31) {
    throw LIMIT;
  }
  let length = bytes[at++];
  if (length >= 128) {
    const count = length - 128;
    requireValue(
      count > 0 && count <= 3 && at + count <= end && bytes[at] !== 0,
    );
    length = 0;
    for (let i = 0; i < count; i++) {
      length = length * 256 + bytes[at++];
    }
    requireValue(length >= 128);
  }
  const stop = at + length;
  requireValue(stop <= end);
  const data = bytes.subarray(at, stop);
  const parts = [];
  if (tag & 32) {
    // Universal constructed strings and indefinite forms are not DER.
    requireValue(tag >= 64 || tag === 0x30 || tag === 0x31);
    while (at < stop) {
      const part = readDer(bytes, budget, at, stop, depth + 1);
      parts.push(part);
      at += part.encoded.length;
    }
  } else if (tag === 2) {
    requireValue(
      length > 0 &&
        !(
          length > 1 &&
          ((data[0] === 0 && data[1] < 128) ||
            (data[0] === 255 && data[1] >= 128))
        ),
    );
  } else if (tag === 6) {
    requireValue(length > 0 && data[length - 1] < 128);
    for (let i = 0; i < length; i++) {
      requireValue(data[i] !== 128 || (i > 0 && data[i - 1] >= 128));
    }
  } else if (tag === 3) {
    requireValue(
      length > 0 &&
        data[0] < 8 &&
        (length > 1 || data[0] === 0) &&
        !(data[length - 1] & ((1 << data[0]) - 1)),
    );
  } else if (tag === 1) {
    requireValue(length === 1 && (data[0] === 0 || data[0] === 255));
  } else if (tag === 5) {
    requireValue(length === 0);
  }
  return { tag, data, parts, encoded: bytes.subarray(start, stop) };
}

function value(item, tag) {
  requireValue(item?.tag === tag);
  return item.data;
}

function sequence(item, min, max = min, tag = 0x30) {
  requireValue(
    item?.tag === tag && item.parts.length >= min && item.parts.length <= max,
  );
  return item.parts;
}

function ordered(items) {
  // DER SET OF is ordered by the full encodings, including tag and length.
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1].encoded,
      b = items[i].encoded;
    let j = 0;
    while (j < a.length && j < b.length && a[j] === b[j]) j++;
    requireValue(j === a.length || (j < b.length && a[j] < b[j]));
  }
  return items;
}

function version(item) {
  const data = value(item, 2);
  requireValue(data.length === 1);
  return data[0];
}

function serial(item) {
  const data = value(item, 2);
  requireValue(data[0] < 128);
  return data;
}

function algorithm(item) {
  const [oid] = sequence(item, 1, 2);
  return value(oid, 6);
}

function name(item, allowEmpty = false) {
  for (const rdn of sequence(item, allowEmpty ? 0 : 1, Infinity)) {
    for (const pair of ordered(sequence(rdn, 1, Infinity, 0x31))) {
      const [oid] = sequence(pair, 2);
      value(oid, 6);
    }
  }
  return item;
}

function attributes(item, contentType = null) {
  requireValue(item.parts.length > 0);
  let type = false,
    digest = false;
  for (const attribute of ordered(item.parts)) {
    const [oid, values] = sequence(attribute, 2);
    const id = value(oid, 6);
    const entries = ordered(sequence(values, 1, Infinity, 0x31));
    if (same(id, CONTENT_TYPE)) {
      requireValue(
        contentType &&
          !type &&
          entries.length === 1 &&
          same(value(entries[0], 6), contentType),
      );
      type = true;
    } else if (same(id, MESSAGE_DIGEST)) {
      requireValue(
        contentType &&
          !digest &&
          entries.length === 1 &&
          value(entries[0], 4).length > 0,
      );
      digest = true;
    }
  }
  if (contentType) requireValue(type && digest);
}

// RFC 2315 §9.2 and CMS (RFC 5652 §5.3). Only direct members of the
// outer signerInfos set count. Attributes can themselves hold SignedData.
function signer(item, contentType) {
  const fields = sequence(item, 5, 7);
  const v = version(fields[0]);
  const sid = fields[1];
  let identity;
  if (v === 1) {
    const [issuer, number] = sequence(sid, 2);
    identity = { issuer: name(issuer), serial: serial(number) };
  } else {
    requireValue(v === 3 && value(sid, 0x80).length > 0);
    identity = { key: sid.data };
  }
  // RFC 5652 §5.3 only recommends inclusion in digestAlgorithms.
  algorithm(fields[2]);
  let i = 3;
  if (fields[i]?.tag === 0xa0) attributes(fields[i++], contentType);
  else requireValue(same(contentType, DATA));
  algorithm(fields[i++]);
  requireValue(value(fields[i++], 4).length > 0);
  if (fields[i]?.tag === 0xa1) attributes(fields[i++]);
  requireValue(i === fields.length);
  return identity;
}

// Validate the calendar representation without consulting the system clock.
function checkTime(time) {
  const utc = time.tag === 0x17;
  const { data } = time;
  requireValue(
    (utc || time.tag === 0x18) &&
      data.length === (utc ? 13 : 15) &&
      data.at(-1) === 90 &&
      data.subarray(0, -1).every((b) => b >= 48 && b <= 57),
  );
  const parts = String.fromCharCode(...data)
    .match(/\d\d/g)
    .map(Number);
  let year = parts.shift();
  year = utc ? year + (year < 50 ? 2000 : 1900) : 100 * year + parts.shift();
  const [month, day, hour, minute, second] = parts;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  requireValue(
    day >= 1 &&
      day <= days[month - 1] &&
      hour < 24 &&
      minute < 60 &&
      second < 60,
  );
}

// RFC 5280 §4.1. Read the issuer (not the subject), serial and optional
// SubjectKeyIdentifier only in their actual TBSCertificate positions.
function certificate(item, budget) {
  const [tbs, signature, bits] = sequence(item, 3);
  const fields = sequence(tbs, 6, 10);
  let i = 0,
    v = 0;
  if (fields[0].tag === 0xa0) {
    v = version(sequence(fields[i++], 1, 1, 0xa0)[0]);
    requireValue(v === 1 || v === 2);
  }
  const number = serial(fields[i++]);
  const sig = fields[i++];
  algorithm(sig);
  requireValue(
    same(sig.encoded, signature.encoded) && value(bits, 3).length > 1,
  );
  const issuer = name(fields[i++]);
  sequence(fields[i++], 2).forEach(checkTime);
  name(fields[i++], true);
  const [keyType, publicKey] = sequence(fields[i++], 2);
  algorithm(keyType);
  requireValue(value(publicKey, 3).length > 1);
  let key;
  if (v >= 1 && fields[i]?.tag === 0x81) i++;
  if (v >= 1 && fields[i]?.tag === 0x82) i++;
  if (v === 2 && fields[i]?.tag === 0xa3) {
    const [extensions] = sequence(fields[i++], 1, 1, 0xa3);
    for (const ext of sequence(extensions, 1, Infinity)) {
      const parts = sequence(ext, 2, 3);
      if (parts.length === 3) requireValue(value(parts[1], 1)[0] === 255);
      const data = value(parts.at(-1), 4);
      if (same(value(parts[0], 6), SUBJECT_KEY_ID)) {
        const octets = readDer(data, budget);
        requireValue(
          !key &&
            octets.encoded.length === data.length &&
            value(octets, 4).length,
        );
        key = octets.data;
      }
    }
  }
  requireValue(i === fields.length);
  return { issuer, serial: number, key };
}

function matches(sid, cert) {
  if (sid.key) return !!cert.key && same(sid.key, cert.key);
  if (!same(sid.serial, cert.serial)) return false;
  if (same(sid.issuer.encoded, cert.issuer.encoded)) return true;
  // Do not infer identity from serial alone. Distinct directory string
  // encodings and non-ASCII names may require X.501 name matching.
  const a = sid.issuer.parts,
    b = cert.issuer.parts;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].parts.length !== b[i].parts.length) return false;
    if (a[i].parts.length !== 1) continue;
    const [oid, x] = a[i].parts[0].parts;
    const [other, y] = b[i].parts[0].parts;
    if (!same(oid.data, other.data)) return false;
    const ascii = (part) =>
      [12, 19, 22].includes(part.tag) &&
      part.data.length <= 1024 &&
      part.data.every((n) => n >= 32 && n <= 126);
    const normalized = (part) =>
      String.fromCharCode(...part.data)
        .toLowerCase()
        .trim()
        .replace(/ +/g, " ");
    if (ascii(x) && ascii(y) && normalized(x) !== normalized(y)) return false;
  }
  return null;
}

function checkCertificates(items, signers, budget) {
  if (!signers.length || !items.length) return "fail";
  if (items.length > 256 || signers.length > 32) throw LIMIT;
  const certs = [];
  for (const entry of ordered(items)) {
    if (entry.tag === 0x30) certs.push(certificate(entry, budget));
    else if (![0xa0, 0xa1, 0xa2, 0xa3].includes(entry.tag)) throw INVALID;
  }
  let status = "pass";
  for (const sid of signers) {
    const results = certs.map((cert) => matches(sid, cert));
    if (results.includes(true)) continue;
    if (!results.includes(null)) return "fail";
    status = "unknown";
  }
  return status;
}

function result(id, status, detail) {
  return { id, status, detail };
}

function problem(reason) {
  if (reason !== LIMIT && reason !== INVALID) throw reason;
  return reason === LIMIT
    ? {
        status: "unknown",
        detail:
          "The signature structure exceeds the inspection limits or uses unsupported ASN.1.",
      }
    : {
        status: "fail",
        detail:
          "Contents does not contain a well-formed DER SignedData object.",
      };
}

function checkSignatureContents(bytes) {
  const budget = { nodes: 32768 };
  let certificates, signers;
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length > MAX_BYTES) throw LIMIT;
    // ContentInfo must start with a SEQUENCE, even if a different outer
    // identifier would use an otherwise unsupported high tag number.
    requireValue(bytes[0] === 0x30);
    const root = readDer(bytes, budget);
    // PDF signature writers reserve a fixed-size string for Contents.
    requireValue(bytes.subarray(root.encoded.length).every((b) => b === 0));
    const [type, content] = sequence(root, 2);
    requireValue(same(value(type, 6), SIGNED_DATA));
    const [signed] = sequence(content, 1, 1, 0xa0);
    const fields = sequence(signed, 4, 6);
    const v = version(fields[0]);
    requireValue([1, 3, 4, 5].includes(v));
    ordered(sequence(fields[1], 0, Infinity, 0x31)).forEach(algorithm);
    const info = sequence(fields[2], 1, 2);
    const contentType = value(info[0], 6);
    if (info.length === 2) value(sequence(info[1], 1, 1, 0xa0)[0], 4);
    let i = 3;
    certificates = fields[i]?.tag === 0xa0 ? fields[i++].parts : [];
    if (fields[i]?.tag === 0xa1) i++;
    requireValue(i === fields.length - 1);
    signers = ordered(sequence(fields[i], 0, Infinity, 0x31)).map((item) =>
      signer(item, contentType),
    );
    requireValue(v !== 1 || !signers.some((sid) => sid.key));
  } catch (reason) {
    const { status, detail } = problem(reason);
    return [
      result(CERTIFICATE, status, detail),
      result(SIGNERS, status, detail),
    ];
  }
  const count = signers.length;
  const one = result(
    SIGNERS,
    count === 1 ? "pass" : "fail",
    `SignedData contains ${count} top-level SignerInfo entries (expected one).`,
  );
  try {
    const status = checkCertificates(certificates, signers, budget);
    return [
      result(
        CERTIFICATE,
        status,
        {
          pass: "Each signer has a matching embedded X.509 certificate.",
          fail: "An embedded X.509 signing certificate is missing or does not match the signer.",
          unknown: "The issuer name could not be matched unambiguously.",
        }[status],
      ),
      one,
    ];
  } catch (reason) {
    const { status, detail } = problem(reason);
    return [
      result(
        CERTIFICATE,
        status,
        reason === INVALID
          ? "The embedded X.509 certificate structure is invalid."
          : detail,
      ),
      one,
    ];
  }
}

export { checkSignatureContents };
