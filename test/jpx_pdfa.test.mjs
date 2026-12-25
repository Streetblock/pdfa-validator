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
import { checkJpxPdfA, inspectJpxCodestream } from "../index.js";
import {
  grayAlphaBase64,
  rgbaBase64,
  premultipliedBase64,
} from "./jp2-fixture.mjs";

const gray = Buffer.from(grayAlphaBase64, "base64");
const rgba = Buffer.from(rgbaBase64, "base64");

function box(name, payload) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8);
  header.write(name, 4);
  return Buffer.concat([header, payload]);
}

function colr(approx, method = 1, code = 17) {
  return box("colr", Buffer.of(method, 0, approx, 0, 0, 0, code));
}

// Rebuild only jp2h. Keep the original grayscale + opacity codestream.
function header(colors, extras = [], definitions = true) {
  const parts = [
    gray.subarray(gray.indexOf("ihdr") - 4, gray.indexOf("colr") - 4),
    ...colors,
    ...extras,
  ];
  const end = gray.indexOf("jp2c") - 4;
  if (definitions) {
    parts.push(gray.subarray(gray.indexOf("cdef") - 4, end));
  }
  return Buffer.concat([
    gray.subarray(0, gray.indexOf("jp2h") - 4),
    box("jp2h", Buffer.concat(parts)),
    gray.subarray(end),
  ]);
}

function verify(bytes, pattern, hasColorSpace = false) {
  const findings = checkJpxPdfA(bytes, { hasColorSpace });
  assert.deepEqual(
    findings.map(f => f.id),
    [1, 2, 3, 4, 5].map(i => "6.2.8.3-" + i)
  );
  assert.deepEqual(
    findings.map(f => f.status),
    Array.from(pattern, key => ({ p: "pass", f: "fail", u: "unknown" })[key]),
    JSON.stringify(findings)
  );
  assert.ok(findings.every(f => f.detail.length));
  return findings;
}

test("CDEF counts colours independently of opacity and honors the byte view", () => {
  for (const [image, count] of [
    [gray, 1],
    [rgba, 3],
    [Buffer.from(premultipliedBase64, "base64"), 3],
  ]) {
    const bytes = new Uint8Array(image.length + 100).fill(255);
    bytes.set(image, 12);
    const original = bytes.slice();
    const [colors] = verify(bytes.subarray(12, 12 + image.length), "ppppp");
    assert.ok(colors.detail.includes(count + " colour channels"));
    assert.deepEqual(bytes, original);
  }
  verify(header([colr(0)], [], false), "fpppp");
});

test("incomplete or conflicting CDEF isolates the channel-count uncertainty", () => {
  for (const [offset, value] of [
    [0, 0],
    [0, 2],
    [2, 65535],
    [2, 3],
  ]) {
    const bytes = Buffer.from(gray);
    bytes.writeUInt16BE(value, bytes.indexOf("cdef") + 4 + 2 + 6 + offset);
    verify(bytes, "upppp");
  }
  verify(header([colr(0)], [box("cdef", Buffer.of(0, 0))]), "upppp");
});

test("multiple colour specifications require one APPROX=1, regardless of order", () => {
  verify(header([]), "pfuup");
  verify(header([colr(0), colr(0)]), "pfuup");
  verify(header([colr(1), colr(1)]), "pfuup");
  for (const reverse of [true, false]) {
    const boxes = [colr(1), colr(0, 1, 19)];
    verify(header(reverse ? boxes.reverse() : boxes), "ppppp");
  }
  verify(header([colr(0), colr(1, 1, 19)]), "pppfp");
  verify(header([colr(0), colr(1, 4)]), "ppfpp");
  verify(header([colr(0), box("colr", Buffer.of(1, 0))]), "puuup");
  verify(header([box("colr", Buffer.of(1, 0, 1, 0, 0, 0))]), "pppup");
  verify(header(Array(33).fill(colr(0))), "puuup");
});

test("PDF colour-space precedence is tri-state and independent of image precision", () => {
  for (const [boxes, expected, unresolved] of [
    [[colr(0, 0)], "ppfpp", "ppupp"],
    [[colr(0, 4)], "ppfpp", "ppupp"],
    [[colr(0, 1, 19)], "pppfp", "pppup"],
    [[colr(0), colr(0)], "pfuup", "puuup"],
  ]) {
    const bytes = header(boxes);
    verify(bytes, expected);
    verify(bytes, "ppppp", true);
    verify(bytes, unresolved, null);
  }
  for (const method of [2, 3]) {
    verify(header([colr(0, method, 19)]), "ppppp");
  }
  verify(
    header([colr(0, 1, 19)], [box("bpcc", Buffer.of(7, 7))], false),
    "fpppf",
    true
  );
});

test("BPC and Ssiz use unsigned low seven bits, including signed 38-bit samples", () => {
  for (const value of [0, 7, 37, 38, 127, 128, 135, 165, 166, 255]) {
    const bytes = Buffer.from(gray);
    bytes[bytes.indexOf("ihdr") + 4 + 10] = value;
    const field = bytes.indexOf("jp2c") + 4 + 42;
    bytes[field] = bytes[field + 3] = value;
    verify(bytes, (value & 127) < 38 ? "ppppp" : "ppppf");
  }
  for (const second of [7, 8]) {
    const bytes = header([colr(0)], [box("bpcc", Buffer.of(7, second))]);
    bytes[bytes.indexOf("ihdr") + 4 + 10] = 255;
    bytes[bytes.indexOf("jp2c") + 4 + 45] = second;
    verify(bytes, "ppppf");
  }
});

test("SIZ colour depth differences are violations, a header mismatch alone stays open", () => {
  const bytes = Buffer.from(rgba);
  const field = bytes.indexOf("jp2c") + 4 + 42;
  bytes[field + 9] = 8; // Only the opacity component differs.
  verify(bytes, "ppppu");
  bytes[field + 9] = 7;
  bytes[field] = 8;
  verify(bytes, "ppppf");
  bytes[field + 3] = bytes[field + 6] = bytes[field + 9] = 8;
  verify(bytes, "ppppu");
  assert.equal(inspectJpxCodestream(bytes).status, "fail");
  bytes[field + 3] = 38;
  verify(bytes, "ppppf");
});

test("unavailable, incomplete or unsupported JP2 evidence cannot pass a rule", () => {
  for (const bytes of [
    null,
    undefined,
    [],
    new Uint8Array(4 * 1024 * 1024 + 1),
    gray.subarray(0, -1),
    gray.subarray(gray.indexOf("jp2c") + 4),
    header([colr(0)], [box("cmap", Buffer.alloc(4))]),
    Buffer.concat([gray, gray.subarray(gray.indexOf("jp2c") - 4)]),
  ]) {
    verify(bytes, "uuuuu", true);
  }
  const bytes = Buffer.from(gray);
  bytes.writeUInt16BE(39, bytes.indexOf("jp2c") + 4 + 4);
  verify(bytes, "uuuuu");
});

test("the end marker is covered independently of the five header checks", () => {
  const bytes = Buffer.from(gray);
  bytes[bytes.length - 1] = 0;
  assert.equal(inspectJpxCodestream(bytes).status, "fail");
  verify(bytes, "ppppp");
});
