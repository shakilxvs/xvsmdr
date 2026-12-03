export type FileCategory = 'image' | 'audio' | 'video' | 'pdf' | 'document' | 'presentation' | 'spreadsheet' | 'text' | 'unknown'
export type Operation = 'inspect' | 'edit' | 'remove'
export type Capability = 'supported' | 'partial' | 'unsupported'

const imageExt = new Set(['jpg','jpeg','png','webp','tif','tiff','heic','heif','avif','dng','cr2','nef','arw'])
const audioExt = new Set(['mp3','wav','m4a','aac','flac','ogg','opus'])
const videoExt = new Set(['mp4','mov','mkv','webm','avi','m4v'])
const documentExt = new Set(['doc','docx','rtf'])
const presentationExt = new Set(['ppt','pptx','odp'])
const spreadsheetExt = new Set(['xls','xlsx','ods','csv'])
const textExt = new Set(['txt','md'])

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index > -1 ? name.slice(index + 1).toLowerCase() : ''
}
export function categoryOf(name: string, mime = ''): FileCategory {
  const ext = extensionOf(name)
  if (imageExt.has(ext) || mime.startsWith('image/')) return 'image'
  if (audioExt.has(ext) || mime.startsWith('audio/')) return 'audio'
  if (videoExt.has(ext) || mime.startsWith('video/')) return 'video'
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf'
  if (documentExt.has(ext)) return 'document'
  if (presentationExt.has(ext)) return 'presentation'
  if (spreadsheetExt.has(ext)) return 'spreadsheet'
  if (textExt.has(ext) || mime.startsWith('text/')) return 'text'
  return 'unknown'
}
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB','MB','GB','TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${Number(value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2))} ${units[unit]}`
}
export function capabilityFor(category: FileCategory, operation: Operation): Capability {
  if (operation === 'inspect') {
    if (category === 'image' || category === 'audio' || category === 'pdf' || category === 'text') return 'partial'
    if (category === 'video' || category === 'document' || category === 'presentation' || category === 'spreadsheet') return 'partial'
    return 'unsupported'
  }
  if (category === 'image' || category === 'pdf') return 'partial'
  if (category === 'document' || category === 'presentation' || category === 'spreadsheet') return 'partial'
  return 'unsupported'
}
export function safeFilename(name: string): string {
  return name.replace(/[\\/\0-\x1f<>:"|?*]/g, '_').replace(/^\.+$/, 'file') || 'file'
}
export function uniqueFilename(name: string, used: Set<string>): string {
  const safe = safeFilename(name)
  if (!used.has(safe.toLowerCase())) { used.add(safe.toLowerCase()); return safe }
  const dot = safe.lastIndexOf('.')
  const base = dot > 0 ? safe.slice(0, dot) : safe
  const ext = dot > 0 ? safe.slice(dot) : ''
  let n = 2
  while (used.has(`${base} (${n})${ext}`.toLowerCase())) n++
  const result = `${base} (${n})${ext}`
  used.add(result.toLowerCase())
  return result
}
export function isSupportedCandidate(file: File): boolean {
  return categoryOf(file.name, file.type) !== 'unknown'
}
export function fileLabel(category: FileCategory): string {
  return ({ image:'Image', audio:'Audio', video:'Video', pdf:'PDF', document:'Word document', presentation:'Presentation', spreadsheet:'Spreadsheet', text:'Text', unknown:'Unknown' })[category]
}
