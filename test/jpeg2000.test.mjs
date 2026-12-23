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

import { inspectJpxAlpha, inspectJpxCodestream } from "../index.js";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  flateOpenRgbaBase64,
  flateRgbaBase64,
  grayAlphaBase64,
  premultipliedBase64,
  rgbaBase64,
} from "./jp2-fixture.mjs";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

const image = Buffer.from(grayAlphaBase64, "base64");
const sot = image.indexOf(Buffer.of(0xff, 0x90));
const counts = {
  headerSegments: 5,
  tileParts: 1,
  tiles: 1,
  openEndedTileParts: 0,
};

test("both checks respect the supplied byte view and preserve the input", () => {
  const bytes = new Uint8Array(image.length + 12).fill(0xff);
  bytes.set(image, 5);
  const original = bytes.slice();
  const view = bytes.subarray(5, 5 + image.length);
  const alpha = inspectJpxAlpha(view, 1);
  assert.equal(alpha.status, "pass", alpha.detail);
  assert.equal(alpha.transparent, true);
  const stream = inspectJpxCodestream(view);
  assert.equal(stream.status, "pass", stream.detail);
  assert.deepEqual(stream.counts, counts);
  assert.deepEqual(bytes, original);
});

for (const [mode, status, transparent] of [
  [0, "pass", false],
  [2, "unknown", true],
  [3, "unknown", null],
]) {
  test(`straight opacity with embedded alpha mode ${mode}`, () => {
    const result = inspectJpxAlpha(image, mode);
    assert.equal(result.status, status, result.detail);
    assert.equal(result.transparent, transparent);
  });
}

for (const [sample, type] of [
  [rgbaBase64, 1],
  [premultipliedBase64, 2],
]) {
  test(`cdef type ${type} establishes transparency even when preblending is unresolved`, () => {
    const bytes = Buffer.from(sample, "base64");
    const original = Buffer.from(bytes);
    for (const mode of [0, 1, 2]) {
      const result = inspectJpxAlpha(bytes, mode);
      assert.equal(result.transparent, mode !== 0);
      if (mode && mode !== type) {
        assert.equal(result.status, "unknown");
        assert.ok(result.detail.includes(`cdef type ${type}`));
        assert.ok(result.detail.includes(`/SMaskInData ${mode}`));
      } else {
        assert.equal(result.status, "pass", result.detail);
      }
    }
    assert.equal(inspectJpxCodestream(bytes).status, "pass");
    assert.deepEqual(bytes, original);
  });
}

test("a nonzero mode alone cannot prove a usable opacity channel", () => {
  const rgba = Buffer.from(rgbaBase64, "base64");
  const entry = rgba.indexOf("cdef") + 4 + 2 + 3 * 6;
  for (const [offset, value, status] of [
    [0, 0, "unknown"], // Both colour and opacity roles on channel 0.
    [2, 65535, "unknown"], // Unspecified channel type.
    [4, 1, "fail"], // Only the red channel is covered.
  ]) {
    const bytes = Buffer.from(rgba);
    bytes.writeUInt16BE(value, entry + offset);
    const alpha = inspectJpxAlpha(bytes, 2);
    assert.equal(alpha.status, status, alpha.detail);
    assert.equal(alpha.transparent, null);
  }
});

test("one opacity channel can cover RGB through separate cdef records", () => {
  const rgba = Buffer.from(rgbaBase64, "base64");
  const header = rgba.indexOf("jp2h") - 4;
  const cdef = rgba.indexOf("cdef") - 4;
  const end = cdef + rgba.readUInt32BE(cdef);
  const record = rgba.subarray(end - 6, end);
  const bytes = Buffer.concat([
    rgba.subarray(0, end),
    record,
    record,
    rgba.subarray(end),
  ]);
  for (const box of [header, cdef]) {
    bytes.writeUInt32BE(rgba.readUInt32BE(box) + 12, box);
  }
  bytes.writeUInt16BE(6, cdef + 8);
  // Channel 3 refers to red, green and blue individually (T.800 I.5.3.6).
  bytes.writeUInt16BE(1, end - 2);
  bytes.writeUInt16BE(2, end + 4);
  bytes.writeUInt16BE(3, end + 10);
  const covered = inspectJpxAlpha(bytes, 1);
  assert.equal(covered.status, "pass", covered.detail);
  assert.equal(covered.transparent, true);

  bytes.writeUInt16BE(2, end + 10); // Repeating green leaves blue uncovered.
  const missing = inspectJpxAlpha(bytes, 1);
  assert.equal(missing.status, "fail");
  assert.match(missing.detail, /cover all colour channels/);
  assert.equal(inspectJpxCodestream(bytes).status, "pass");
});

