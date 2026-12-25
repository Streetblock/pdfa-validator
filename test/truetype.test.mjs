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

import {
  checkCidTrueTypeRepertoire,
  checkNonSymbolicTrueTypeCmap,
  checkSymbolicTrueTypeCmap,
  checkSymbolicTrueTypeEncoding,
  checkTrueTypeEncoding,
  inspectNativeTrueType,
  readSymbolicTrueType,
  readTrueTypeMapping,
  readTrueTypeRepertoire,
  readTrueTypeWidths,
  sfntSignature,
  trueTypeGlyphCount,
} from "../index.js";
import assert from "node:assert/strict";
import { test } from "node:test";

const words = (...values) => values.flatMap(n => [(n >>> 8) & 255, n & 255]);
const zeros = n => new Uint8Array(n);
const ascii = name => new TextEncoder().encode(name);

// GID 1 consists of a single triangular contour. GID 2 is empty.
const triangle = [
  ...words(1, 0, 0, 10, 10, 2, 0),
  0x31,
  0x33,
  0x27,
  10,
  10,
  10,
];
function cidProgram(outline = triangle) {
  const end = 5 + outline.length / 2;
  return sfnt({
    loca: words(0, 5, end, end),
    glyf: [...zeros(10), ...outline],
  });
}

function cidMap(cid, gid = 1) {
  const data = zeros(2 * (cid + 1) + 2).subarray(1, -1);
  data.set(words(gid), cid * 2);
  return data;
}

function checkCid(cid, overrides = {}) {
  return checkCidTrueTypeRepertoire({
    system: { registry: "Adobe", ordering: "Japan1", supplement: 0 },
    flags: 4,
    cidToGid: cidMap(cid),
    bytes: cidProgram(),
    ...overrides,
  });
}

test("CID ideographs prove Symbolic in the declared collection and supplement", () => {
  for (const [ordering, minimum, first, last] of [
    ["Japan1", 0, 1125, 7477],
    ["Japan1", 1, 8284, 8285],
    ["Japan1", 6, 21071, 23057],
    ["GB1", 0, 940, 7702],
    ["GB1", 6, 30284, 30571],
    ["CNS1", 0, 595, 13645],
    ["CNS1", 7, 19156, 19178],
    ["Korea1", 0, 3436, 8055],
  ]) {
    const system = { registry: "Adobe", ordering, supplement: minimum };
    for (const cid of [first, last]) {
      const { status, detail } = checkCid(cid, { system, flags: 68 });
      assert.equal(status, "pass", detail);
      assert.ok(
        detail.includes(
          `Adobe-${ordering}-${minimum} CID ${cid} maps to embedded GID 1`
        )
      );
      assert.equal(checkCid(cid, { system, flags: 32 }).status, "fail");
      if (minimum) {
        assert.equal(
          checkCid(cid, { system: { ...system, supplement: minimum - 1 } })
            .status,
          "unknown"
        );
      }
    }
    assert.equal(checkCid(last + 1, { system }).status, "unknown");
  }
});

test("CID identity needs a known descendant and an actual nonempty glyph", () => {
  const cid = 1125;
  const head = zeros(54);
  head[51] = 1;
  const loca = zeros(4 * (cid + 2));
  loca.set(words(0, triangle.length), 4 * (cid + 1));
  const bytes = sfnt({
    head,
    loca,
    maxp: words(1, 0, cid + 1),
    glyf: triangle,
  });
  const input = { bytes, cidToGid: "Identity" };
  assert.equal(checkCid(cid, input).status, "pass");
  assert.equal(
    checkCid(cid, { ...input, cidToGid: undefined }).status,
    "unknown"
  );
  const cidSet = zeros(1 + (cid >> 3));
  cidSet[0] = 0x80;
  cidSet[cid >> 3] = 0x02;
  assert.equal(checkCid(cid, { ...input, cidSet }).status, "unknown");
  cidSet[cid >> 3] = 0x04;
  assert.equal(checkCid(cid, { ...input, cidSet }).status, "pass");
  assert.equal(
    checkCid(cid, { cidToGid: cidMap(cid, cid), bytes }).status,
    "pass"
  );
});

test("CID witnesses require real coordinate extents and nonzero signed area", () => {
  const repeated = [...triangle.slice(0, 14), 0x31, 0x3f, 1];
  for (const [label, outline] of [
    ["one point", [...triangle.slice(0, -3), 0, 0, 0]],
    ["flat", [...triangle.slice(0, -3), 10, 10, 0]],
    ["outside the box", [...triangle.slice(0, -3), 11, 11, 10]],
    ["loose box", [...triangle.slice(0, -3), 9, 9, 10]],
    ["diagonal", [...repeated, 5, 5, 5, 5, 0]],
    // (0,0) -> (10,0) -> (10,10) -> (10,0) -> close.
    ["retraced", [
      ...words(1, 0, 0, 10, 10, 3, 0),
      0x31, 0x33, 0x35, 0x15, 10, 10, 10, 0,
    ]],
    ["late overlap flag", triangle.with(15, 0x73)],
  ]) {
    const bytes = cidProgram(outline);
    for (const flags of [4, 32]) {
      assert.equal(checkCid(1125, { flags, bytes }).status, "unknown", label);
    }
  }
});

