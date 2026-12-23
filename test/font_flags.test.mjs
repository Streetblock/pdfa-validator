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
import { checkFontFlags } from "../index.js";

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
  }
});
