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

// ISO 32000-1:2008, 9.8.2, Table 123. Bit positions start at 1.
const SYMBOLIC = 1 << 2;
const NONSYMBOLIC = 1 << 5;
// Defined positions are 1–4, 6, 7 and 17–19.
const DEFINED_FLAGS = 0x0007006f;

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function unavailableFlags() {
  return {
    status: "unknown",
    detail:
      "No unsigned 32-bit /Flags value was available for the font descriptor.",
  };
}

function checkFontFlags(flags) {
  if (!isUint32(flags)) {
    return unavailableFlags();
  }
  const pair = flags & (SYMBOLIC | NONSYMBOLIC);
  if (pair === SYMBOLIC || pair === NONSYMBOLIC) {
    return {
      status: "pass",
      detail: `/Flags ${flags} sets exactly one of Symbolic and Nonsymbolic.`,
    };
  }
  return {
    status: "fail",
    detail: pair
      ? `/Flags ${flags} sets both Symbolic and Nonsymbolic.`
      : `/Flags ${flags} sets neither Symbolic nor Nonsymbolic.`,
  };
}

function checkReservedFontFlags(flags) {
  if (!isUint32(flags)) {
    return unavailableFlags();
  }
  const reserved = (flags & ~DEFINED_FLAGS) >>> 0;
  if (!reserved) {
    return {
      status: "pass",
      detail: `/Flags ${flags} leaves all reserved bits clear.`,
    };
  }
  const positions = [];
  for (let index = 0; index < 32; index++) {
    if ((reserved >>> index) & 1) {
      positions.push(index + 1);
    }
  }
  return {
    status: "fail",
    detail: `/Flags ${flags} sets reserved bit${positions.length === 1 ? "" : "s"} ${positions.join(", ")}.`,
  };
}

export { checkFontFlags, checkReservedFontFlags };