test("CID contours decode repeated flags, signed deltas and quadratic curves", () => {
  for (const outline of [
    triangle.with(14, 0x71),
    [...triangle.slice(0, 14), 0x31, 0x3f, 1, 10, 0, 0, 10, 0],
    // Two signed 16-bit streams, with negative origins and deltas.
    [
      ...words(1, -500, -400, 500, 300, 2, 0),
      0x09, 2,
      ...words(-500, 1000, -500, -400, 0, 700),
    ],
    // All points off curve. The implied on-curve points are midpoints.
    [...words(1, 0, 0, 9, 7, 2, 0), 0x30, 0x32, 0x26, 9, 9, 7],
    // The control point reaches y=10 even though the curve does not.
    [...words(1, 0, 0, 10, 10, 2, 0), 0x31, 0x36, 0x17, 5, 5, 10, 10, 0],
  ]) {
    const bytes = cidProgram(outline);
    const original = bytes.slice();
    assert.equal(checkCid(1125, { flags: 4, bytes }).status, "pass");
    assert.equal(checkCid(1125, { flags: 32, bytes }).status, "fail");
    assert.deepEqual(bytes, original);
  }
});

test("CID area includes all contours and the actual quadratic segments", () => {
  // (0,0) Q(3,6) (6,0) has area -12. The second contour is a triangle
  // of area 3h. Treating the control polygon as the curve gives -18.
  for (const h of [4, 6]) {
    const bytes = cidProgram([
      ...words(2, 0, 0, 6, 6, 2, 5, 0),
      1, 0, 1, 1, 1, 1,
      ...words(0, 3, 3, -6, 6, -6, 0, 6, -6, 0, 0, h),
    ]);
    assert.equal(checkCid(1125, { bytes }).status, h === 4 ? "unknown" : "pass");
    assert.equal(
      checkCid(1125, { bytes, flags: 32 }).status,
      h === 4 ? "unknown" : "fail"
    );
  }
});

test("CID repeated point work is bounded by the individual glyph size", () => {
  // The same triangle in 22 bytes, with 88 or 89 expanded points.
  for (const n of [86, 87]) {
    const bytes = cidProgram([
      ...words(1, 0, 0, 10, 10, n + 1, 0),
      0x39, n - 1, 0x33, 0x27, 10, 10, 10, 0,
    ]);
    assert.equal(
      checkCid(1125, { bytes }).status,
      n === 86 ? "pass" : "unknown"
    );
  }
});

test("an invalid CID outline cannot hide a later independent witness", () => {
  const cidToGid = cidMap(1126, 2);
  cidToGid.set(words(1), 2 * 1125);
  const bytes = sfnt({
    loca: words(0, 0, 10, 20),
    glyf: [...triangle.slice(0, -3), 0, 0, 0, ...triangle],
  });
  for (const flags of [4, 32]) {
    const result = checkCid(1125, { flags, bytes, cidToGid });
    assert.equal(result.status, flags === 4 ? "pass" : "fail");
    assert.match(result.detail, /CID 1126 maps to embedded GID 2/);
  }
});

test("ambiguous, malformed and incomplete CID evidence cannot decide either class", () => {
  for (const cid of [0, 34, 1124, 7478, 8284, 65535]) {
    assert.equal(checkCid(cid).status, "unknown");
  }
  const system = { registry: "Adobe", ordering: "Japan1", supplement: 0 };
  const alias = cidMap(1125);
  alias[69] = 1;
  const notdef = cidMap(1125);
  notdef[1] = 1;
  const odd = cidMap(1126).subarray(0, -1);
  odd[2251] = 1;
  for (const overrides of [
    ...[0, 36, -1, null].map(flags => ({ flags })),
    ...[
      null,
      undefined,
      { ...system, registry: "Other" },
      { ...system, ordering: "Identity" },
      { ...system, supplement: -1 },
      { ...system, supplement: 0.1 },
    ].map(s => ({ system: s })),
    ...[
      null,
      "Other",
      odd,
      alias,
      notdef,
      cidMap(1125, 0),
      cidMap(1125, 2),
      cidMap(1125, 3),
      cidMap(65536),
    ].map(cidToGid => ({ cidToGid })),
    ...[zeros(0), zeros(8193), [1], Uint8Array.of(128)].map(cidSet => ({
      cidSet,
    })),
    { bytes: null },
    { bytes: cidProgram().subarray(0, -1) },
    ...[
      zeros(10),
      words(-1, 0, 0, 12, 12),
      [...words(1, 0, 0, 10, 10, 0, 0), 0x31, 0],
      [...words(1, 0, 0, 0, 10), ...triangle.slice(10)],
      [...triangle.slice(0, 14), 0x39, 2],
      triangle.slice(0, -2),
      [...triangle.slice(0, 14), 0x39, 3],
      [...triangle.slice(0, 14), 0x31, 0x39],
      [...triangle.slice(0, 12), 0, 50, ...triangle.slice(14)],
    ].map(glyph => ({ bytes: cidProgram(glyph) })),
  ]) {
    assert.equal(checkCid(1125, overrides).status, "unknown");
  }
});