test("the second channel definition determines the opacity type", () => {
  const bytes = Buffer.from(image);
  const type = bytes.indexOf("cdef") + 4 + 2 + 6 + 2;
  bytes.writeUInt16BE(2, type);
  assert.equal(inspectJpxAlpha(bytes, 2).transparent, true);
  bytes.writeUInt16BE(3, type);
  const invalid = inspectJpxAlpha(bytes, 1);
  assert.equal(invalid.status, "fail");
  assert.equal(invalid.transparent, null);
  assert.match(invalid.detail, /channel type/);
  assert.equal(inspectJpxCodestream(bytes).status, "pass");
});

test("gray plus opacity has only one colour association", () => {
  const bytes = Buffer.from(image);
  const association = bytes.indexOf("cdef") + 4 + 2 + 6 + 4;
  for (const [value, status, transparent] of [
    [0, "pass", true], // Whole image.
    [1, "pass", true], // The sole grey colour.
    [2, "fail", null], // Two components do not imply two colours.
    [65535, "unknown", null],
  ]) {
    bytes.writeUInt16BE(value, association);
    const alpha = inspectJpxAlpha(bytes, 1);
    assert.equal(alpha.status, status, alpha.detail);
    assert.equal(alpha.transparent, transparent);
    assert.equal(inspectJpxCodestream(bytes).status, "pass");
  }
});

function checkWrapper(bytes, status, reason) {
  const alpha = inspectJpxAlpha(bytes, 1);
  assert.equal(alpha.status, status, alpha.detail);
  assert.equal(alpha.transparent, null);
  assert.match(alpha.detail, reason);
  assert.deepEqual(inspectJpxCodestream(bytes), {
    status,
    detail: alpha.detail,
  });
}

test("missing filter output stays unknown while an empty JP2 fails", () => {
  for (const missing of [undefined, null]) {
    checkWrapper(missing, "unknown", /unavailable/);
  }
  checkWrapper(new Uint8Array(), "fail", /missing/);
});

for (const [sample, open] of [
  [flateRgbaBase64, false],
  [flateOpenRgbaBase64, true],
]) {
  const part = open ? "an open" : "a bounded";
  test(`FlateDecode yields the direct RGBA fixture with ${part} tile-part`, () => {
    const bytes = inflateSync(Buffer.from(sample, "base64"));
    const direct = Buffer.from(rgbaBase64, "base64");
    if (open) {
      direct.writeUInt32BE(0, direct.indexOf(Buffer.of(0xff, 0x90)) + 6);
    }
    assert.deepEqual(bytes, direct);
    const alpha = inspectJpxAlpha(bytes, 1);
    assert.equal(alpha.status, "pass", alpha.detail);
    assert.equal(alpha.transparent, true);
    const stream = inspectJpxCodestream(bytes);
    assert.equal(stream.status, "pass", stream.detail);
    assert.equal(stream.counts.openEndedTileParts, Number(open));

    // The first SIZ component must agree with the 8-bit image header.
    bytes[bytes.indexOf("jp2c") + 4 + 42] = 8; // Nine bits.
    checkWrapper(bytes, "fail", /sample descriptors disagree/);
  });
}

test("JPXDecode requires the file wrapper even around a valid codestream", () => {
  for (const bytes of [image, Buffer.from(rgbaBase64, "base64")]) {
    const raw = bytes.subarray(bytes.indexOf("jp2c") + 4);
    assert.equal(raw.readUInt32BE(), 0xff4fff51); // SOC followed by SIZ.
    assert.equal(inspectJpxCodestream(bytes).status, "pass");
    checkWrapper(raw, "fail", /JPXDecode.*signature box/);
  }
});

test("a boxed JPX extension is distinct from a missing wrapper", () => {
  const bytes = Buffer.from(image);
  bytes.write("jpx ", bytes.indexOf("ftyp") + 4);
  checkWrapper(bytes, "unknown", /JPX brands/);
});

