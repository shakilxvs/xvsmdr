import { describe, expect, it } from 'vitest'
import { categoryOf, formatBytes, safeFilename, uniqueFilename } from './files'
describe('file utilities',()=>{
  it('recognizes supported categories by extension',()=>{
    expect(categoryOf('photo.jpg')).toBe('image')
    expect(categoryOf('track.flac')).toBe('audio')
    expect(categoryOf('clip.mp4')).toBe('video')
    expect(categoryOf('report.pdf')).toBe('pdf')
    expect(categoryOf('brief.docx')).toBe('document')
    expect(categoryOf('deck.pptx')).toBe('presentation')
    expect(categoryOf('budget.xlsx')).toBe('spreadsheet')
  })
  it('formats byte sizes',()=>{ expect(formatBytes(0)).toBe('0 B'); expect(formatBytes(1048576)).toBe('1 MB') })
  it('sanitizes file names',()=>{ expect(safeFilename('../bad:name?.pdf')).toBe('.._bad_name_.pdf') })
  it('avoids duplicate names case-insensitively',()=>{
    const used=new Set<string>()
    expect(uniqueFilename('File.pdf',used)).toBe('File.pdf')
    expect(uniqueFilename('file.pdf',used)).toBe('file (2).pdf')
  })
})