// Only the fields consumed by the parser are populated. GID 2 is empty.
function sfnt(overrides = {}) {
  const tables = Object.entries({
    head: zeros(54),
    maxp: words(1, 0, 3),
    loca: words(0, 5, 10, 10),
    glyf: zeros(20),
    ...overrides,
  });
  let start = 12 + 16 * tables.length;
  const size = tables.reduce((n, [, bytes]) => n + bytes.length, start);
  const bytes = zeros(size + 10).subarray(5, 5 + size);
  bytes.set(words(1, 0, tables.length));
  for (const [i, [tag, data]] of tables.entries()) {
    const record = 12 + 16 * i;
    bytes.set(ascii(tag), record);
    bytes.set(words(0, start, 0, data.length), record + 8);
    bytes.set(data, start);
    start += data.length;
  }
  return bytes;
}

function metrics(units = 2048, count = 2) {
  const head = zeros(54);
  head.set(words(units), 18);
  const hhea = zeros(36);
  hhea.set(words(1, 0));
  hhea.set(words(count), 34);
  return { head, hhea, hmtx: words(0, -8, 1025, 37, 0) };
}

test("horizontal advances use the original GID and preserve fractional PDF units", () => {
  const data = sfnt(metrics());
  const original = data.slice();
  const lookup = readTrueTypeWidths(data);
  assert.equal(lookup(0), 0);
  assert.equal(lookup(1), 500.48828125);
  assert.equal(lookup(2), lookup(1));
  for (const gid of [-1, 1.1, 3, 65535, null, NaN, "1"]) {
    assert.equal(lookup(gid), null);
  }
  assert.deepEqual(data, original);
  const full = { ...metrics(1000, 3), hmtx: words(0, 1, 2, 3, 40000, 5) };
  assert.equal(readTrueTypeWidths(sfnt(full))(2), 40000);
});

test("invalid or truncated horizontal metrics cannot establish widths", () => {
  const valid = metrics();
  for (const overrides of [
    {},
    metrics(15),
    metrics(16385),
    metrics(1000, 0),
    metrics(1000, 4),
    { ...valid, hhea: zeros(35) },
    { ...valid, hhea: zeros(36) },
    { ...valid, hmtx: valid.hmtx.slice(0, -1) },
    { ...valid, loca: words(0, 1, 2, 3) },
  ]) {
    assert.equal(readTrueTypeWidths(sfnt(overrides)), null);
  }
  const data = sfnt(valid);
  for (let i = 0; i < data.length; i++) {
    assert.equal(readTrueTypeWidths(data.subarray(0, i)), null);
  }
});

function cmap(...subtables) {
  const records = words(0, subtables.length);
  const data = [];
  for (const [platform, encoding, bytes] of subtables) {
    const offset = 4 + 8 * subtables.length + data.length;
    records.push(...words(platform, encoding, 0, offset));
    data.push(...bytes);
  }
  return [...records, ...data];
}

// A single code mapped by delta, followed by the required sentinel.
function format4(code, gid) {
  return [
    ...words(4, 32, 0, 4, 4, 1, 0),
    ...words(code, 0xffff, 0, code, 0xffff, gid - code, 1, 0, 0),
  ];
}

const windows = [3, 1, format4(65, 1)];
const mac = [1, 0, words(6, 14, 0, 65, 2, 2, 1)];

test("Adobe-Identity with a real outline and native Unicode aliases stays open", () => {
  // Synthetic version of the FeRD Calibri-Bold ambiguity. These three
  // Unicode values share a single GID with no post name.
  const gid = 882;
  const codes = [0x002d, 0x00ad, 0x2010];
  const table = words(
    4, 48, 0, 8, 8, 2, 0,
    ...codes, 0xffff, 0, ...codes, 0xffff,
    ...codes.map(code => gid - code), 1, 0, 0, 0, 0
  );
  const loca = zeros(2 * (gid + 2));
  loca.set(words(triangle.length / 2), 2 * (gid + 1));
  const bytes = sfnt({
    maxp: words(1, 0, gid + 1),
    loca,
    glyf: triangle,
    cmap: cmap([3, 1, table]),
    post: [...words(3, 0), ...zeros(28)],
  });
  const mapping = readTrueTypeMapping(bytes);
  for (const code of codes) {
    assert.equal(mapping.glyphIndex(code), gid);
  }
  const system = { registry: "Adobe", ordering: "Identity", supplement: 0 };
  for (const flags of [4, 32]) {
    const result = checkCid(gid, { flags, system, bytes, cidToGid: "Identity" });
    assert.equal(result.status, "unknown");
    assert.match(result.detail, /Adobe-Identity/);
  }
});

