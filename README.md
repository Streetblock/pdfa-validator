# Streetblock PDF/A validator

This dependency-free ESM package inspects scalar Type 4 calculator programs used as
soft-mask transfer functions, JPEG 2000 images in JP2 containers, PDF signature
contents and selected TrueType and Type 1 font structures. A document-level PDF/A decision also
requires a PDF parser, profile rules and a report.

The checks run locally in Node, browsers and web workers. Clone this repository
and import the entry point directly. The `private` flag prevents accidental
publication to npm.

```sh
git clone https://github.com/Streetblock/pdfa-validator.git
cd pdfa-validator
node --test test/*.test.mjs
```

```js
import { inspectCalculator } from "./index.js";

const bytes = new TextEncoder().encode("{ dup mul }");
const finding = inspectCalculator(bytes, [0, 1]);
console.log(finding.status, finding.detail);
```

## Calculator API v1

Pass the decoded `Uint8Array` view of the calculator body, including braces,
and an ordered pair of finite numbers for the input domain. The function is
synchronous and leaves both inputs untouched. Each call has its own limits
for bytes, tokens, nesting, stack depth, branches and operations. It analyzes
the program without generating executable code.

The return value has a stable `status` and an explanatory `detail` string.
Use the status for decisions.

| Status    | Meaning                                                                                    |
| --------- | ------------------------------------------------------------------------------------------ |
| `pass`    | All inspected paths produce one finite numeric value.                                      |
| `fail`    | A definite violation was found, such as a forbidden token or a certain stack underflow.    |
| `unknown` | The available domain, supported operations or analysis budget do not establish the result. |

The caller resolves PDF objects, validates stream type, Domain and Range,
applies decoding limits and associates the finding with a rule and location.
The package does not access the DOM, PDF.js objects, invoices or files.

## PDF signature contents API v1

