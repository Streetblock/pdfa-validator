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

import { checkFontFlags, repertoireVerdict } from "./font_flags.js";
import { readCidOutlines } from "./truetype.js";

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

// Selected inclusive CID ranges classified by Adobe as kanji, hanzi or
// hanja (sources in README). Indexed by the first applicable supplement.
// No inference from gaps, the encoding CMap or extracted Unicode text.
const IDEOGRAPHS = new Map([
  [
    "Japan1",
    [
      [0, 656, 656],
      [0, 1125, 7477],
      [0, 7633, 7886],
      [0, 7961, 8004],
      [0, 8266, 8267],
      [1, 8284, 8285],
      [2, 8359, 8717],
      [4, 13320, 15443],
      [5, 16779, 20316],
      [6, 21071, 23057],
    ],
  ],
  [
    "GB1",
    [
      [0, 940, 7702],
      [1, 7717, 9896],
      [2, 10072, 22126],
      [4, 22428, 29058],
      [6, 30284, 30571],
    ],
  ],
  [
    "CNS1",
    [
      [0, 281, 289],
      [0, 536, 561],
      [0, 595, 13645],
      [0, 13999, 14008],
      [0, 14056, 14062],
      [1, 14123, 17407],
      [3, 17608, 18784],
      [4, 18846, 18964],
      [5, 18965, 19087],
      [6, 19088, 19155],
      [7, 19156, 19178],
    ],
  ],
  ["Korea1", [[0, 3436, 8055]]],
]);

function supportsCidRepertoire(system) {
  return (
    system?.registry === "Adobe" &&
    IDEOGRAPHS.has(system.ordering) &&
    Number.isSafeInteger(system.supplement) &&
    system.supplement >= 0
  );
}

// ISO 32000-1, 9.7.4.2, 9.8.2 and Table 124. One proven character
// outside D.2 suffices. No set of anonymous glyphs proves standard names.
function checkCidTrueTypeRepertoire({
  flags,
  system,
  bytes,
  cidToGid,
  cidSet = null,
}) {
  const unknown = {
    status: "unknown",
    detail:
      system?.registry === "Adobe" && system.ordering === "Identity"
        ? "Adobe-Identity assigns no character meanings to CID-based glyphs. Standard Latin names are unverified."
        : "CID-based glyph selection does not establish a complete named repertoire.",
  };
  if (
    !supportsCidRepertoire(system) ||
    checkFontFlags(flags).status !== "pass" ||
    !(bytes instanceof Uint8Array)
  ) {
    return unknown;
  }
  const identity = cidToGid === "Identity";
  if (
    (!identity &&
      (!(cidToGid instanceof Uint8Array) ||
        !cidToGid.length ||
        cidToGid.length % 2 !== 0 ||
        cidToGid.length > 131072)) ||
    (cidSet !== null &&
      (!(cidSet instanceof Uint8Array) ||
        cidSet.length > 8192 ||
        !(cidSet[0] & 0x80)))
  ) {
    return unknown;
  }
  const font = readCidOutlines(bytes);
  if (!font) {
    return unknown;
  }
  const limit = identity ? font.count : cidToGid.length / 2;
  const gidAt = cid =>
    identity ? cid : (cidToGid[2 * cid] << 8) | cidToGid[2 * cid + 1];
  if (gidAt(0) !== 0) {
    return unknown;
  }
  // A single GID can be assigned to different CIDs. Decline such witnesses
  // and ensure each candidate outline is inspected at most once.
  const uses = new Uint16Array(font.count);
  if (!identity) {
    for (let cid = 1; cid < limit; cid++) {
      const gid = gidAt(cid);
      if (gid > 0 && gid < font.count) {
        uses[gid]++;
      }
    }
  }
  for (const [minimum, first, last] of IDEOGRAPHS.get(system.ordering)) {
    if (system.supplement < minimum || first >= limit) {
      break;
    }
    for (let cid = first; cid <= last && cid < limit; cid++) {
      const gid = gidAt(cid);
      if (
        (!identity && uses[gid] !== 1) ||
        (cidSet && !(cidSet[cid >> 3] & (0x80 >> (cid & 7)))) ||
        !font.hasOutline(gid)
      ) {
        continue;
      }
      return repertoireVerdict(
        flags,
        true,
        `Adobe-${system.ordering}-${system.supplement} CID ${cid} maps to embedded GID ${gid}, an ideograph outside Adobe standard Latin (Annex D.2).`
      );
    }
  }
  return unknown;
}

export {
  checkCidSystemInfo,
  checkCidTrueTypeRepertoire,
  predefinedCidSystem,
  supportsCidRepertoire,
};
