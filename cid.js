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

// ISO 32000-1:2008, 9.7.5.2, Tables 118 and 119. PDF/A-3 uses the
// predefined collections here, even if a renderer can load more CMaps or
// has a newer supplement for the same name.
const PREDEFINED = new Map();
for (const [ordering, supplement, names] of [
  ["GB1", 0, ["GB-EUC-H", "GB-EUC-V", "GBpc-EUC-H", "GBpc-EUC-V"]],
  ["GB1", 2, ["GBK-EUC-H", "GBK-EUC-V", "GBKp-EUC-H", "GBKp-EUC-V"]],
  [
    "GB1",
    4,
    [
      "GBK2K-H",
      "GBK2K-V",
      "UniGB-UCS2-H",
      "UniGB-UCS2-V",
      "UniGB-UTF16-H",
      "UniGB-UTF16-V",
    ],
  ],
  [
    "CNS1",
    0,
    [
      "B5pc-H",
      "B5pc-V",
      "ETen-B5-H",
      "ETen-B5-V",
      "ETenms-B5-H",
      "ETenms-B5-V",
      "CNS-EUC-H",
      "CNS-EUC-V",
    ],
  ],
  ["CNS1", 3, ["HKscs-B5-H", "HKscs-B5-V", "UniCNS-UCS2-H", "UniCNS-UCS2-V"]],
  ["CNS1", 4, ["UniCNS-UTF16-H", "UniCNS-UTF16-V"]],
  [
    "Japan1",
    1,
    [
      "83pv-RKSJ-H",
      "90pv-RKSJ-H",
      "Add-RKSJ-H",
      "Add-RKSJ-V",
      "EUC-H",
      "EUC-V",
      "H",
      "V",
    ],
  ],
  [
    "Japan1",
    2,
    [
      "90ms-RKSJ-H",
      "90ms-RKSJ-V",
      "90msp-RKSJ-H",
      "90msp-RKSJ-V",
      "Ext-RKSJ-H",
      "Ext-RKSJ-V",
    ],
  ],
  [
    "Japan1",
    4,
    ["UniJIS-UCS2-H", "UniJIS-UCS2-V", "UniJIS-UCS2-HW-H", "UniJIS-UCS2-HW-V"],
  ],
  ["Japan1", 5, ["UniJIS-UTF16-H", "UniJIS-UTF16-V"]],
  ["Korea1", 0, ["KSC-EUC-H", "KSC-EUC-V", "KSCpc-EUC-H"]],
  [
    "Korea1",
    1,
    [
      "KSCms-UHC-H",
      "KSCms-UHC-V",
      "KSCms-UHC-HW-H",
      "KSCms-UHC-HW-V",
      "UniKS-UCS2-H",
      "UniKS-UCS2-V",
    ],
  ],
  ["Korea1", 2, ["UniKS-UTF16-H", "UniKS-UTF16-V"]],
  ["Identity", 0, ["Identity-H", "Identity-V"]],
]) {
  const system = Object.freeze({ registry: "Adobe", ordering, supplement });
  for (const name of names) {
    PREDEFINED.set(name, system);
  }
}

function predefinedCidSystem(name) {
  return PREDEFINED.get(name) ?? null;
}

function checkCidSystemInfo(font, encoding) {
  // A missing dictionary (including a non-predefined name used without a
  // stream) is different from an indirect object that could not be read.
  if (font === null || encoding === null) {
    return "fail";
  }
  for (const system of [font, encoding]) {
    if (
      typeof system !== "object" ||
      typeof system.registry !== "string" ||
      typeof system.ordering !== "string"
    ) {
      return "unknown";
    }
  }
  if (
    font.registry !== encoding.registry ||
    font.ordering !== encoding.ordering
  ) {
    return "fail";
  }
  for (const { supplement } of [font, encoding]) {
    if (supplement === undefined || supplement === null) {
      return "fail";
    }
    if (!Number.isSafeInteger(supplement) || supplement < 0) {
      return "unknown";
    }
  }
  return font.supplement <= encoding.supplement ? "pass" : "fail";
}

export { checkCidSystemInfo, predefinedCidSystem };
