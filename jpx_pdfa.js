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

import { headerInspection } from "./jpx.js";

// ISO 19005-3, 6.2.8.3. These findings are separate from the JP2 wrapper,
// alpha coverage and codestream checks. A broken wrapper is not evidence
// of a particular number of colour channels or an illegal colour method.
function result(number, status, detail) {
  return { id: "6.2.8.3-" + number, status, detail };
}

function channelRoles(jp2, children, count) {
  const definitions = children.filter(b => b.type === "cdef");
  if (!definitions.length) {
    return new Uint8Array(count);
  }
  const [box] = definitions;
  const length = box.end - box.data;
  if (definitions.length !== 1 || length < 2) {
    return null;
  }
  const entries = jp2.view.getUint16(box.data);
  if (!entries || entries > 256 || length !== entries * 6 + 2) {
    return null;
  }
  // T.800 I.5.3.6. A single channel can have several associations.
  // Count distinct channel indices, excluding opacity and preblended
  // opacity. Unspecified or conflicting roles do not establish a count.
  const roles = new Uint8Array(count).fill(255);
  for (let i = 0; i < entries; i++) {
    const offset = box.data + 2 + i * 6;
    const index = jp2.view.getUint16(offset);
    const role = jp2.view.getUint16(offset + 2);
    if (
      index >= count ||
      role > 2 ||
      (roles[index] !== 255 && roles[index] !== role)
    ) {
      return null;
    }
    roles[index] = role;
  }
  return roles.includes(255) ? null : roles;
}

function checkCount(roles) {
  if (!roles) {
    return result(
      1,
      "unknown",
      "The channel definitions do not identify all colour and opacity channels."
    );
  }
  const colors = roles.filter(type => type === 0).length;
  return result(
    1,
    [1, 3, 4].includes(colors) ? "pass" : "fail",
    `The JPEG 2000 data has ${colors} colour channels among ${roles.length} components.`
  );
}

function checkColors(jp2, children, hasColorSpace) {
  // PDF /ColorSpace takes precedence. If its presence cannot be established,
  // a valid embedded specification still satisfies either branch of the rule.
  if (hasColorSpace === true) {
    return [2, 3, 4].map(n =>
      result(n, "pass", "The PDF image supplies its own colour space.")
    );
  }
  const check = (number, valid, detail) =>
    !valid && hasColorSpace !== false
      ? result(
          number,
          "unknown",
          "The PDF colour-space override is unresolved."
        )
      : result(number, valid ? "pass" : "fail", detail);
  const boxes = children.filter(b => b.type === "colr");
  if (boxes.length > 32 || boxes.some(b => b.end - b.data < 3)) {
    return [2, 3, 4].map(n =>
      result(
        n,
        "unknown",
        "The colour specification boxes could not be inspected completely."
      )
    );
  }
  const matches =
    boxes.length === 1 ? boxes : boxes.filter(b => jp2.bytes[b.data + 2] === 1);
  const selection = check(
    2,
    matches.length === 1,
    boxes.length === 1
      ? "The JP2 header contains one colour specification."
      : `Of ${boxes.length} colour specifications, ${matches.length} set APPROX to 1.`
  );
  if (matches.length !== 1) {
    const reason =
      "There is no unique effective JPEG 2000 colour specification.";
    return [
      selection,
      result(3, "unknown", reason),
      result(4, "unknown", reason),
    ];
  }
  const [box] = matches;
  const method = jp2.bytes[box.data];
  const methodRule = check(
    3,
    [1, 2, 3].includes(method),
    `The selected colour specification has METH ${method}.`
  );
  let enumRule;
  if (method !== 1) {
    enumRule = result(4, "pass", "The selected method does not use EnumCS.");
  } else if (box.end - box.data < 7) {
    enumRule = result(4, "unknown", "The selected EnumCS field is truncated.");
  } else {
    const code = jp2.view.getUint32(box.data + 3);
    enumRule = check(
      4,
      code !== 19,
      `The selected colour specification has EnumCS ${code}.`
    );
  }
  return [selection, methodRule, enumRule];
}

function checkDepth(jp2, children, { count, precision, start }, roles) {
  if (children.some(box => box.type === "bpcc")) {
    return result(
      5,
      "fail",
      "The JP2 header contains a Bits Per Component box."
    );
  }
  // T.800 I.5.3.1 and A.5.1. The high bit is the signedness flag,
  // the low seven bits encode the sample precision minus one.
  const bits = (precision & 127) + 1;
  if (bits > 38) {
    return result(
      5,
      "fail",
      "The JP2 image header does not declare a uniform bit depth of 1 to 38."
    );
  }
  let consistent = true,
    colorDepth = null;
  for (let i = 0; i < count; i++) {
    const depth = (jp2.bytes[start + 42 + i * 3] & 127) + 1;
    if (depth > 38) {
      return result(
        5,
        "fail",
        "The SIZ marker declares a component with more than 38 bits."
      );
    }
    if (roles?.[i] === 0) {
      colorDepth ??= depth;
      if (colorDepth !== depth) {
        return result(
          5,
          "fail",
          "The SIZ marker specifies different bit depths for colour channels."
        );
      }
    }
    if (depth !== bits) {
      consistent = false;
    }
  }
  return consistent
    ? result(
        5,
        "pass",
        `The image header and SIZ marker agree on ${bits} bits per component.`
      )
    : result(
        5,
        "unknown",
        "The image header and SIZ marker disagree on bit depth."
      );
}

function checkJpxPdfA(bytes, { hasColorSpace = null } = {}) {
  try {
    const jp2 = headerInspection(bytes);
    const { header, children, codestreams } = jp2.container();
    if (codestreams.length !== 1) {
      return [1, 2, 3, 4, 5].map(n =>
        result(
          n,
          "unknown",
          "Multiple codestreams are outside the direct JP2 mapping."
        )
      );
    }
    const info = jp2.componentInfo(header, children, codestreams[0]);
    const roles = channelRoles(jp2, children, info.count);
    return [
      checkCount(roles),
      ...checkColors(jp2, children, hasColorSpace),
      checkDepth(jp2, children, info, roles),
    ];
  } catch {
    return [1, 2, 3, 4, 5].map(n =>
      result(
        n,
        "unknown",
        "The original JP2 header and matching SIZ marker could not be established within the inspection limits."
      )
    );
  }
}

export { checkJpxPdfA };
