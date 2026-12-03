import { BlobWriter, ZipWriter, BlobReader } from '@zip.js/zip.js'
import { uniqueFilename } from './files'
export type ExportItem = { name: string; path?: string; blob: Blob }
export async function zipOutputs(items: ExportItem[]): Promise<Blob> {
  const writer = new BlobWriter('application/zip')
  const zip = new ZipWriter(writer)
  const used = new Set<string>()
  for (const item of items) {
    const parts = (item.path || item.name).split('/').filter(Boolean)
    const basename = parts.pop() || item.name
    const safe = uniqueFilename(basename, used)
    const path = [...parts, safe].join('/')
    await zip.add(path, new BlobReader(item.blob))
  }
  return zip.close()
}
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = filename; anchor.style.display = 'none'
  document.body.append(anchor); anchor.click(); anchor.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url), 30_000)
}
