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

import { checkCidSystemInfo, predefinedCidSystem } from "../index.js";
import assert from "node:assert/strict";
import { test } from "node:test";

test("predefined CMaps use the ISO 32000-1 collections and supplements", () => {
  for (const [prefix, ordering, supplement] of [
    ["UniJIS-UTF16", "Japan1", 5],
    ["UniGB-UTF16", "GB1", 4],
    ["UniCNS-UTF16", "CNS1", 4],
    ["UniKS-UTF16", "Korea1", 2],
    ["90ms-RKSJ", "Japan1", 2],
    ["Identity", "Identity", 0],
  ]) {
    for (const suffix of ["-H", "-V"]) {
      const system = predefinedCidSystem(prefix + suffix);
      assert.deepEqual(system, { registry: "Adobe", ordering, supplement });
      assert.ok(Object.isFrozen(system));
    }
  }
  for (const name of [
    "UniJIS-UTF32-H",
    "KSCpc-EUC-V",
    "identity-h",
    "Custom",
  ]) {
    assert.equal(predefinedCidSystem(name), null);
  }
});

test("a CIDFont must match the CMap collection without exceeding its supplement", () => {
  const system = predefinedCidSystem("90ms-RKSJ-H");
  for (const [change, status] of [
    [{ supplement: 1 }, "pass"],
    [{ supplement: 2 }, "pass"],
    [{ supplement: 3 }, "fail"],
    [{ registry: "adobe" }, "fail"],
    [{ ordering: "GB1" }, "fail"],
    [{ supplement: null }, "fail"],
    [{ supplement: -1 }, "unknown"],
    [{ supplement: Symbol("unreadable") }, "unknown"],
  ]) {
    assert.equal(checkCidSystemInfo({ ...system, ...change }, system), status);
  }
  assert.equal(checkCidSystemInfo(system, null), "fail");
  assert.equal(checkCidSystemInfo(undefined, system), "unknown");
  assert.equal(
    checkCidSystemInfo({ supplement: 0 }, { supplement: 0 }),
    "unknown"
  );
});
