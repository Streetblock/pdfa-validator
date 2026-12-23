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
import { test } from "node:test";
import {
  checkFontFlags,
  checkFontRepertoire,
  checkReservedFontFlags,
} from "../index.js";

test("the entire named repertoire determines the class independently of encoding", () => {
  const latin = [
    ".notdef",
    "A",
    "space",
    "Euro",
    "minus",
    "fi",
    "fl",
    "Lslash",
    "Zcaron",
  ];
  for (const [extra, expected] of [
    [[], "pass"],
    [["Omega"], "fail"],
    [["uni0041"], "fail"],
    [["A.alt"], "fail"],
    [["apple"], "fail"],
    [["PrivateGlyph"], "fail"],
    [["PI"], "fail"],
  ]) {
    const names = Object.freeze([...latin, ...extra]);
    const finding = checkFontRepertoire(32, names);
    assert.equal(finding.status, expected);
    assert.ok(finding.detail.includes(extra.length ? "/" + extra[0] : "All 8"));
    assert.equal(checkFontRepertoire(48, names).status, expected);
    assert.equal(
      checkFontRepertoire(4, names).status,
      extra.length ? "pass" : "fail"
    );
  }
  assert.equal(checkFontRepertoire(32, ["A"]).status, "pass");
});

test("missing names and ambiguous declarations never establish a class", () => {
  for (const flags of [0, 36, null, 4.5, -1, 0x100000020]) {
    assert.equal(checkFontRepertoire(flags, ["A"]).status, "unknown");
  }
  for (const names of [
    null,
    [],
    [".notdef"],
    "A",
    ["A", "A"],
    ["A", null],
    ["Omega", ""],
    ["A", ".null", "nonmarkingreturn"],
    ["A\n"],
    ["A".repeat(128)],
    Array(65536),
  ]) {
    assert.equal(checkFontRepertoire(32, names).status, "unknown");
  }
});

test("font descriptors require exactly one of Symbolic and Nonsymbolic", () => {
  for (const [flags, status, evidence] of [
    [0, "fail", "neither"],
    [4, "pass", "exactly one"],
    [32, "pass", "exactly one"],
    [36, "fail", "both"],
  ]) {
    const finding = checkFontFlags(flags);
    assert.equal(finding.status, status);
    assert.ok(finding.detail.includes(`/Flags ${flags} `));
    assert.ok(finding.detail.includes(evidence));
    assert.match(finding.detail, /Symbolic.*Nonsymbolic/);
  }
});

test("other flags cannot change the result of the bit pair check", () => {
  for (const other of [1, 2, 64, 0x80000000, 0xffffffff - 36]) {
    assert.equal(checkFontFlags(other).status, "fail");
    assert.equal(checkFontFlags(other + 4).status, "pass");
    assert.equal(checkFontFlags(other + 32).status, "pass");
    assert.equal(checkFontFlags(other + 36).status, "fail");
  }
});

test("Table 123 distinguishes all 32 positions in a font descriptor", () => {
  const defined = new Set([1, 2, 3, 4, 6, 7, 17, 18, 19]);
  for (let bit = 1; bit <= 32; bit++) {
    const flags = 2 ** (bit - 1);
    const result = checkReservedFontFlags(flags);
    assert.equal(
      result.status,
      defined.has(bit) ? "pass" : "fail",
      `bit ${bit}`
    );
    if (!defined.has(bit)) {
      assert.equal(result.detail, `/Flags ${flags} sets reserved bit ${bit}.`);
    }
  }
});

test("reserved bit evidence excludes defined flags and preserves bit 32", () => {
  assert.equal(checkReservedFontFlags(0x0007006f).status, "pass");
  assert.deepEqual(checkReservedFontFlags(0x800000b0), {
    status: "fail",
    detail: "/Flags 2147483824 sets reserved bits 5, 8, 32.",
  });
  assert.equal(
    checkReservedFontFlags(0xffffffff).detail,
    "/Flags 4294967295 sets reserved bits 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32."
  );
});

test("reserved bits and conflicting symbol flags fail independently", () => {
  for (const pair of [0, 4, 32, 36]) {
    assert.equal(checkReservedFontFlags(pair).status, "pass");
    const flags = pair + 16;
    assert.equal(checkReservedFontFlags(flags).status, "fail");
    assert.equal(checkFontFlags(flags).status, checkFontFlags(pair).status);
  }
});

test("unavailable and malformed flags stay unknown without coercion", () => {
  for (const flags of [
    undefined,
    null,
    false,
    "4",
    [32],
    {},
    Symbol("unreadable"),
    4n,
    NaN,
    Infinity,
    -1,
    4.5,
    0x100000000,
    0x100000004,
  ]) {
    assert.equal(checkFontFlags(flags).status, "unknown");
    assert.equal(checkReservedFontFlags(flags).status, "unknown");
  }
});