test("native mapping absence requires readable original subtables", () => {
  const shared = cmap([0, 3, windows[2]], windows);
  shared.splice(16, 4, ...words(0, 20));
  for (const data of [
    cmap(windows),
    shared,
    cmap(windows, [0, 3, windows[2]]),
  ]) {
    const bytes = sfnt({ cmap: data });
    assert.deepEqual(inspectNativeTrueType(bytes), { status: "missing" });
    assert.equal(readSymbolicTrueType(bytes), null);
  }
  const overlap = cmap(windows, windows);
  overlap.splice(16, 4, ...words(0, 24));
  const inDirectory = cmap(windows);
  inDirectory.splice(8, 4, ...words(0, 4));
  for (const data of [
    cmap(),
    cmap(windows).slice(0, -1),
    overlap,
    inDirectory,
    cmap(mac, mac),
    cmap([0, 4, words(12, 0, 0, 12, 0, 0)]),
    cmap([3, 0, words(4, 24, 0)], mac),
  ]) {
    assert.equal(inspectNativeTrueType(sfnt({ cmap: data })), null);
  }
  assert.equal(inspectNativeTrueType(sfnt()), null);
});

test("native mapping prefers Symbol over Macintosh without deriving Unicode", () => {
  const symbol = [3, 0, format4(0xf041, 1)];
  const reader = inspectNativeTrueType(
    sfnt({ cmap: cmap(windows, mac, symbol) })
  );
  assert.equal(reader.status, "mapped");
  assert.equal(reader.usesMac, false);
  assert.equal(reader.glyphIndex(65), 1);
  assert.equal(reader.glyphIndex(66), 0);
  assert.equal(reader.glyphIndex(256), null);
  assert.equal(reader.isGlyphIndexOutOfRange(256), false);
  const roman = inspectNativeTrueType(sfnt({ cmap: cmap(windows, mac) }));
  assert.equal(roman.usesMac, true);
  assert.equal(roman.glyphIndex(65), 2);
  const invalid = inspectNativeTrueType(
    sfnt({ cmap: cmap([3, 0, format4(0xf041, 3)]) })
  );
  assert.equal(invalid.glyphIndex(65), null);
  assert.equal(invalid.isGlyphIndexOutOfRange(65), true);
});

test("symbolic TrueType distinguishes absent, named and unresolved PDF encodings", () => {
  for (const [hasEncoding, baseEncoding, status] of [
    [false, null, "pass"],
    [true, "WinAnsiEncoding", "fail"],
    [true, "PrivateEncoding", "fail"],
    [true, null, "unknown"],
    [true, undefined, "unknown"],
    [undefined, undefined, "unknown"],
  ]) {
    assert.equal(
      checkSymbolicTrueTypeEncoding({ hasEncoding, baseEncoding }).status,
      status
    );
  }
});

test("symbolic TrueType checks encoding records independently of glyph selection", () => {
  const symbol = [3, 0, format4(0xf041, 1)];
  const shared = cmap([0, 3, windows[2]], windows);
  shared.splice(16, 4, ...words(0, 20));
  const damaged = cmap(mac, symbol);
  damaged.splice(16, 4, ...words(0, 4));
  for (const [data, status] of [
    [cmap(mac), "pass"],
    [cmap(windows), "pass"],
    [cmap(mac, symbol), "pass"],
    [cmap(symbol, windows, mac), "pass"],
    [cmap(mac, windows), "fail"],
    [shared, "fail"],
    [damaged, "unknown"],
    [cmap(mac).slice(0, 12), "unknown"],
    [cmap(), "unknown"],
  ]) {
    assert.equal(
      checkSymbolicTrueTypeCmap(sfnt({ cmap: data })).status,
      status
    );
  }
  assert.equal(checkSymbolicTrueTypeCmap(sfnt()).status, "unknown");
});

test("non-symbolic TrueType requires a record other than Microsoft Symbol", () => {
  const symbol = [3, 0, format4(0xf041, 1)];
  const shared = cmap(symbol, windows);
  shared.splice(16, 4, ...words(0, 20));
  for (const [data, expected] of [
    [cmap(windows), "pass"],
    [cmap(mac), "pass"],
    [cmap(symbol, mac), "pass"],
    [shared, "pass"],
    [cmap(symbol), "fail"],
    [cmap(symbol, symbol), "fail"],
    [cmap(), "fail"],
  ]) {
    const result = checkNonSymbolicTrueTypeCmap(sfnt({ cmap: data }));
    assert.equal(result.status, expected, result.detail);
  }
  assert.equal(checkNonSymbolicTrueTypeCmap(sfnt()).status, "fail");
});

