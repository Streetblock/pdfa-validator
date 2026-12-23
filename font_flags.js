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

// ISO 32000-1:2008, D.2. These are exact, case-sensitive glyph names.
// Neither the Adobe Glyph List nor any single encoding defines this set.
const ADOBE_LATIN = new Set(
  `A AE Aacute Acircumflex Adieresis Agrave Aring Atilde B C Ccedilla D E
Eacute Ecircumflex Edieresis Egrave Eth Euro F G H I Iacute Icircumflex
Idieresis Igrave J K L Lslash M N Ntilde O OE Oacute Ocircumflex Odieresis
Ograve Oslash Otilde P Q R S Scaron T Thorn U Uacute Ucircumflex Udieresis
Ugrave V W X Y Yacute Ydieresis Z Zcaron a aacute acircumflex acute
adieresis ae agrave ampersand aring asciicircum asciitilde asterisk at
atilde b backslash bar braceleft braceright bracketleft bracketright breve
brokenbar bullet c caron ccedilla cedilla cent circumflex colon comma
copyright currency d dagger daggerdbl degree dieresis divide dollar
dotaccent dotlessi e eacute ecircumflex edieresis egrave eight ellipsis
emdash endash equal eth exclam exclamdown f fi five fl florin four
fraction g germandbls grave greater guillemotleft guillemotright
guilsinglleft guilsinglright h hungarumlaut hyphen i iacute icircumflex
idieresis igrave j k l less logicalnot lslash m macron minus mu multiply n
nine ntilde numbersign o oacute ocircumflex odieresis oe ogonek ograve one
onehalf onequarter onesuperior ordfeminine ordmasculine oslash otilde p
paragraph parenleft parenright percent period periodcentered perthousand
plus plusminus q question questiondown quotedbl quotedblbase quotedblleft
quotedblright quoteleft quoteright quotesinglbase quotesingle r registered
ring s scaron section semicolon seven six slash space sterling t thorn
three threequarters threesuperior tilde trademark two twosuperior u uacute
ucircumflex udieresis ugrave underscore v w x y yacute ydieresis yen z
zcaron zero`.split(/\s+/)
);

function isAdobeLatinName(name) {
  return ADOBE_LATIN.has(name);
}

// The caller supplies the complete inventory from one embedded program,
// including unencoded glyphs, or null if only partial evidence is available.
function checkFontRepertoire(flags, glyphNames) {
  if (!isUint32(flags)) {
    return unavailableFlags();
  }
  const pair = flags & (SYMBOLIC | NONSYMBOLIC);
  if (pair !== SYMBOLIC && pair !== NONSYMBOLIC) {
    return {
      status: "unknown",
      detail: `/Flags ${flags} does not declare a unique character class.`,
    };
  }
  const unknown = {
    status: "unknown",
    detail: "The complete embedded glyph repertoire could not be established.",
  };
  if (!Array.isArray(glyphNames) || glyphNames.length > 65535) {
    return unknown;
  }
  const seen = new Set();
  let outside = null;
  let control = false;
  for (const name of glyphNames) {
    if (
      typeof name !== "string" ||
      !/^[\x21-\x7e]{1,127}$/.test(name) ||
      seen.has(name)
    ) {
      return unknown;
    }
    seen.add(name);
    if (name === ".null" || name === "nonmarkingreturn") {
      // Conventional TrueType control slots alone do not prove an extra character.
      control = true;
    } else if (name !== ".notdef" && !isAdobeLatinName(name)) {
      outside ??= name;
    }
  }
  seen.delete(".notdef");
  if (!seen.size || (control && !outside)) {
    return unknown;
  }
  const evidence = outside
    ? `/${outside} is outside the Adobe standard Latin names in Annex D.2.`
    : `All ${seen.size} named glyphs belong to Adobe standard Latin (Annex D.2).`;
  return repertoireVerdict(flags, !!outside, evidence);
}

// Both inventory paths have already established an unambiguous flag pair.
function repertoireVerdict(flags, outside, evidence) {
  const symbolic = !!(flags & SYMBOLIC);
  return {
    status: symbolic === outside ? "pass" : "fail",
    detail: `/Flags ${flags} declares ${symbolic ? "Symbolic" : "Nonsymbolic"}. ${evidence}`,
  };
}

export {
  checkFontFlags,
  checkFontRepertoire,
  checkReservedFontFlags,
  isAdobeLatinName,
  repertoireVerdict,
};
