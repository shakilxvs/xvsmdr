# XVSMDR

A privacy-first browser workspace for inspecting and removing supported personal metadata from common image, document and media formats.

## Working operations

All processing runs locally in the browser. Original files are never overwritten.

| Format | Inspection | Cleaning |
| --- | --- | --- |
| JPEG, PNG, WebP | EXIF, IPTC and XMP where readable | Re-encode a clean copy (may change compression, profiles or animation) |
| PDF | Common Info properties, page count and XMP presence | Clear Info properties and the catalog XMP reference |
| DOCX, PPTX, XLSX | Standard core and application properties | Remove core, application and custom property package parts |
| MP3 | Common ID3v2 text frames | Strip leading ID3v2 and trailing ID3v1 tags |
| WAV | RIFF INFO tags and browser-readable technical properties | Remove the RIFF INFO chunk |
| Other audio | Browser-readable duration and file details where supported | Not supported |
| Video | Browser-readable duration and dimensions | Not supported |
| Legacy Office (DOC, PPT, XLS), RTF, ODP, ODS | Recognized but not parsed by this build | Not supported |

**Important limitations:** A successful clean operation only covers the explicitly listed personal metadata structures. Content Credentials (C2PA) are provenance records, not ordinary personal metadata, and are deliberately not silently removed. Files containing detected C2PA markers are skipped so their provenance is not erased. AI detectors may analyze image pixels or other signals; metadata cleanup cannot make a file reliably pass as a camera original or change its origin. It does not promise forensic removal of every possible embedded property. PDF attachments, comments, signatures, hidden objects and page-content metadata may remain. Office comments, tracked revisions and embedded objects may remain. MP3 tags stored in unsupported locations and other audio container metadata may remain. Image re-encoding can change quality, color profiles, animation and other non-pixel data. Review the output before sharing it.

Unsupported files are marked as skipped with an explanation. The original input is kept unchanged. Export copies downloads a copy for each selected file; multiple files are packaged as a ZIP.

## Development and verification

```bash
npm install
npm run test
npm run build
npm run dev
```

Automated tests cover file classification, archive property removal, MP3 ID3 removal, WAV INFO removal and PDF Info cleanup while preserving document pages.

## Deployment

Cloudflare Pages project: `xvsmdr`

Production branch: `main`

Build command: `npm install && npm run build`

Output directory: `dist`

## Privacy and SEO

Files are not uploaded to an XVSMDR server by these tools. The site includes a canonical URL, social metadata, robots.txt and sitemap.xml. Search visibility depends on crawlability, useful content and search-engine indexing.