`checkSignatureContents(bytes)` takes the decoded PDF `/Contents` string as a
`Uint8Array`. The caller must establish the signature field, verify the original
string and check byte coverage separately. The synchronous result contains two
`{ id, status, detail }` entries for [PDF/A rules 6.4.3-2 and 6.4.3-3](https://github.com/veraPDF/veraPDF-validation-profiles/wiki/PDFA-Parts-2-and-3-rules#rule-643-2).

- Check the outer DER SignedData object, allowing only zero padding after it.
  Each signer must have an embedded X.509 certificate matching the issuer and
  serial number from [PKCS#7](https://www.rfc-editor.org/rfc/rfc2315#section-9.2)
  or the [CMS key identifier](https://www.rfc-editor.org/rfc/rfc5652#section-5.3).
  Exact issuer encodings are sufficient. An inconclusive directory name
  comparison can leave the certificate check open.
- Require exactly one top-level SignerInfo. Additional certificates and
  countersignatures or timestamps in unsigned attributes do not add signers.
  Malformed SignedData fails both checks. A missing certificate alone does
  not invalidate a structurally readable signer count.

These are structural checks. They do not authenticate the document or verify
the digest, signature value, trust chain, revocation status or signing time.
Algorithm-specific parameters, the semantics of extensions and nested
timestamps remain outside this inspection. The reader limits input to 2 MiB,
32,768 ASN.1 elements and nesting depth 32. Certificate matching is limited
to 32 signers and 256 certificate choices. Unsupported high-tag-number forms,
missing input and exhausted inspection budgets can yield `unknown`.

## JPEG 2000 API v1

Pass the complete input to `JPXDecode` as a `Uint8Array` view after removing
any outer filters. All checks are synchronous, read only the supplied view
and leave the bytes intact. The input limit is 4 MiB. A bare codestream
starting with SOC (`FF 4F`) lacks the signature box of the required
[JP2 or JPX file](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=44)
and fails the wrapper check. Unsupported JPX extensions and exhausted
inspection budgets can return `unknown`.

```js
import { checkJpxPdfA, inspectJpxAlpha, inspectJpxCodestream } from "./index.js";

const alpha = inspectJpxAlpha(jp2Bytes, 1);
const stream = inspectJpxCodestream(jp2Bytes);
const rules = checkJpxPdfA(jp2Bytes, { hasColorSpace: false });
```

- `inspectJpxAlpha(bytes, mode)` checks the header and channel definitions
  for the supplied `SMaskInData` mode (0 ignores opacity, 1 uses opacity,
  2 uses premultiplied opacity). In addition to `status` and `detail`, it
  returns `transparent` as `true`, `false` or `null` for inconclusive evidence.
  Use this field independently for the
  [page blending check](https://github.com/veraPDF/veraPDF-validation-profiles/wiki/PDFA-Parts-2-and-3-rules#rule-6210-2).
  When one unsigned opacity channel covers all colours and the nonzero
  PDF mode disagrees with its `cdef` type, `transparent` is `true` while
  `status` stays `unknown`. Preblending remains unresolved.
- `inspectJpxCodestream(bytes)` checks the first contained codestream, including
  marker segments, tile-part boundaries and the final EOC marker. Once the
  wrapper is resolved, `counts` records header segments, tile parts, tiles and
  open-ended tile parts. A damaged codestream can have a valid alpha header.
- `checkJpxPdfA(bytes, { hasColorSpace })` returns five independent
  `{ id, status, detail }` findings for
  [ISO 19005-3, 6.2.8.3-1 through -5](https://github.com/veraPDF/veraPDF-validation-profiles/wiki/PDFA-Parts-2-and-3-rules#rule-6283-1).
  Set `hasColorSpace` to `true` for a verified PDF colour-space override,
  `false` for confirmed absence and `null` for unresolved evidence.
  The override only satisfies rules 2–4. Otherwise, a single `colr` or
  the unique `APPROX=1` entry supplies the effective method and enumeration.
  Ambiguous selection leaves the method and enumeration open. Unavailable
  bytes, unsupported mappings or unverified JP2 and SIZ boundaries return
  `unknown` for all five rules. These checks cover one direct JP2 codestream.

  [T.800 I.5.3.1 and I.5.3.6](https://www.itu.int/rec/dologin_pub.asp?id=T-REC-T.800-201906-S%21%21PDF-E&lang=f&type=items#page=164)
  distinguish signedness from precision and colour from opacity. A complete
  `cdef` mapping excludes opacity channels from the colour count. A signed
  8-bit sample still has 8 bits. Both cases can differ from veraPDF 1.30.2.
  A `bpcc` box, excessive precision or proven differences between colour
  channel depths fail rule 5. Conflicting header and SIZ declarations alone
  leave rule 5 open and are checked separately by the wrapper inspection.

The checks do not decode image packets or verify rendered pixels. The caller
handles PDF filters, document-wide limits, object reuse and locations.
If an outer filter cannot be resolved, leave the input unavailable. For
`null` or `undefined` input, all checks return `unknown`. An empty
`Uint8Array` fails the required wrapper check. Only a supplied byte view
larger than 4 MiB triggers the input size limit.

### JPEG 2000 reference cases

The viewer's 131 synthetic JPEG 2000 cases include 62 distinct PDFs that
passed the archived veraPDF 1.30.2 PDF/A-3b profile and failed a local check.
Regenerating the PDFs reproduced all 131 SHA-256 values. Each rejection
had a structural or dictionary violation, so the checks remain unchanged.
The numbers below are the one-based suffixes of the reference filenames.

| Group | Cases | Reason for the local finding |
| --- | --- | --- |
| `alpha` | 08–09 | The PDF adapter detects mode 3 or a separate soft mask with nonzero mode. |
| `alpha` | 11, 18–21, 23, 28 | Missing, incomplete or malformed opacity mapping. |
| `alpha` | 27, 29, 32 | A box exceeds its parent or the image width disagrees with SIZ. |
| `codestream` | 07–14, 16–19, 21–23, 30, 32, 53 | Broken end marker, tile boundaries, part sequence or grid coverage. Case 07 affects the separate soft mask. |
| `codestream` | 24–25, 27–28, 33, 36, 39–49 | Missing, duplicate or invalid header fields, including too few quantization entries for the effective coding style. |
| `open` | 08–15, 20 | An open tile-part must be last, end at EOC and complete the grid and declared part counts. |
| `open` | 25–28, 30, 32 | Invalid SOP length or a packet marker forbidden by the effective tile coding style. |

[ISO 32000-1, 7.4.9](https://opensource.adobe.com/dc-acrobat-sdk-docs/standards/pdfstandards/pdf/PDF32000_2008.pdf#page=45)
requires one opacity channel covering all colours for nonzero `SMaskInData`.
Several [channel descriptions](https://www.itu.int/rec/dologin_pub.asp?id=T-REC-T.800-201906-S%21%21PDF-E&lang=f&type=items#page=164)
can describe that one channel. [T.800, Annex A](https://www.itu.int/rec/dologin_pub.asp?id=T-REC-T.800-201906-S%21%21PDF-E&lang=f&type=items#page=27)
defines the marker rules. The end marker terminates the
[codestream box payload](https://www.itu.int/rec/dologin_pub.asp?id=T-REC-T.800-201906-S%21%21PDF-E&lang=f&type=items#page=169).
Another JP2 box can follow it.

Decoding alone cannot settle these differences. For example, OpenJPEG
2.5.4 returned four red pixels with alpha 128 for `codestream-03`. With
the last tile removed in `codestream-53`, it returned a transparent black
pixel in the missing tile's position. Run `node --test test/jpeg2000.test.mjs`
for independent, paired structural checks using the bundled JP2 samples.

#### Five cases rejected by veraPDF 1.30.2 and left open by the viewer

These are four distinct PDFs. The archived reports cite
[6.2.8.3-1 and 6.2.8.3-5](https://github.com/veraPDF/veraPDF-validation-profiles/blob/v1.30.2/PDF_A/PDFA-3B.xml#L620-L675).

| Case | Evidence at the input to `JPXDecode` |
| --- | --- |
| `alpha-02`, `codestream-02` | Identical PDFs. FlateDecode restores the 261 bytes of `alpha-01` and `codestream-01`. |
| `open-02` | FlateDecode restores `open-01`, with `Psot = 0` in the last tile-part. |
| `alpha-39` | Decoding 522 hex digits followed by `>` restores `alpha-01`. The archived worker skipped this filter chain. |
| `alpha-04` | The two components are 8-bit grey and opacity. The `cdef` entries are `(0,0,1)` and `(1,1,0)`, so there is one colour channel. |

The four filtered cases all have three 8-bit colour channels and one
opacity channel. Version 1.30.2 [calls `getData()`](https://github.com/veraPDF/veraPDF-parser/blob/v1.30.2/src/main/java/org/verapdf/pd/images/PDXImage.java#L66-L72)
to read the [raw PDF stream](https://github.com/veraPDF/veraPDF-parser/blob/v1.30.2/src/main/java/org/verapdf/cos/COSObject.java#L350-L355).
The outer encoding hides the JP2 signature, leaving the
[channel count and bit depth at zero](https://github.com/veraPDF/veraPDF-parser/blob/v1.30.2/src/main/java/org/verapdf/external/JPEG2000.java#L41-L103).
For grey plus opacity it takes the
[component count from `ihdr`](https://github.com/veraPDF/veraPDF-parser/blob/v1.30.2/src/main/java/org/verapdf/external/JPEG2000.java#L140-L159)
as the colour count. Neither result establishes a violation in these samples.

The [PDF.js adapter](https://github.com/Streetblock/pdf.js/commit/0f7dbee229807e1884713c4f59bc91ce287eb3ff)
now verifies the filter chain, parameters, hex syntax, end marker and
byte budget for `alpha-39`. It shares the decoded bytes across the alpha,
codestream and five PDF/A checks. All seven pass on this input.
Changing only the first SIZ precision from 8 to 9 bits fails the alpha
and codestream checks and PDF/A rule 5.
Restricting opacity to red alone fails only the alpha check.

## CID collections API v1

`predefinedCidSystem(name)` returns the immutable registry, ordering and
supplement from ISO 32000-1:2008, Tables 118 and 119. A name outside
Table 118 returns `null`, even when a renderer knows that CMap.

`checkCidSystemInfo(font, encoding)` compares the two resolved collections
for PDF/A-3 rule `6.2.11.3.1-1`. The caller handles the Identity-H and
Identity-V exceptions and resolves PDF objects. Pass `null` for a missing
dictionary and `undefined` for an unreadable one. A matching CIDFont may
use an equal or lower supplement. The result is `pass`, `fail` or `unknown`.

## Font descriptor flags API v1

`checkFontFlags(flags)` checks the Symbolic and Nonsymbolic bits in any
font descriptor (ISO 32000-1:2008, 9.8.2, Table 123). Pass the resolved
`/Flags` integer. The result has a `status` and an explanatory `detail`.
Exactly one of bits 3 and 6 must be set. Values 4 and 32 pass, while
0 and 36 fail. Other bits have no effect on this check.

`checkReservedFontFlags(flags)` independently checks the reserved bits in
the same descriptor. [Table 123](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=291)
defines positions 1–4, 6, 7 and 17–19. Positions 5, 8–16 and 20–32 must
be clear. A failure lists every set reserved bit in ascending order,
starting with position 1 for the least significant bit.

Both functions return `unknown` for missing values, non-integers and
values outside the unsigned 32-bit range.
The caller handles font selection and glyph mapping independently.

`checkFontRepertoire(flags, glyphNames)` compares the declared class with
the complete array of names from one embedded font, including unused and
unencoded glyphs. [Section 9.8.2](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=292)
requires the exact [Annex D.2](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=661)
names for Nonsymbolic. The missing-glyph placeholder `.notdef` is excluded.
Pass `null` for incomplete inventories. Missing names, duplicate names,
empty inventories and conflicting flags leave this check open. Conventional
control slots (`.null` and `nonmarkingreturn`) alone cannot prove Symbolic.

`supportsCidRepertoire(system)` lets a caller skip decoding streams for
unsupported collections or unavailable supplements.
`checkCidTrueTypeRepertoire({ flags, system, bytes, cidToGid, cidSet })`
checks embedded CIDFontType2 programs without relying on glyph names.
Supply the descendant's `{ registry, ordering, supplement }`, the original
sfnt bytes, the explicit `"Identity"` mapping or decoded big-endian map
bytes, and the optional CIDSet bytes (omit only if absent). All byte
inputs use `Uint8Array`. A document adapter must keep an unreadable
mapping or set distinct from an absent optional entry.

Under [9.7.4.2](https://opensource.adobe.com/dc-acrobat-sdk-docs/standards/pdfstandards/pdf/PDF32000_2008.pdf#page=278)
and [9.8.2–3](https://opensource.adobe.com/dc-acrobat-sdk-docs/standards/pdfstandards/pdf/PDF32000_2008.pdf#page=292)
one embedded ideograph outside D.2 proves Symbolic and disproves
Nonsymbolic. The result names the collection, CID and GID. The lookup
uses Adobe's tables of [Japan1 kanji](https://github.com/adobe-type-tools/Adobe-Japan1#kanji-glyphs),
[GB1 hanzi](https://github.com/adobe-type-tools/Adobe-GB1#hanzi-glyphs),
[CNS1 hanzi](https://github.com/adobe-type-tools/Adobe-CNS1#hanzi-glyphs)
and [Korea1 hanja](https://ccjktype.fonts.adobe.com/2012/01/afdko-features-tips-tricks-part-2.html).
It includes unused CIDs and respects the first applicable supplement.
The witness must have a unique nonzero GID, a structurally readable
[simple outline](https://learn.microsoft.com/en-us/typography/opentype/spec/glyf)
and, when supplied, a matching CIDSet bit. The reader decodes both
coordinate streams within the glyph's own `loca` range. The extrema of
all points, including off-curve controls, must match the declared box.
The signed areas of the line and quadratic segments must have a nonzero
sum across the glyph. Cancellation is inconclusive, even for a visible
glyph. To bound work on repeated flags the reader inspects at most four
points per byte of glyph data. An inconclusive candidate is skipped and
the search continues. The check neither executes hinting instructions
nor attempts to recognize the drawing.

Absent a witness, the result stays `unknown`. This includes Adobe-Identity,
composite outlines alone and subsets with only Latin CIDs. Neither
ToUnicode nor a native TrueType cmap supplies the missing standard names.
Identity-H/V selects CIDs independently of the descendant's collection.
For example, the synthetic Adobe-Identity regression maps U+002D, U+00AD
and U+2010 to GID 882 in a font with nameless `post` format 3. Even a
valid outline at that index leaves both flag choices open.

## TrueType API v1

Pass the original, decoded font program as a `Uint8Array`. Keep its bytes
unchanged while using a reader. Readers work on the supplied view and do
not repair the font.

- `sfntSignature(bytes)` checks the TrueType signature only.
- `readTrueTypeRepertoire(bytes, { standardGlyphNames, glyphsUnicode })`
  reads a complete original `post` 1.0 or 2.0 name inventory. Supply the
  Macintosh standard ordering and the glyph-name-to-Unicode dictionary
  to cross-check Unicode mappings. Missing or ambiguous evidence yields
  `null`. Do not substitute names from a PDF encoding or ToUnicode.
- `readTrueTypeWidths(bytes)` returns a horizontal advance lookup keyed
  by original glyph ID for PDF/A rule `6.2.11.5-1`. Advances use 1000 units
  per em without rounding. The reader accounts for the shared final metric
  in [hmtx](https://learn.microsoft.com/en-us/typography/opentype/spec/hmtx).
  Unreadable metrics or out-of-range glyph IDs yield `null`.
- `trueTypeGlyphCount(bytes)` checks the glyph count and the offsets in
  `loca` against `glyf`. An empty outline is allowed. It returns the count
  or `null` if it cannot be verified.
- `inspectNativeTrueType(bytes)` distinguishes a verified missing native
  mapping (`status: "missing"`) from an unreadable or unsupported mapping
  (`null`). A reader with `status: "mapped"` selects Microsoft Symbol
  (3, 0) first, then Macintosh Roman (1, 0) if Symbol is absent. Check
  `usesMac`, `glyphIndex(code)` and `isGlyphIndexOutOfRange(code)` on this
  reader. Missing coverage alone does not prove that GID 0 was selected.
- `readSymbolicTrueType(bytes)` returns a reader for byte codes in the
  Windows Symbol or Macintosh subtable. Its `glyphIndex(code)` returns
  a glyph ID without inferring Unicode.
- `readTrueTypeMapping(bytes, { nativeEncoding, standardGlyphNames })`
  prefers Windows Unicode over Macintosh. The optional `nativeEncoding`
  flag selects Macintosh and excludes Windows Symbol. Use `usesMac` to
  select the input to `glyphIndex(code)` (one Macintosh byte or a 16-bit
  Windows code). Supply the standard 258 Macintosh glyph names in order
  to resolve `post` formats 1 and 2 through `postGlyphIndex(name)`.
  The `hasWindowsUnicode` field reports the availability of a verified
  Microsoft Unicode (3, 1) subtable independently of a native Mac lookup.
  Windows format 0 and duplicate (3, 1) records leave this field `null`.
  Their glyph IDs remain usable when all readable records agree on a code.
  A damaged candidate or conflicting IDs leave the lookup unresolved.
  For a `null` lookup, `isGlyphIndexOutOfRange(code)` identifies a known
  index beyond the original glyph array. Such an index cannot select a
  glyph and must not trigger a fallback to `post`.

Both readers return `null` for unsupported or ambiguous input. A lookup
returns a positive glyph ID for a mapping, zero for an unmapped code or
name (including glyph zero), and `null` for an unverified result. The
caller applies the PDF encoding, controls fallback to names and decides
whether the mapping satisfies the document's profile.

For a non-symbolic simple TrueType font, `checkTrueTypeEncoding` checks
PDF/A-3 rule `6.2.11.6-2` and returns a status and detail. Pass the resolved
`baseEncoding` name without the slash (`null` for absent, `undefined` for
unresolved) and `hasDifferences`. Even an empty array counts as present.
When present, supply `allNamesInGlyphList` for every declared name,
`embedded` for the original font program and its `hasWindowsUnicode` flag.
The encoding check is independent of glyph presence and ToUnicode coverage.

For symbolic simple TrueType fonts, use the following two checks independently
of glyph lookup, including in rendering mode 3.

- `checkSymbolicTrueTypeEncoding({ hasEncoding, baseEncoding })` checks
  rule `6.2.11.6-3`. Set `hasEncoding` to false for an absent PDF entry,
  true for a resolved entry and undefined for an unreadable one. A direct
  name or a named base fails. A dictionary without a resolved base stays
  unknown, since it is present but does not establish a named encoding.
- `checkNonSymbolicTrueTypeCmap(bytes)` checks rule `6.2.11.6-1` for
  non-symbolic fonts used for rendering. Duplicate Microsoft Symbol
  records cannot establish a non-symbolic encoding. Glyph coverage
  still requires checking the actual mappings for the codes used.
- `checkSymbolicTrueTypeCmap(bytes)` checks rule `6.2.11.6-4` on an
  embedded program. It counts encoding records even when offsets are
  shared. Multiple records require Microsoft Symbol (3, 0). A damaged
  directory leaves the result unknown.

## Type 1 API v1

The caller parses and decrypts the font, resolves glyphs and subroutines,
and supplies numbers, points or PostScript tokens. The package does not
execute PostScript. Keep the following state local to each inspection.

```js
import { checkType1OutlineBounds, includeType1CubicBounds } from "./index.js";

const outline = { innerBBox: null, outerBBox: null };
const numbers = new Map();
const budget = { remaining: 32 };
const points = [0, 4, 4, 0].map((y, x) => ({ x, y }));
includeType1CubicBounds(outline, numbers, points, true, budget);
checkType1OutlineBounds([0, 0, 3, 3], outline); // "pass"
```

- **Contours.** Accumulate line and cubic bounds in the same `outline`.
  Use the same `numbers` map when recording sums and quotients. The cubic
  helper consumes the caller's subdivision budget. The outer box proves
  containment, the inner box can establish a violation. If neither proves
  the result, the check returns `unknown`.
- **Counter control.** `checkType1CounterControl(args)` expects the horizontal
  and vertical groups in PostScript pop order. It returns `pass`, `fail` or
  `unknown` when the argument limit is exceeded.
- **OtherSubrs.** `type1OtherSubrStackReturns(tokens)` takes the tokens of the
  procedure body without its outer braces. It returns a fresh `Int8Array`
  indexed by input argument count. Each entry gives the proven number of
  original arguments returned, or `-1` for an unproven count. A `null`
  result means no count was proven. The caller must check for shadowed
  operators using the read-only `OTHER_SUBR_STACK_WORDS` list before relying
  on the result.

## Tests

Run `node --test test/*.test.mjs` from this directory. No PDF.js build or
dependency installation is needed.

## Integration and license

This repository is the source of the checks originally developed in the
[Streetblock PDF.js fork](https://github.com/Streetblock/pdf.js/tree/b38b01a331ce8486a6e50a9d13ec08b53d2837f8/packages/pdfa-validator).
Its history includes the six source files from before their extraction.
The fork pins a commit as a Git submodule and bundles the checks into its
worker. The viewer can therefore inspect PDF data without downloading code
from GitHub at runtime.

Licensed under the [Apache License 2.0](LICENSE).
