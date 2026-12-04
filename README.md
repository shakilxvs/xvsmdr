# XVSMDR

An ad-free, privacy-first browser workspace for inspecting and removing supported personal metadata from images, PDFs, Office documents and media.

## Privacy-first scope

XVSMDR is designed to remove personal/descriptive metadata such as GPS coordinates, device/camera identifiers, author fields, comments, timestamps and embedded EXIF/IPTC/XMP fields where the format-specific cleaner supports them.

It does not fabricate camera models, GPS coordinates, capture times or provenance. It does not remove or invalidate Content Credentials (C2PA). When a supported provenance marker is detected, the file is shown as **Protected**, and no cleaned copy is generated. AI detectors and platform labels may use signals other than ordinary metadata; XVSMDR does not promise detector avoidance or AI-label removal.

## Current format support

| Format | Inspection | Personal metadata cleaning |
| --- | --- | --- |
| JPEG | EXIF, GPS, IPTC, XMP and readable image properties | Removes EXIF, XMP, IPTC APP13 resources and JPEG comments. Preserves ICC color profile and compressed image scan. |
| PNG | EXIF, XMP and readable image properties | Removes eXIf, tEXt, zTXt, iTXt and tIME chunks. Preserves pixel, animation and color-rendering chunks. |
| WebP | EXIF, XMP and readable image properties | Removes EXIF and XMP chunks. Preserves ICC color profile, image bitstream and animation chunks. |
| PDF | Common Info properties, page count and XMP presence | Clears common Info properties and catalog XMP reference. Does not remove attachments, comments, signatures, hidden objects or embedded files. |
| DOCX, PPTX, XLSX | Standard core and application properties | Removes standard core, application and custom property parts and their package references. |
| MP3 | Common ID3v2 text frames | Removes leading ID3v2 and trailing ID3v1 tags. |
| WAV | RIFF INFO tags and browser-readable technical properties | Removes the RIFF INFO chunk. |
| Video | Browser-readable duration and dimensions | No video metadata cleaner in this build. |
| Other image/audio formats and legacy Office formats | Format/browser dependent | Not supported unless listed above. |

**Color profiles:** ICC profiles are preserved by default because they affect color appearance and are not ordinarily personal identifiers.

## Inspection report

Readable properties are grouped into Location, Device & capture, Author & identity, Descriptions & tags, and Other details. The categories are intended to make review easier. They are heuristic labels, not a definitive sensitivity classification or a complete inventory of every possible metadata location in a file. The property count reflects only fields read by the current format parser.


**Provenance:** C2PA Content Credentials are authenticity/provenance information, not ordinary personal metadata. XVSMDR checks structural markers in supported PNG (`caBX`), JPEG (APP11 JUMBF), RIFF (including WebP/WAV/AVI) and ISO-BMFF containers (including MP4/MOV/HEIF/AVIF). A detected record is preserved and the file is shown as **Protected**. A **not detected** result means only that these supported markers were not found by the current parser. It is not an AI-origin verdict and cannot predict social-platform labels. Formats outside this scope, and files over 128 MB, are reported as **Not checked** rather than receiving a misleading negative result.

## Export behavior

- Cleaning mode exports only files for which a cleaned output was actually generated.
- By default, cleaning exports include an adjacent `.xvsmdr.json` processing receipt for each output. Version 2 receipts record processing time, filenames and sizes, the cleanup actions, local SHA-256 fingerprints when available, the provenance-check outcome, and the parser-readable properties found after reopening the output. Hashing is skipped for files larger than 128 MiB or when Web Crypto is unavailable. The verification report is format-specific, not a forensic guarantee, camera-original claim, or authenticity certificate. The option can be turned off in the workspace.
- Unsupported, unchanged or provenance-protected files are not exported as cleaned copies.
- Originals are never overwritten.
- Multiple successful outputs are packaged into a ZIP archive.
- The user receives format-specific notices about what was removed and what remains.

## Local development

Install dependencies with npm install, run automated tests with npm run test, build with npm run build, and start development with npm run dev.

## Deployment

Cloudflare Pages project: xvsmdr

Production branch: main

Build command: npm install && npm run build

Output directory: dist

Files are processed in the browser and are not uploaded to an XVSMDR server by the metadata operations.