test("damaged cmap records do not prove the absence of an encoding", () => {
  const damaged = cmap(mac, windows);
  damaged.splice(16, 4, ...words(0, 4));
  for (const data of [
    damaged,
    cmap(mac).slice(0, 12),
    words(1, 0),
    words(0, 257),
  ]) {
    assert.equal(
      checkNonSymbolicTrueTypeCmap(sfnt({ cmap: data })).status,
      "unknown"
    );
  }
  assert.equal(checkNonSymbolicTrueTypeCmap(zeros(16)).status, "unknown");
});

test("SFNT signatures, short and long glyph offsets, and empty glyphs", () => {
  const bytes = sfnt();
  assert.ok(sfntSignature(bytes));
  assert.equal(trueTypeGlyphCount(bytes), 3);
  bytes.set(ascii("true"));
  assert.ok(sfntSignature(bytes));
  assert.equal(trueTypeGlyphCount(bytes), 3);
  bytes.set(ascii("OTTO"));
  assert.equal(sfntSignature(bytes), false);
  assert.equal(trueTypeGlyphCount(bytes), null);
  const head = zeros(54);
  head[51] = 1;
  const loca = words(0, 0, 0, 10, 0, 20, 0, 20);
  assert.equal(trueTypeGlyphCount(sfnt({ head, loca })), 3);
});

test("invalid glyph indices and truncated views cannot borrow adjacent bytes", () => {
  for (const loca of [
    words(0, 5, 10),
    words(0, 5, 10, 9),
    words(0, 5, 10, 15),
    words(0, 4, 10, 10),
  ]) {
    assert.equal(trueTypeGlyphCount(sfnt({ loca })), null);
  }
  const bytes = sfnt({ cmap: cmap(windows) });
  const original = bytes.slice();
  for (let i = 0; i < bytes.length; i++) {
    const truncated = bytes.subarray(0, i);
    assert.equal(trueTypeGlyphCount(truncated), null);
    assert.equal(readTrueTypeMapping(truncated), null);
    assert.equal(readSymbolicTrueType(truncated), null);
  }
  assert.deepEqual(bytes, original);
});

test("duplicate table tags and overlapping table ranges are rejected", () => {
  const bytes = sfnt({ cmap: cmap(windows) });
  bytes.set(ascii("head"), 12 + 16);
  assert.equal(trueTypeGlyphCount(bytes), null);
  const alias = sfnt({ cmap: cmap(windows), extra: [0] });
  // Point the extra table at the first byte of head.
  alias.copyWithin(12 + 5 * 16 + 8, 12 + 8, 12 + 12);
  assert.equal(readTrueTypeMapping(alias), null);
});

test("Windows Unicode takes precedence over Mac format 6 except in native mode", () => {
  const bytes = sfnt({ cmap: cmap(mac, windows) });
  const original = bytes.slice();
  const unicode = readTrueTypeMapping(bytes);
  assert.equal(unicode.usesMac, false);
  assert.equal(unicode.glyphIndex(65), 1);
  assert.equal(unicode.glyphIndex(66), 0);
  const native = readTrueTypeMapping(bytes, { nativeEncoding: true });
  assert.equal(native.usesMac, true);
  assert.equal(native.hasWindowsUnicode, true);
  assert.equal(native.glyphIndex(65), 2);
  assert.equal(native.glyphIndex(66), 1);
  assert.equal(native.glyphIndex(67), 0);
  assert.deepEqual(bytes, original);
});

test("non-symbolic encoding requires an explicit permitted base", () => {
  for (const [baseEncoding, status] of [
    ["WinAnsiEncoding", "pass"],
    ["MacRomanEncoding", "pass"],
    ["MacExpertEncoding", "fail"],
    ["StandardEncoding", "fail"],
    [null, "fail"],
    [undefined, "unknown"],
  ]) {
    assert.equal(
      checkTrueTypeEncoding({ baseEncoding, hasDifferences: false }).status,
      status
    );
  }
});

