# XVSMDR

A privacy-first, browser-based metadata workspace for inspecting, editing, cleaning, and exporting supported media and document files.

## Principles

- Local-first processing. User files stay in the browser.
- No account requirement, remote file storage, or paid processing API.
- Never overwrite originals.
- Format-specific capability reporting. Unsupported operations are clearly identified.
- Accessible, responsive, minimal interface.

## Development

```bash
npm ci
npm run dev
npm run test
npm run build
```

## Deployment

The production target is Cloudflare Pages, built from `main` with output directory `dist`.

## Security and compatibility

File support is operation-specific. Inspection, editing, and metadata removal are independently reported. The application does not claim metadata has been removed unless the exported copy is re-inspected successfully.

See the in-app compatibility matrix for verified operations by format.