test("a truncated container cannot expose a partial codestream", () => {
  checkWrapper(image.subarray(0, -1), "fail", /box length/);
});

test("only the final jp2c can extend to EOF in this fixture", () => {
  const bytes = Buffer.from(image);
  bytes.writeUInt32BE(0, bytes.indexOf("jp2c") - 4);
  assert.equal(inspectJpxCodestream(bytes).status, "pass");
  assert.equal(inspectJpxAlpha(bytes, 1).status, "pass");
  bytes.writeUInt32BE(0, bytes.indexOf("cdef") - 4);
  checkWrapper(bytes, "fail", /zero-length box/);
});

test("EOC terminates the codestream, which can precede another JP2 box", () => {
  const bytes = Buffer.concat([image, Buffer.from("0000000866726565", "hex")]);
  assert.equal(inspectJpxCodestream(bytes).status, "pass");
  // The same eight bytes now fall inside jp2c.
  bytes.writeUInt32BE(0, bytes.indexOf("jp2c") - 4);
  for (const psot of [image.readUInt32BE(sot + 6), 0]) {
    bytes.writeUInt32BE(psot, sot + 6);
    const stream = inspectJpxCodestream(bytes);
    assert.equal(stream.status, "fail");
    assert.match(stream.detail, /end with EOC/);
    assert.equal(inspectJpxAlpha(bytes, 1).status, "pass");
  }
});

test("both checks reject a mismatch between ihdr and SIZ", () => {
  const bytes = Buffer.from(image);
  bytes.writeUInt32BE(2, bytes.indexOf("ihdr") + 8);
  checkWrapper(bytes, "fail", /dimensions or components disagree/);
});

test("the 4 MiB limit applies to the view, including all JP2 boxes", () => {
  const limit = 4 * 1024 * 1024;
  const bytes = Buffer.alloc(limit + 1);
  bytes.set(image);
  // A free box with a zero length extends to the end of the supplied view.
  bytes.write("free", image.length + 4);
  const view = bytes.subarray(0, limit);
  assert.equal(inspectJpxAlpha(view, 1).status, "pass");
  assert.equal(inspectJpxCodestream(view).status, "pass");
  checkWrapper(bytes, "unknown", /input limit/);
});

test("the 1024-box budget includes children and resets per inspection", () => {
  // The original has four top-level boxes and three jp2h children.
  const free = Buffer.from("0000000866726565", "hex");
  const bytes = Buffer.concat([image, ...Array(1024 - 7 + 1).fill(free)]);
  checkWrapper(bytes, "unknown", /box count/);
  const view = bytes.subarray(0, -free.length);
  assert.equal(inspectJpxAlpha(view, 1).status, "pass");
  assert.equal(inspectJpxCodestream(view).status, "pass");
});

test("an invalid tile-part extent leaves alpha inspection independent", () => {
  const bytes = Buffer.from(image);
  bytes.writeUInt32BE(17, sot + 6);
  const stream = inspectJpxCodestream(bytes);
  assert.equal(stream.status, "fail");
  assert.match(stream.detail, /extent exceeds/);
  assert.equal(stream.counts.tileParts, 1);
  assert.equal(inspectJpxAlpha(bytes, 1).status, "pass");
});

// Keep the fixture's main header and EOC. Recompute lengths independently
// so a changed marker is tested at a valid boundary.
const cod = image.indexOf(Buffer.of(0xff, 0x52));
const coding = image.subarray(cod, cod + 2 + image.readUInt16BE(cod + 2));
const packets = image.subarray(sot + 14, -2);

function tilePart({
  header = [],
  data = packets,
  tile = 0,
  part = 0,
  total = 1,
  open = false,
} = {}) {
  const bytes = Buffer.concat([
    image.subarray(sot, sot + 12),
    ...header,
    Buffer.of(0xff, 0x93),
    data,
  ]);
  bytes.writeUInt16BE(tile, 4);
  bytes.writeUInt32BE(open ? 0 : bytes.length, 6);
  bytes[10] = part;
  bytes[11] = total;
  return bytes;
}

function withMarkers(...markers) {
  const bytes = Buffer.concat([
    image.subarray(0, sot),
    ...markers,
    image.subarray(-2),
  ]);
  const length = bytes.indexOf("jp2c") - 4;
  bytes.writeUInt32BE(bytes.length - length, length);
  return bytes;
}

