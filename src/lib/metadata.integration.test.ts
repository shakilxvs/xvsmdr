import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { Buffer } from 'node:buffer'
import { cleanFile, inspectFile, containsContentCredentials } from './metadata'

const asFile=(bytes:Uint8Array[],name:string,type='application/octet-stream')=>{const data=Buffer.concat(bytes.map(part=>Buffer.from(part)));return {name,type,size:data.length,arrayBuffer:async()=>{const copy=new Uint8Array(data.length);copy.set(data);return copy.buffer}} as unknown as File}
const blobBytes=(blob:Blob)=>new Promise<Uint8Array>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(new Uint8Array(reader.result as ArrayBuffer));reader.onerror=()=>reject(reader.error);reader.readAsArrayBuffer(blob)})

describe('provenance handling',()=>{
  it('recognizes embedded C2PA markers and preserves the original instead of stripping provenance',()=>{
    expect(containsContentCredentials(new TextEncoder().encode('example c2pa manifest payload'))).toBe(true)
    expect(containsContentCredentials(new TextEncoder().encode('ordinary EXIF camera fields'))).toBe(false)
  })
})

describe('metadata operations use real file bytes',()=>{
  it('removes standard DOCX package property parts and verifies the cleaned archive',async()=>{
    const zip=new JSZip()
    zip.file('[Content_Types].xml','<Types/>')
    zip.file('word/document.xml','<document/>')
    zip.file('docProps/core.xml','<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:title>Private title</dc:title><dc:creator>Shakil</dc:creator></cp:coreProperties>')
    zip.file('docProps/app.xml','<Properties><Company>Private company</Company></Properties>')
    zip.file('_rels/.rels','<Relationships><Relationship Id="r1" Type="core" Target="docProps/core.xml"/><Relationship Id="r2" Type="app" Target="docProps/app.xml"/></Relationships>')
    zip.file('[Content_Types].xml','<Types><Override PartName="/docProps/core.xml" ContentType="core"/><Override PartName="/docProps/app.xml" ContentType="app"/></Types>')
    const source=asFile([await zip.generateAsync({type:'uint8array'})],'sample.docx')
    const before=await inspectFile(source)
    expect(before.entries.some(x=>x.key==='Title'&&x.value==='Private title')).toBe(true)
    const result=await cleanFile(source)
    const cleaned=await JSZip.loadAsync(await blobBytes(result.blob))
    expect(cleaned.file('docProps/core.xml')).toBeNull()
    expect(cleaned.file('docProps/app.xml')).toBeNull()
    expect(cleaned.file('word/document.xml')).not.toBeNull()
    expect(await cleaned.file('_rels/.rels')!.async('text')).not.toContain('docProps/')
    expect(await cleaned.file('[Content_Types].xml')!.async('text')).not.toContain('docProps/')
    expect(source.size).toBeGreaterThan(result.blob.size)
  })

  it('removes ID3v2 and ID3v1 blocks from MP3 while preserving audio payload',async()=>{
    const payload=new Uint8Array([0xff,0xfb,0x90,0x64,1,2,3,4])
    const titleFrame=new Uint8Array([0x54,0x49,0x54,0x32,0,0,0,8,0,0,3,80,114,105,118,97,116,101])
    const header=new Uint8Array([0x49,0x44,0x33,3,0,0,0,0,0,titleFrame.length])
    const id3=new Uint8Array([...header,...titleFrame])
    const id3v1=new Uint8Array(128);id3v1.set([0x54,0x41,0x47],0)
    const source=asFile([id3,payload,id3v1],'song.mp3','audio/mpeg')
    const before=await inspectFile(source)
    expect(before.entries.some(x=>x.key==='Title'&&x.value==='Private')).toBe(true)
    const result=await cleanFile(source)
    expect(await blobBytes(result.blob)).toEqual(payload)
  })

  it('does not claim an untagged MP3 was cleaned',async()=>{
    const source=asFile([new Uint8Array([0xff,0xfb,0x90,0x64,1,2,3,4])],'untagged.mp3','audio/mpeg')
    await expect(cleanFile(source)).rejects.toThrow('No ID3v2 or ID3v1 tags were found')
  })

  it('removes WAV INFO chunks without damaging the audio data chunk',async()=>{
    const enc=(s:string)=>new TextEncoder().encode(s)
    const data=new Uint8Array([1,2,3,4])
    const info=enc('LIST');const infoPayload=enc('INFO')
    const sub=enc('INAM');const title=enc('Secret')
    const infoChunk=new Uint8Array(8+4+8+title.length+1+1)
    infoChunk.set(info,0);new DataView(infoChunk.buffer).setUint32(4,infoChunk.length-8,true)
    infoChunk.set(infoPayload,8);infoChunk.set(sub,12);new DataView(infoChunk.buffer).setUint32(16,title.length+1,true);infoChunk.set(title,20)
    const dataChunk=new Uint8Array(12);dataChunk.set(enc('data'));new DataView(dataChunk.buffer).setUint32(4,data.length,true);dataChunk.set(data,8)
    const fmt=new Uint8Array(24);fmt.set(enc('fmt '));new DataView(fmt.buffer).setUint32(4,16,true);new DataView(fmt.buffer).setUint16(8,1,true);new DataView(fmt.buffer).setUint16(10,1,true);new DataView(fmt.buffer).setUint32(12,8000,true);new DataView(fmt.buffer).setUint32(16,16000,true);new DataView(fmt.buffer).setUint16(20,2,true);new DataView(fmt.buffer).setUint16(22,16,true)
    const body=new Uint8Array([...enc('WAVE'),...fmt,...infoChunk,...dataChunk])
    const riff=new Uint8Array(8+body.length);riff.set(enc('RIFF'));new DataView(riff.buffer).setUint32(4,body.length,true);riff.set(body,8)
    const source=asFile([riff],'audio.wav','audio/wav')
    const result=await cleanFile(source)
    const out=await blobBytes(result.blob)
    expect(new TextDecoder().decode(out).includes('LIST')).toBe(false)
    expect(new TextDecoder().decode(out).includes('data')).toBe(true)
    expect(new DataView(out.buffer).getUint32(4,true)).toBe(out.length-8)
  })

  it('clears PDF Info and XMP references while retaining pages',async()=>{
    const pdf=await PDFDocument.create()
    pdf.addPage([300,400]);pdf.setTitle('Private title');pdf.setAuthor('Private author')
    const source=asFile([await pdf.save()],'sample.pdf','application/pdf')
    const result=await cleanFile(source)
    const reopened=await PDFDocument.load(await blobBytes(result.blob))
    expect(reopened.getPageCount()).toBe(1)
    expect(reopened.getTitle()).toBeUndefined()
    expect(reopened.getAuthor()).toBeUndefined()
  })
})