test("Differences requires Adobe names and an embedded Windows Unicode cmap", () => {
  const check = changes =>
    checkTrueTypeEncoding({
      baseEncoding: "WinAnsiEncoding",
      hasDifferences: true,
      allNamesInGlyphList: true,
      embedded: true,
      ...changes,
    }).status;
  const win = readTrueTypeMapping(sfnt({ cmap: cmap(windows) }));
  const macOnly = readTrueTypeMapping(sfnt({ cmap: cmap(mac) }));
  assert.equal(check(win), "pass");
  assert.equal(check(macOnly), "fail");
  assert.equal(check({ hasWindowsUnicode: null }), "unknown");
  assert.equal(check({ hasDifferences: undefined }), "unknown");
  assert.equal(check({ allNamesInGlyphList: false, embedded: false }), "fail");
  assert.equal(check({ allNamesInGlyphList: undefined, ...win }), "unknown");
  assert.equal(check({ embedded: false }), "pass");
  assert.equal(check({ embedded: undefined }), "unknown");
  assert.equal(check({ hasDifferences: false, ...macOnly }), "pass");
});

test("Mac format 0 distinguishes unmapped bytes from out-of-range glyphs", () => {
  const table = [...words(0, 262, 0), ...zeros(256)];
  table[6 + 254] = 3;
  table[6 + 255] = 2;
  const bytes = sfnt({ cmap: cmap([1, 0, table]) });
  for (const reader of [readTrueTypeMapping, readSymbolicTrueType]) {
    const map = reader(bytes);
    assert.equal(map.glyphIndex(253), 0);
    assert.equal(map.glyphIndex(254), null);
    assert.equal(map.glyphIndex(255), 2);
    assert.equal(map.glyphIndex(256), null);
  }
});

test("symbol page prefixes apply only to valid byte codes", () => {
  for (const page of [0, 0xf0, 0xf1, 0xf2]) {
    const symbol = [3, 0, format4((page << 8) + 65, 1)];
    const bytes = sfnt({ cmap: cmap(mac, symbol) });
    const mapping = readSymbolicTrueType(bytes);
    assert.equal(mapping.glyphIndex(65), 1);
    assert.equal(mapping.glyphIndex(66), 0);
    for (const code of [-1, 1.5, 256, 0xf041]) {
      assert.equal(mapping.glyphIndex(code), null);
    }
    assert.equal(readTrueTypeMapping(bytes, { nativeEncoding: true }), null);
  }
  const bad = sfnt({ cmap: cmap([3, 0, format4(0xf341, 1)]) });
  assert.equal(readSymbolicTrueType(bad), null);
});

test("format 4 applies the delta only to nonzero glyph array entries", () => {
  const table = [
    ...words(4, 36, 0, 4, 4, 1, 0),
    ...words(66, 0xffff, 0, 65, 0xffff, 1, 1, 4, 0, 1, 0),
  ];
  const read = () => readTrueTypeMapping(sfnt({ cmap: cmap([3, 1, table]) }));
  const mapping = read();
  assert.equal(mapping.glyphIndex(65), 2);
  assert.equal(mapping.glyphIndex(66), 0);
  for (const offset of [2, 3, 6]) {
    table[29] = offset;
    assert.equal(read(), null);
  }
});

test("Windows format 0 supplies glyph IDs without proving a standard Unicode cmap", () => {
  const table = [...words(0, 262, 0), ...zeros(256)];
  table[6 + 65] = 1;
  table[6 + 255] = 2;
  const map = readTrueTypeMapping(sfnt({ cmap: cmap(mac, [3, 1, table]) }));
  assert.equal(map.usesMac, false);
  assert.equal(map.hasWindowsUnicode, null);
  assert.equal(map.glyphIndex(65), 1);
  assert.equal(map.glyphIndex(66), 0);
  assert.equal(map.glyphIndex(255), 2);
  assert.equal(map.glyphIndex(256), 0);
  assert.equal(map.glyphIndex(0x10000), null);
  assert.equal(readSymbolicTrueType(sfnt({ cmap: cmap([3, 0, table]) })), null);
});

test("glyphs beyond maxp are distinct from an absent or unresolved mapping", () => {
  const data = cmap([3, 1, format4(65, 3)]);
  const map = readTrueTypeMapping(sfnt({ cmap: data }));
  assert.equal(map.glyphIndex(65), null);
  assert.equal(map.isGlyphIndexOutOfRange(65), true);
  assert.equal(map.glyphIndex(66), 0);
  for (const code of [66, -1, 0x10000, 65.5, "65", NaN]) {
    assert.equal(map.isGlyphIndexOutOfRange(code), false);
  }
  const normal = readTrueTypeMapping(sfnt({ cmap: cmap(mac) }));
  assert.equal(normal.isGlyphIndexOutOfRange(65), false);
  assert.equal(normal.isGlyphIndexOutOfRange(256), false);
});