test("quantization covers the effective decomposition levels per component", () => {
  // Component 0 needs seven subbands at two levels. The original QCD has one.
  const coc = Buffer.from("ff53000900000204040001", "hex");
  const qcc = Buffer.from("ff5d000b004040404040404040", "hex");
  const override = tilePart({ header: [coding] });
  const local = tilePart({ header: [coding, coc] });
  for (const [bytes, status] of [
    [withMarkers(coc, tilePart()), "fail"],
    [withMarkers(coc, qcc, tilePart()), "pass"],
    [withMarkers(coc, override), "pass"], // Tile COD overrides main COC.
    [withMarkers(local), "fail"], // Tile COC overrides tile COD.
    [withMarkers(tilePart({ header: [coding, coc, qcc] })), "pass"],
  ]) {
    const stream = inspectJpxCodestream(bytes);
    assert.equal(stream.status, status, stream.detail);
    if (status === "fail") {
      assert.match(stream.detail, /subband/);
    }
  }
});

test("tiles may appear out of order but none may be missing", () => {
  for (const open of [false, true]) {
    const first = tilePart({ tile: 1 });
    const last = tilePart({ tile: 0, open });
    for (const complete of [true, false]) {
      const bytes = complete ? withMarkers(first, last) : withMarkers(last);
      // Widen the image to two pixels and keep the original 1x1 tile size.
      bytes.writeUInt32BE(2, bytes.indexOf("ihdr") + 8);
      bytes.writeUInt32BE(2, bytes.indexOf("jp2c") + 4 + 8);
      const stream = inspectJpxCodestream(bytes);
      assert.equal(stream.status, complete ? "pass" : "fail", stream.detail);
      if (complete) {
        assert.equal(stream.counts.tiles, 2);
      } else {
        assert.match(stream.detail, /omits image tiles/);
      }
    }
  }
});

test("an empty first tile-part may precede an open final part", () => {
  for (const total of [0, 2, 3]) {
    const first = tilePart({ data: Buffer.alloc(0), total });
    const last = tilePart({ part: 1, total, open: true });
    const stream = inspectJpxCodestream(withMarkers(first, last));
    assert.equal(stream.counts.tileParts, 2);
    assert.equal(stream.counts.openEndedTileParts, 1);
    if (total === 3) {
      assert.equal(stream.status, "fail");
      assert.match(stream.detail, /declared tile-part count/);
    } else {
      assert.equal(stream.status, "pass", stream.detail);
    }
  }
});

for (const [marker, flag, data] of [
  ["SOP", 2, Buffer.concat([Buffer.of(0xff, 0x91, 0, 4, 0, 0), packets])],
  ["EPH", 4, Buffer.of(0x80, 0xff, 0x92, 0x80, 0xff, 0x92)],
]) {
  test(`the first tile-part controls ${marker} in an open final part`, () => {
    const tileCoding = Buffer.from(coding);
    const last = tilePart({ part: 1, total: 2, open: true, data });
    for (const enabled of [true, false]) {
      tileCoding[4] = enabled ? flag : 0;
      const first = tilePart({
        header: [tileCoding],
        data: Buffer.alloc(0),
        total: 2,
      });
      const bytes = withMarkers(first, last);
      bytes[cod + 4] = enabled ? 0 : flag; // Opposite main default.
      const stream = inspectJpxCodestream(bytes);
      assert.equal(stream.status, enabled ? "pass" : "fail", stream.detail);
      if (!enabled) {
        assert.ok(stream.detail.includes(marker + " is not permitted"));
      }
    }
  });
}

for (const [marker, status, reason] of [
  [0xff8f, "pass", /final EOC/],
  [0xff90, "fail", /must be final/],
  [0xffd9, "fail", /EOC occurs before/],
  [0xffff, "unknown", /Consecutive FF/],
]) {
  test(`open-ended final tile-part with ${marker.toString(16)} in packet data`, () => {
    const bytes = Buffer.from(image);
    bytes.writeUInt32BE(0, sot + 6);
    bytes.writeUInt16BE(marker, sot + 14);
    const result = inspectJpxCodestream(bytes);
    assert.equal(result.status, status, result.detail);
    assert.match(result.detail, reason);
    assert.deepEqual(result.counts, {
      ...counts,
      openEndedTileParts: 1,
      tiles: status === "pass" ? 1 : 0,
    });
  });
}
