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

import { isAdobeLatinName } from "./font_flags.js";

const MAX_SFNT_TABLES = 256;
const MAX_CMAP_RECORDS = 256;
const WINDOWS_SYMBOL_PAGES = new Set([0x00, 0xf0, 0xf1, 0xf2]);

function sfntSignature(bytes) {
  return (
    (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
    (bytes[0] === 0x74 &&
      bytes[1] === 0x72 &&
      bytes[2] === 0x75 &&
      bytes[3] === 0x65)
  );
}

function readSfntTables(bytes) {
  if (bytes.length < 12 || !sfntSignature(bytes)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4);
  if (!count || count > MAX_SFNT_TABLES || 12 + count * 16 > bytes.length) {
    return null;
  }
  const tables = new Map();
  for (let i = 0; i < count; i++) {
    const offset = 12 + i * 16;
    const tag = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const start = view.getUint32(offset + 8);
    const length = view.getUint32(offset + 12);
    if (start + length > bytes.length || tables.has(tag)) {
      return null;
    }
    tables.set(tag, new DataView(view.buffer, view.byteOffset + start, length));
  }
  return tables;
}

// Check the original glyph index. Empty glyph ranges are permitted (e.g.
// space). No renderer-repaired sfnt is consulted.
function readGlyphCount(tables) {
  const head = tables?.get("head"),
    maxp = tables?.get("maxp"),
    loca = tables?.get("loca"),
    glyf = tables?.get("glyf");
  if (
    !head ||
    head.byteLength < 54 ||
    !maxp ||
    maxp.byteLength < 6 ||
    !loca ||
    !glyf
  ) {
    return null;
  }
  const count = maxp.getUint16(4);
  const format = head.getInt16(50);
  const size = format === 0 ? 2 : 4;
  if (
    !count ||
    (format !== 0 && format !== 1) ||
    loca.byteLength < (count + 1) * size
  ) {
    return null;
  }
  let previous = 0;
  for (let i = 0; i <= count; i++) {
    const offset = i * size;
    const next =
      format === 0 ? 2 * loca.getUint16(offset) : loca.getUint32(offset);
    if (
      next < previous ||
      next > glyf.byteLength ||
      (next !== previous && next - previous < 10)
    ) {
      return null;
    }
    previous = next;
  }
  return count;
}

function trueTypeGlyphCount(bytes) {
  return readGlyphCount(readSfntTables(bytes));
}

// Horizontal advances in the 1000-unit PDF text space. Glyphs after the
// last long metric share its advance, but still need their own bearing.
function readTrueTypeWidths(bytes) {
  const tables = readSfntTables(bytes);
  const glyphs = readGlyphCount(tables);
  const hhea = tables?.get("hhea");
  const hmtx = tables?.get("hmtx");
  if (
    !glyphs ||
    !hhea ||
    hhea.byteLength < 36 ||
    hhea.getUint32(0) !== 0x00010000 ||
    hhea.getInt16(32) !== 0 ||
    !hmtx
  ) {
    return null;
  }
  const units = tables.get("head").getUint16(18);
  const count = hhea.getUint16(34);
  if (
    units < 16 ||
    units > 16384 ||
    !count ||
    count > glyphs ||
    hmtx.byteLength < 4 * count + 2 * (glyphs - count)
  ) {
    return null;
  }
  return gid => {
    if (!Number.isInteger(gid) || gid < 0 || gid >= glyphs) {
      return null;
    }
    return (hmtx.getUint16(4 * Math.min(gid, count - 1)) * 1000) / units;
  };
}

function readFormat4(view, windowsSymbol) {
  const count = view.getUint16(6) / 2;
  const startAt = 16 + 2 * count;
  const deltaAt = startAt + 2 * count;
  const offsetAt = deltaAt + 2 * count;
  const glyphsAt = offsetAt + 2 * count;
  if (
    !Number.isInteger(count) ||
    count === 0 ||
    glyphsAt > view.byteLength ||
    view.getUint16(startAt - 2) !== 0
  ) {
    return null;
  }
  let previous = -1;
  let symbolPage;
  for (let i = 0; i < count; i++) {
    const start = view.getUint16(startAt + 2 * i);
    const end = view.getUint16(14 + 2 * i);
    const offset = view.getUint16(offsetAt + 2 * i);
    const firstGlyph = offsetAt + 2 * i + offset;
    if (
      start <= previous ||
      end < start ||
      (offset &&
        (offset % 2 ||
          firstGlyph < glyphsAt ||
          firstGlyph + 2 * (end - start + 1) > view.byteLength)) ||
      (i === count - 1 && (start !== 0xffff || end !== 0xffff))
    ) {
      return null;
    }
    if (windowsSymbol && start !== 0xffff) {
      const page = start >>> 8;
      if (
        !WINDOWS_SYMBOL_PAGES.has(page) ||
        page !== end >>> 8 ||
        (symbolPage !== undefined && symbolPage !== page)
      ) {
        return null;
      }
      symbolPage = page;
    }
    previous = end;
  }
  function lookup(code) {
    let low = 0;
    let high = count - 1;
    while (low <= high) {
      const i = (low + high) >>> 1;
      const start = view.getUint16(startAt + 2 * i);
      const end = view.getUint16(14 + 2 * i);
      if (code < start) {
        high = i - 1;
      } else if (code > end) {
        low = i + 1;
      } else {
        const delta = view.getInt16(deltaAt + 2 * i);
        const offset = view.getUint16(offsetAt + 2 * i);
        if (!offset) {
          return (code + delta) & 0xffff;
        }
        const gid = view.getUint16(
          offsetAt + 2 * i + offset + 2 * (code - start)
        );
        return gid ? (gid + delta) & 0xffff : 0;
      }
    }
    return 0;
  }
  if (!windowsSymbol) {
    return lookup;
  }
  // ISO 32000-1, 9.6.6.4: a (3, 0) subtable prefixes all PDF bytes
  // with the high byte of its one symbol page. FFFF is only a terminator.
  return lookup(0xffff) === 0
    ? code => lookup(((symbolPage ?? 0) << 8) | code)
    : null;
}

function readCmapSubtable(cmap, offset, kind) {
  if (offset + 6 > cmap.byteLength) {
    return null;
  }
  const format = cmap.getUint16(offset);
  const length = cmap.getUint16(offset + 2);
  if (offset + length > cmap.byteLength || cmap.getUint16(offset + 4) !== 0) {
    return null;
  }
  const view = new DataView(cmap.buffer, cmap.byteOffset + offset, length);
  if (format === 4 && length >= 24 && length % 2 === 0) {
    return readFormat4(view, kind === "symbol");
  }
  if (kind !== "symbol" && format === 0 && length === 262) {
    return code => (code < 256 ? view.getUint8(6 + code) : 0);
  }
  if (kind === "mac" && format === 6 && length >= 10) {
    const start = view.getUint16(6);
    const count = view.getUint16(8);
    if (length === 10 + count * 2 && start + count <= 256) {
      return code =>
        code >= start && code < start + count
          ? view.getUint16(10 + 2 * (code - start))
          : 0;
    }
  }
  return null;
}

function readCmapDirectory(cmap) {
  if (!cmap || cmap.byteLength < 4 || cmap.getUint16(0) !== 0) {
    return null;
  }
  const count = cmap.getUint16(2);
  const directoryEnd = 4 + 8 * count;
  if (!count || count > MAX_CMAP_RECORDS || directoryEnd > cmap.byteLength) {
    return null;
  }
  let mac, symbol;
  const windows = [];
  for (let at = 4; at < directoryEnd; at += 8) {
    const platform = cmap.getUint16(at);
    const encoding = cmap.getUint16(at + 2);
    const offset = cmap.getUint32(at + 4);
    if (platform === 1 && encoding === 0) {
      mac = mac === undefined ? offset : null;
    } else if (platform === 3 && encoding === 0) {
      symbol = symbol === undefined ? offset : null;
    } else if (platform === 3 && encoding === 1) {
      windows.push(offset);
    }
  }
  return { directoryEnd, mac, symbol, windows };
}

function readCmap(cmap, nativeEncoding) {
  const directory = readCmapDirectory(cmap);
  if (!directory || (nativeEncoding && directory.symbol !== undefined)) {
    // The Windows Symbol code does not establish a Unicode value.
    return null;
  }
  const { directoryEnd, mac, windows } = directory;
  const usesMac = nativeEncoding || !windows.length;
  if (usesMac && mac === undefined) {
    return undefined;
  }
  // Never pick a duplicate (3, 1) record by directory order. All candidates
  // must be readable and agree for the particular code. Disjoint ranges
  // bound the work to the table size, including for repeated offsets.
  const offsets = usesMac ? [mac] : [...new Set(windows)].sort((a, b) => a - b);
  const lookups = [];
  let end = directoryEnd;
  for (const offset of offsets) {
    if (offset === null || offset < end) {
      return null;
    }
    const lookup = readCmapSubtable(cmap, offset, usesMac ? "mac" : "windows");
    if (!lookup) {
      return null;
    }
    lookups.push(lookup);
    end = offset + cmap.getUint16(offset + 2);
  }
  // A format 0 byte table can establish glyph presence, but the Windows
  // Unicode BMP encoding requires a unique format 4 record in OpenType.
  const verified =
    !usesMac && windows.length === 1 && cmap.getUint16(windows[0]) === 4;
  return {
    usesMac,
    hasWindowsUnicode: usesMac ? false : verified || null,
    lookup(code) {
      const gid = lookups[0](code);
      for (let i = 1; i < lookups.length; i++) {
        if (lookups[i](code) !== gid) {
          return null;
        }
      }
      return gid;
    },
  };
}

function readPostGlyphs(post, count, standardGlyphNames) {
  if (!post) {
    return new Map();
  }
  const length = post.byteLength;
  if (length < 32) {
    return null;
  }
  const version = post.getUint32(0);
  const glyphs = new Map();
  if (version === 0x00030000 && length === 32) {
    return glyphs;
  }
  if (!Array.isArray(standardGlyphNames) || standardGlyphNames.length !== 258) {
    return null;
  }
  for (const name of standardGlyphNames) {
    if (typeof name !== "string" || !name) {
      return null;
    }
  }
  if (
    version === 0x00010000 &&
    length === 32 &&
    count === standardGlyphNames.length
  ) {
    return new Map(standardGlyphNames.map((name, gid) => [name, gid]));
  }
  if (
    version !== 0x00020000 ||
    length < 34 + 2 * count ||
    post.getUint16(32) !== count
  ) {
    return null;
  }
  const standardCount = standardGlyphNames.length;
  const customNames = [];
  let start = 34 + 2 * count;
  while (start < length && customNames.length + standardCount < 32768) {
    const size = post.getUint8(start++);
    if (!size || size > 63 || start + size > length) {
      return null;
    }
    const bytes = new Uint8Array(post.buffer, post.byteOffset + start, size);
    if (bytes.some(byte => byte < 33 || byte > 126)) {
      return null;
    }
    customNames.push(String.fromCharCode(...bytes));
    start += size;
  }
  if (start !== length) {
    return null;
  }
  for (let gid = 0; gid < count; gid++) {
    const index = post.getUint16(34 + gid * 2);
    const name =
      index < standardCount
        ? standardGlyphNames[index]
        : customNames[index - standardCount];
    if (!name) {
      return null;
    }
    glyphs.set(name, glyphs.has(name) ? null : gid);
  }
  return glyphs;
}

function readOriginalTrueType(bytes) {
  const tables = readSfntTables(bytes);
  const count = readGlyphCount(tables);
  if (!count) {
    return null;
  }
  // An original encoding must come from disjoint sfnt table ranges.
  const nonempty = [...tables.values()].filter(table => table.byteLength);
  nonempty.sort((a, b) => a.byteOffset - b.byteOffset);
  let end = bytes.byteOffset + 12 + tables.size * 16;
  for (const table of nonempty) {
    if (table.byteOffset < end) {
      return null;
    }
    end = table.byteOffset + table.byteLength;
  }
  return { tables, count };
}

// Six times the signed area of a closed TrueType contour. A line A -> B
// contributes 3(A x B), a quadratic A -> Q -> B contributes
// 2(A x Q + Q x B) + A x B. Implied midpoints are exact halves. With
// int16 coordinates and at most 65536 points the sum is exact in Number.
function contourArea6(x, y, flags, first, last) {
  let area = 0;
  for (let i = first; i <= last; i++) {
    const next = i === last ? first : i + 1;
    if (flags[i] & 1) {
      if (flags[next] & 1) {
        area += 3 * (x[i] * y[next] - y[i] * x[next]);
      }
      continue;
    }
    // Each off-curve control point owns its entire quadratic segment.
    const prev = i === first ? last : i - 1;
    const ax = flags[prev] & 1 ? x[prev] : (x[prev] + x[i]) / 2;
    const ay = flags[prev] & 1 ? y[prev] : (y[prev] + y[i]) / 2;
    const bx = flags[next] & 1 ? x[next] : (x[next] + x[i]) / 2;
    const by = flags[next] & 1 ? y[next] : (y[next] + y[i]) / 2;
    area +=
      2 * (ax * y[i] - ay * x[i] + x[i] * by - y[i] * bx) +
      (ax * by - ay * bx);
  }
  return area;
}

// A non-empty loca slot and a declared bounding box alone cannot establish
// an outline. Composite references require separate validation.
function hasSimpleOutline(glyf, start, end) {
  if (end - start < 14) {
    return false;
  }
  const contours = glyf.getInt16(start);
  const xMin = glyf.getInt16(start + 2),
    yMin = glyf.getInt16(start + 4),
    xMax = glyf.getInt16(start + 6),
    yMax = glyf.getInt16(start + 8);
  let pos = start + 10;
  if (
    contours <= 0 ||
    pos + 2 * contours + 2 > end ||
    xMin >= xMax ||
    yMin >= yMax
  ) {
    return false;
  }
  let points = 0;
  for (let i = 0; i < contours; i++, pos += 2) {
    const last = glyf.getUint16(pos);
    if (last < points) {
      return false;
    }
    points = last + 1;
  }
  pos += 2 + glyf.getUint16(pos);
  // Bound expansion of repeated flags with no coordinate data relative
  // to the glyph's own byte range, even across many candidate CIDs.
  if (pos > end || points < 3 || points > 4 * (end - start)) {
    return false;
  }
  const flags = new Uint8Array(points);
  for (let i = 0; i < points; ) {
    if (pos >= end) {
      return false;
    }
    const flag = glyf.getUint8(pos++);
    if (
      flag & 0x80 ||
      (flag & 0x40 && i && !(flags[0] & 0x40)) ||
      (flag & 8 && pos >= end)
    ) {
      return false;
    }
    const run = flag & 8 ? 1 + glyf.getUint8(pos++) : 1;
    if (i + run > points) {
      return false;
    }
    flags.fill(flag, i, i + run);
    i += run;
  }

  // X deltas precede all Y deltas. Neither accumulator resets between
  // contours. The declared extrema include off-curve control points.
  function readAxis(short, sameOrPositive, min, max) {
    const values = new Int16Array(points);
    let value = 0,
      sawMin = false,
      sawMax = false;
    for (let i = 0; i < points; i++) {
      const flag = flags[i];
      if (flag & short) {
        if (pos >= end) {
          return null;
        }
        const delta = glyf.getUint8(pos++);
        value += flag & sameOrPositive ? delta : -delta;
      } else if (!(flag & sameOrPositive)) {
        if (pos + 2 > end) {
          return null;
        }
        value += glyf.getInt16(pos);
        pos += 2;
      }
      if (value < min || value > max) {
        return null;
      }
      sawMin ||= value === min;
      sawMax ||= value === max;
      values[i] = value;
    }
    return sawMin && sawMax ? values : null;
  }
  const x = readAxis(2, 16, xMin, xMax);
  const y = x && readAxis(4, 32, yMin, yMax);
  if (!y) {
    return false;
  }
  let area = 0,
    first = 0;
  for (let i = 0; i < contours; i++) {
    const last = glyf.getUint16(start + 10 + 2 * i);
    area += contourArea6(x, y, flags, first, last);
    first = last + 1;
  }
  // Zero can mean cancellation or a retraced path. Neither proves absence.
  return area !== 0;
}

function readCidOutlines(bytes) {
  const font = readOriginalTrueType(bytes);
  if (!font) {
    return null;
  }
  const { tables, count } = font;
  const loca = tables.get("loca"),
    glyf = tables.get("glyf");
  const short = tables.get("head").getInt16(50) === 0;
  const offset = gid =>
    short ? 2 * loca.getUint16(2 * gid) : loca.getUint32(4 * gid);
  return {
    count,
    hasOutline(gid) {
      return (
        gid > 0 &&
        gid < count &&
        hasSimpleOutline(glyf, offset(gid), offset(gid + 1))
      );
    },
  };
}

// Check every supported Unicode record, even if the PDF encoding never
// selects it. A symbol-page prefix or a Mac byte is not a Unicode value.
function repertoireCmapsAgree(cmap, names, glyphsUnicode) {
  const directory = readCmapDirectory(cmap);
  if (!directory || directory.mac === null || directory.symbol === null) {
    return false;
  }
  const records = new Map();
  const encodings = new Set();
  let unicodeCount = 0;
  for (let at = 4; at < directory.directoryEnd; at += 8) {
    const platform = cmap.getUint16(at);
    const encoding = cmap.getUint16(at + 2);
    const offset = cmap.getUint32(at + 4);
    const key = platform * 65536 + encoding;
    if (encodings.has(key)) {
      return false;
    }
    encodings.add(key);
    let kind;
    if (platform === 1 && encoding === 0) {
      kind = "mac";
    } else if (platform === 3 && encoding === 0) {
      kind = "symbol";
    } else if (
      (platform === 0 && encoding <= 3) ||
      (platform === 3 && encoding === 1)
    ) {
      if (
        platform === 3 &&
        (offset + 2 > cmap.byteLength || cmap.getUint16(offset) !== 4)
      ) {
        return false;
      }
      kind = "windows";
      if (!glyphsUnicode || typeof glyphsUnicode !== "object") {
        return false;
      }
      if (!records.has(offset) && ++unicodeCount > 2) {
        return false;
      }
    } else {
      return false;
    }
    if (records.has(offset) && records.get(offset) !== kind) {
      return false;
    }
    records.set(offset, kind);
  }
  let previousEnd = directory.directoryEnd;
  for (const [offset, kind] of [...records].sort(([a], [b]) => a - b)) {
    if (offset < previousEnd) {
      return false;
    }
    const lookup = readCmapSubtable(cmap, offset, kind);
    if (!lookup) {
      return false;
    }
    const length = cmap.getUint16(offset + 2);
    previousEnd = offset + length;
    // A small format 4 table can span the entire BMP. Inspect only its
    // declared ranges and bound the work relative to the original bytes.
    let remaining = 256 + 2 * length;
    function agrees(start, end) {
      remaining -= end - start + 1;
      if (remaining < 0) {
        return false;
      }
      for (let code = start; code <= end; code++) {
        const gid = lookup(code);
        if (!gid) {
          continue;
        }
        if (gid >= names.length) {
          return false;
        }
        if (kind !== "windows") {
          continue;
        }
        if (code === 0xffff || (code >= 0xd800 && code <= 0xdfff)) {
          return false;
        }
        const name = names[gid];
        if (
          Object.hasOwn(glyphsUnicode, name)
            ? glyphsUnicode[name] !== code
            : isAdobeLatinName(name)
        ) {
          return false;
        }
      }
      return true;
    }
    const format = cmap.getUint16(offset);
    if (format === 0 || format === 6 || kind === "symbol") {
      if (!agrees(0, 255)) {
        return false;
      }
    } else if (format === 4) {
      // Segment extents and bounds were validated by readFormat4.
      const count = cmap.getUint16(offset + 6) / 2;
      for (let i = 0; i < count; i++) {
        const start = cmap.getUint16(offset + 16 + 2 * (count + i));
        const end = cmap.getUint16(offset + 14 + 2 * i);
        if (!agrees(start, end)) {
          return false;
        }
      }
    } else {
      return false;
    }
  }
  return true;
}

// post 1.0/2.0 names are indexed by GID, including unencoded glyphs.
// The lookup reader can tolerate a duplicate elsewhere in the table, but
// a repertoire needs an unambiguous name for every original glyph.
function readTrueTypeRepertoire(
  bytes,
  { standardGlyphNames, glyphsUnicode } = {}
) {
  const source = readOriginalTrueType(bytes);
  if (!source) {
    return null;
  }
  const { tables, count } = source;
  const glyphs = readPostGlyphs(tables.get("post"), count, standardGlyphNames);
  if (glyphs?.size !== count || glyphs.get(".notdef") !== 0) {
    return null;
  }
  const names = [];
  for (const [name, gid] of glyphs) {
    if (gid !== names.length || !/^[\w.]{1,63}$/.test(name)) {
      return null;
    }
    names.push(name);
  }
  const cmap = tables.get("cmap");
  if (!repertoireCmapsAgree(cmap, names, glyphsUnicode)) {
    return null;
  }
  return names;
}

// An unreadable directory cannot prove that the required native mapping
// is absent. Inspect distinct ranges once, allowing shared Unicode tables.
function verifiedOtherCmaps(cmap, directoryEnd) {
  const offsets = new Set();
  for (let at = 4; at < directoryEnd; at += 8) {
    offsets.add(cmap.getUint32(at + 4));
  }
  let end = directoryEnd;
  for (const offset of [...offsets].sort((a, b) => a - b)) {
    if (offset < end || !readCmapSubtable(cmap, offset, "windows")) {
      return false;
    }
    end = offset + cmap.getUint16(offset + 2);
  }
  return true;
}

function inspectNativeTrueType(bytes) {
  const source = readOriginalTrueType(bytes);
  const cmap = source?.tables.get("cmap");
  const directory = readCmapDirectory(cmap);
  if (!directory) {
    return null;
  }
  const { directoryEnd, mac, symbol } = directory;
  const usesMac = symbol === undefined;
  const offset = usesMac ? mac : symbol;
  if (offset === undefined) {
    return verifiedOtherCmaps(cmap, directoryEnd)
      ? { status: "missing" }
      : null;
  }
  if (!Number.isInteger(offset) || offset < directoryEnd) {
    return null;
  }
  const lookup = readCmapSubtable(cmap, offset, usesMac ? "mac" : "symbol");
  if (!lookup) {
    return null;
  }
  function index(code) {
    return Number.isInteger(code) && code >= 0 && code <= 255
      ? lookup(code)
      : null;
  }
  return {
    status: "mapped",
    usesMac,
    // GID 0 confirms an unmapped code. An index beyond the original glyph
    // count is malformed, and these glyph indexes provide no Unicode value.
    glyphIndex(code) {
      const gid = index(code);
      return gid !== null && gid < source.count ? gid : null;
    },
    isGlyphIndexOutOfRange(code) {
      const gid = index(code);
      return gid !== null && gid >= source.count;
    },
  };
}

function readSymbolicTrueType(bytes) {
  const result = inspectNativeTrueType(bytes);
  return result?.status === "mapped" ? result : null;
}

// Keep the cmap and post results separate. The caller decides which
// encoding to apply and when a name-based fallback is allowed.
function readTrueTypeMapping(
  bytes,
  { nativeEncoding = false, standardGlyphNames } = {}
) {
  const source = readOriginalTrueType(bytes);
  if (!source) {
    return null;
  }
  const { tables, count } = source;
  const table = tables.get("cmap");
  const preferred = readCmap(table, false);
  const cmap = nativeEncoding ? readCmap(table, true) : preferred;
  if (cmap === null || (nativeEncoding && !cmap)) {
    return null;
  }
  function lookup(code) {
    const limit = cmap?.usesMac ? 0xff : 0xffff;
    if (!Number.isInteger(code) || code < 0 || code > limit) {
      return null;
    }
    return cmap ? cmap.lookup(code) : 0;
  }
  let postGlyphs;
  return {
    usesMac: cmap?.usesMac ?? false,
    // A native lookup may use Macintosh even when (3, 1) is present.
    hasWindowsUnicode:
      preferred === undefined ? false : (preferred?.hasWindowsUnicode ?? null),
    glyphIndex(code) {
      const gid = lookup(code);
      return gid !== null && gid < count ? gid : null;
    },
    isGlyphIndexOutOfRange(code) {
      const gid = lookup(code);
      return gid !== null && gid >= count;
    },
    postGlyphIndex(name) {
      if (postGlyphs === undefined) {
        postGlyphs = readPostGlyphs(
          tables.get("post"),
          count,
          standardGlyphNames
        );
      }
      if (postGlyphs === null) {
        return null;
      }
      // A duplicate name is ambiguous (null), a missing name has no GID.
      const gid = postGlyphs.get(name);
      return gid === undefined ? 0 : gid;
    },
  };
}

// PDF/A-3, 6.2.11.6-2. Only for non-symbolic simple TrueType fonts.
// The caller resolves the dictionary and checks every declared glyph name,
// including unused entries and those superseded by later Differences.
function checkTrueTypeEncoding({
  baseEncoding,
  hasDifferences,
  allNamesInGlyphList,
  embedded,
  hasWindowsUnicode,
}) {
  if (
    baseEncoding !== undefined &&
    baseEncoding !== "WinAnsiEncoding" &&
    baseEncoding !== "MacRomanEncoding"
  ) {
    return {
      status: "fail",
      detail:
        "Encoding or BaseEncoding must be WinAnsiEncoding or MacRomanEncoding.",
    };
  }
  if (hasDifferences && allNamesInGlyphList === false) {
    return {
      status: "fail",
      detail: "Differences contains a name outside the Adobe Glyph List.",
    };
  }
  if (hasDifferences && embedded && hasWindowsUnicode === false) {
    return {
      status: "fail",
      detail:
        "Differences requires a Microsoft Unicode (3, 1) cmap in the embedded TrueType program.",
    };
  }
  const differencesVerified =
    hasDifferences === false ||
    (hasDifferences === true &&
      allNamesInGlyphList === true &&
      (embedded === false ||
        (embedded === true && hasWindowsUnicode === true)));
  if (baseEncoding === undefined || !differencesVerified) {
    return {
      status: "unknown",
      detail:
        "The original encoding or the required Unicode cmap could not be verified.",
    };
  }
  return {
    status: "pass",
    detail: "The non-symbolic TrueType encoding meets the PDF/A requirements.",
  };
}

// PDF/A-3, 6.2.11.6-3. A dictionary without a resolvable base is not
// evidence of absence. It cannot establish a named encoding either.
function checkSymbolicTrueTypeEncoding({ hasEncoding, baseEncoding }) {
  if (hasEncoding === false) {
    return {
      status: "pass",
      detail: "The symbolic TrueType font has no PDF Encoding entry.",
    };
  }
  if (hasEncoding === true && typeof baseEncoding === "string") {
    return {
      status: "fail",
      detail: "A symbolic TrueType font must not specify a PDF encoding.",
    };
  }
  return {
    status: "unknown",
    detail: "The symbolic font's PDF encoding could not be established.",
  };
}

// PDF/A-3, 6.2.11.6-1 and -4 count encoding records, even if they share
// bytes. The separate glyph lookup checks the codes actually rendered.
function originalCmapRecords(bytes) {
  const font = readOriginalTrueType(bytes);
  if (!font) {
    return null;
  }
  const cmap = font.tables.get("cmap");
  if (!cmap || (cmap.byteLength >= 4 && cmap.getUint32(0) === 0)) {
    return { count: 0 };
  }
  const directory = readCmapDirectory(cmap);
  if (!directory) {
    return null;
  }
  const { directoryEnd, symbol } = directory;
  let nonSymbolic = false;
  for (let at = 4; at < directoryEnd; at += 8) {
    const offset = cmap.getUint32(at + 4);
    if (offset < directoryEnd || offset + 6 > cmap.byteLength) {
      return null;
    }
    // Two copies of the same (3, 0) record are still purely symbolic.
    nonSymbolic ||= cmap.getUint16(at) !== 3 || cmap.getUint16(at + 2) !== 0;
  }
  return { count: cmap.getUint16(2), symbol, nonSymbolic };
}

function unknownCmap() {
  return {
    status: "unknown",
    detail: "The original TrueType cmap directory could not be verified.",
  };
}

function checkNonSymbolicTrueTypeCmap(bytes) {
  const records = originalCmapRecords(bytes);
  if (!records) {
    return unknownCmap();
  }
  if (!records.nonSymbolic) {
    return {
      status: "fail",
      detail:
        "The embedded non-symbolic TrueType font has no cmap encoding other than Microsoft Symbol (3, 0).",
    };
  }
  return {
    status: "pass",
    detail: "The embedded TrueType program contains a non-symbolic cmap entry.",
  };
}

function checkSymbolicTrueTypeCmap(bytes) {
  const records = originalCmapRecords(bytes);
  if (!records?.count) {
    return unknownCmap();
  }
  if (records.count !== 1 && records.symbol === undefined) {
    return {
      status: "fail",
      detail:
        "A symbolic TrueType font with multiple cmap encodings requires Microsoft Symbol (3, 0).",
    };
  }
  return {
    status: "pass",
    detail:
      "The symbolic font has one cmap encoding or a Microsoft Symbol (3, 0) record.",
  };
}

export {
  checkNonSymbolicTrueTypeCmap,
  checkSymbolicTrueTypeCmap,
  checkSymbolicTrueTypeEncoding,
  checkTrueTypeEncoding,
  inspectNativeTrueType,
  readCidOutlines,
  readSymbolicTrueType,
  readTrueTypeMapping,
  readTrueTypeRepertoire,
  readTrueTypeWidths,
  sfntSignature,
  trueTypeGlyphCount,
};
