# XVSMDR

A privacy-first browser workspace for inspecting and managing metadata in images, audio, video and documents.

## Current status

This repository is an active work in progress. The initial interface and local file workspace are in place. Image EXIF inspection and common PDF information-property inspection are implemented. PDF information-property editing and clearing are available as limited operations.

Audio, video and Office document metadata adapters are not yet implemented. Do not treat an unsupported format as processed. Removing common PDF information properties does not guarantee removal of XMP, embedded attachments, comments, signatures, hidden objects or every metadata stream.

## Principles

- Local-first processing. Selected files are handled in the browser.
- No account or remote file storage is required by the workspace.
- Original files are never overwritten.
- Export creates new copies.
- Format-specific limitations are stated instead of claiming unsupported operations succeeded.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```

## Deployment

Cloudflare Pages project: `xvsmdr`

Production branch: `main`

Build command: `npm install && npm run build`

Output directory: `dist`

For GitHub Actions deployment, configure repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The token needs Cloudflare Pages deployment permissions for the target account.

## SEO

The app includes a canonical URL, social sharing metadata, robots.txt and a sitemap. Search indexing and rankings depend on a successfully deployed public site, crawlability, useful page content and external search-engine processing.