test("duplicate Windows records only establish results on which all agree", () => {
  const other = [3, 1, format4(67, 1)];
  for (const data of [cmap(mac, windows, other), cmap(mac, other, windows)]) {
    const map = readTrueTypeMapping(sfnt({ cmap: data }));
    assert.equal(map.usesMac, false);
    assert.equal(map.hasWindowsUnicode, null);
    assert.equal(map.glyphIndex(65), null);
    assert.equal(map.glyphIndex(66), 0);
    assert.equal(map.glyphIndex(67), null);
    assert.equal(map.isGlyphIndexOutOfRange(65), false);
  }
  const same = readTrueTypeMapping(sfnt({ cmap: cmap(mac, windows, windows) }));
  assert.equal(same.glyphIndex(65), 1);
  const shared = cmap(windows, windows);
  shared.copyWithin(16, 8, 12);
  const alias = readTrueTypeMapping(sfnt({ cmap: shared }));
  assert.equal(alias.glyphIndex(65), 1);
  assert.equal(alias.hasWindowsUnicode, null);
  const invalid = [3, 1, format4(65, 3)];
  const mixed = readTrueTypeMapping(sfnt({ cmap: cmap(windows, invalid) }));
  assert.equal(mixed.glyphIndex(65), null);
  assert.equal(mixed.isGlyphIndexOutOfRange(65), false);
});

test("a damaged preferred cmap does not fall back to another record", () => {
  const short = [3, 1, format4(65, 1).slice(0, -1)];
  const nested = [...words(0, 262, 0), ...format4(65, 1), ...zeros(224)];
  const overlap = cmap([3, 1, nested], windows);
  // Both subtables are readable, but the second overlaps the first.
  overlap[18] = 0;
  overlap[19] = 26;
  const shortZero = [3, 1, [...words(0, 261, 0), ...zeros(255)]];
  for (const data of [
    cmap(mac, windows, short),
    cmap(mac, short),
    overlap,
    cmap(shortZero),
  ]) {
    assert.equal(readTrueTypeMapping(sfnt({ cmap: data })), null);
  }
  const broken = cmap(mac, windows);
  broken[16] = 0xff;
  const native = readTrueTypeMapping(sfnt({ cmap: broken }), {
    nativeEncoding: true,
  });
  assert.equal(native.glyphIndex(65), 2);
  assert.equal(native.hasWindowsUnicode, null);
});

const standardGlyphNames = Array.from({ length: 258 }, (_, i) => "g" + i);
function withPost(post, overrides = {}) {
  const bytes = sfnt({ cmap: cmap(windows), post, ...overrides });
  return readTrueTypeMapping(bytes, { standardGlyphNames });
}

test("post formats 1 and 2 resolve standard and custom names", () => {
  const version1 = withPost([...words(1, 0), ...zeros(28)], {
    maxp: words(1, 0, 258),
    loca: zeros(259 * 2),
  });
  assert.equal(version1.postGlyphIndex("g257"), 257);
  const version2 = withPost([
    ...words(2, 0),
    ...zeros(28),
    ...words(3, 0, 36, 258),
    3,
    ...ascii("alt"),
  ]);
  assert.equal(version2.postGlyphIndex("g36"), 1);
  assert.equal(version2.postGlyphIndex("alt"), 2);
  assert.equal(version2.postGlyphIndex("absent"), 0);
});

test("incomplete standard name tables leave post lookups unresolved", () => {
  const bytes = sfnt({
    cmap: cmap(windows),
    post: [...words(1, 0), ...zeros(28)],
    maxp: words(1, 0, 258),
    loca: zeros(259 * 2),
  });
  for (const names of [undefined, [], new Array(258), Array(258).fill("")]) {
    const map = readTrueTypeMapping(bytes, { standardGlyphNames: names });
    assert.equal(map.postGlyphIndex("A"), null);
    assert.equal(map.glyphIndex(65), 1);
  }
});

test("ambiguous or damaged post names remain distinct from absent names", () => {
  const header = [...words(2, 0), ...zeros(28), ...words(3, 0, 36)];
  const duplicate = withPost([...header, ...words(36)]);
  assert.equal(duplicate.postGlyphIndex("g36"), null);
  const truncated = withPost([...header, ...words(258), 4, ...ascii("alt")]);
  assert.equal(truncated.postGlyphIndex("alt"), null);
  assert.equal(truncated.glyphIndex(65), 1);
  const noNames = withPost([...words(3, 0), ...zeros(28)]);
  assert.equal(noNames.postGlyphIndex("g36"), 0);
});

const repertoireOptions = {
  standardGlyphNames: standardGlyphNames
    .with(0, ".notdef")
    .with(36, "A")
    .with(3, "space"),
  glyphsUnicode: { A: 65, space: 32, Alpha: 0x391 },
};
const post2 = [...words(2, 0), ...zeros(28), ...words(3, 0, 36, 3)];
const latinNames = [".notdef", "A", "space"];
function repertoire(data, post = post2) {
  return readTrueTypeRepertoire(sfnt({ cmap: data, post }), repertoireOptions);
}

test("post inventory includes unencoded original glyphs in GID order", () => {
  const font = sfnt({
    post: [...words(1, 0), ...zeros(28)],
    maxp: words(1, 0, 258),
    loca: zeros(259 * 2),
    cmap: cmap(windows),
  });
  const names = readTrueTypeRepertoire(font, repertoireOptions);
  assert.deepEqual(names, repertoireOptions.standardGlyphNames);
  assert.notEqual(names, repertoireOptions.standardGlyphNames);
  assert.deepEqual(repertoire(cmap(windows)), latinNames);
  for (const name of ["Alpha", "Private.alt_2"]) {
    const post = [
      ...post2.slice(0, -2),
      ...words(258),
      name.length,
      ...ascii(name),
    ];
    assert.deepEqual(repertoire(cmap(windows), post), [".notdef", "A", name]);
  }
});

test("only complete, unique post names with GID 0 .notdef prove a repertoire", () => {
  const header = post2.slice(0, 34);
  for (const post of [
    [...words(3, 0), ...zeros(28)],
    [...header, ...words(36, 0, 3)],
    [...header, ...words(0, 0, 3)],
    [...header, ...words(0, 36, 36)],
    [...header, ...words(0, 36, 258), 1, ...ascii("A")],
    [...header, ...words(0, 36, 258), 2, ...ascii("A")],
    [...header, ...words(0, 36, 258), 2, ...ascii("/A")],
    post2.slice(0, -1),
  ]) {
    assert.equal(repertoire(cmap(windows), post), null);
  }
  assert.equal(
    readTrueTypeRepertoire(sfnt({ cmap: cmap(windows) }), repertoireOptions),
    null
  );
  assert.equal(
    readTrueTypeRepertoire(sfnt({ post: post2 }), repertoireOptions),
    null
  );
  const bytes = sfnt({ cmap: cmap(windows), post: post2 });
  assert.equal(readTrueTypeRepertoire(bytes), null);
  for (const glyphsUnicode of [undefined, null, {}, { space: 32 }]) {
    assert.equal(
      readTrueTypeRepertoire(bytes, { ...repertoireOptions, glyphsUnicode }),
      null
    );
  }
  for (let i = 0; i < bytes.length; i++) {
    assert.equal(
      readTrueTypeRepertoire(bytes.subarray(0, i), repertoireOptions),
      null
    );
  }
});

test("Unicode cmaps must agree with known post names even outside PDF text", () => {
  const shared = cmap([0, 3, windows[2]], windows);
  shared.copyWithin(16, 8, 12);
  const table = [...words(0, 262, 0), ...zeros(256)];
  table[6 + 65] = 1;
  assert.deepEqual(repertoire(shared), latinNames);
  assert.deepEqual(repertoire(cmap([0, 0, table])), latinNames);
  assert.deepEqual(repertoire(cmap([0, 3, windows[2]], windows)), latinNames);
  const alias = [0, 3, format4(0x391, 1)];
  const other = [3, 1, format4(66, 2)];
  table[6 + 66] = 2;
  for (const data of [
    cmap([0, 0, table]),
    cmap(windows, alias),
    cmap(alias, windows),
    cmap(other),
    cmap([3, 1, format4(65, 3)]),
    cmap([3, 1, table]),
    cmap([3, 10, words(12, 0, 0, 16, 0, 0, 0, 0)]),
    cmap(windows, windows),
    cmap(windows, windows, windows),
    cmap([0, 0, windows[2]], [0, 3, windows[2]], windows),
    cmap(windows).slice(0, -1),
  ]) {
    assert.equal(repertoire(data), null);
  }
});

test("Macintosh and Symbol bytes check glyph bounds without inferring Unicode", () => {
  const symbol = [3, 0, format4(0xf042, 1)];
  assert.deepEqual(repertoire(cmap(mac, symbol)), latinNames);
  assert.deepEqual(repertoire(cmap(mac, symbol, windows)), latinNames);
  for (const data of [
    cmap(mac, mac),
    cmap([3, 0, format4(0xf041, 3)]),
    cmap([1, 0, words(6, 12, 0, 71, 1, 4)]),
    cmap(symbol).slice(0, -1),
  ]) {
    assert.equal(repertoire(data), null);
  }
});

test("overlap, unsupported records and excessive format 4 ranges stay open", () => {
  const overlap = cmap(windows, [0, 3, windows[2]]);
  overlap.splice(16, 4, ...words(0, 24));
  const large = format4(65, 1);
  large.splice(14, 2, ...words(0xfffe));
  const conflict = cmap([3, 0, format4(0xf041, 1)], windows);
  conflict.copyWithin(16, 8, 12);
  for (const data of [
    overlap,
    conflict,
    cmap([3, 1, large]),
    cmap([0, 5, windows[2]]),
    cmap([0, 3, format4(0xd800, 1)]),
    cmap([3, 1, format4(0xdfff, 1)]),
  ]) {
    assert.equal(repertoire(data), null);
  }
});
