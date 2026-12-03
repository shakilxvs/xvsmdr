import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { Buffer } from 'node:buffer'
import { cleanFile, inspectFile, containsContentCredentials, findContentCredentials, stripWebPMetadata } from './metadata'

const asFile=(bytes:Uint8Array[],name:string,type='application/octet-stream')=>{const data=Buffer.concat(bytes.map(part=>Buffer.from(part)));return {name,type,size:data.length,arrayBuffer:async()=>{const copy=new Uint8Array(data.length);copy.set(data);return copy.buffer}} as unknown as File}
const blobBytes=(blob:Blob)=>new Promise<Uint8Array>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(new Uint8Array(reader.result as ArrayBuffer));reader.onerror=()=>reject(reader.error);reader.readAsArrayBuffer(blob)})

describe('provenance detection is container-aware',()=>{
  const tag=(value:string)=>new TextEncoder().encode(value)
  const pngChunk=(name:string,payload:Uint8Array)=>{
    const out=new Uint8Array(12+payload.length)
    new DataView(out.buffer).setUint32(0,payload.length,false)
    out.set(tag(name),4);out.set(payload,8)
    return out
  }
  it('does not treat incidental text in PNG image data as Content Credentials',()=>{
    const signature=new Uint8Array([137,80,78,71,13,10,26,10])
    const incidental=pngChunk('IDAT',tag('pixels contain the words c2pa and jumbf'))
    const end=pngChunk('IEND',new Uint8Array())
    const bytes=new Uint8Array(signature.length+incidental.length+end.length)
    bytes.set(signature);bytes.set(incidental,signature.length);bytes.set(end,signature.length+incidental.length)
    expect(containsContentCredentials(bytes)).toBe(false)
  })
  it('detects the format-defined caBX C2PA chunk in PNG and identifies it',()=>{
    const signature=new Uint8Array([137,80,78,71,13,10,26,10])
    const c2pa=pngChunk('caBX',tag('manifest'))
    const end=pngChunk('IEND',new Uint8Array())
    const bytes=new Uint8Array(signature.length+c2pa.length+end.length)
    bytes.set(signature);bytes.set(c2pa,signature.length);bytes.set(end,signature.length+c2pa.length)
    expect(containsContentCredentials(bytes)).toBe(true)
    expect(findContentCredentials(bytes)).toEqual({format:'PNG',marker:'caBX chunk'})
  })
  it('refuses to generate a cleaned image copy when real PNG provenance is present',async()=>{
    const signature=new Uint8Array([137,80,78,71,13,10,26,10])
    const c2pa=pngChunk('caBX',tag('manifest'))
    const end=pngChunk('IEND',new Uint8Array())
    const bytes=new Uint8Array(signature.length+c2pa.length+end.length)
    bytes.set(signature);bytes.set(c2pa,signature.length);bytes.set(end,signature.length+c2pa.length)
    const source=asFile([bytes],'provenance.png','image/png')
    await expect(cleanFile(source)).rejects.toThrow('Content Credentials detected in PNG (caBX chunk)')
  })
  it('detects a C2PA chunk in a RIFF container without scanning chunk payload text',()=>{
    const riffChunk=(name:string,payload:Uint8Array)=>{
      const out=new Uint8Array(8+payload.length+(payload.length&1))
      out.set(tag(name));new DataView(out.buffer).setUint32(4,payload.length,true);out.set(payload,8);return out
    }
    const head=tag('RIFF'),kind=tag('WEBP'),ordinary=riffChunk('VP8 ',tag('contains jumbf text')),c2pa=riffChunk('C2PA',tag('manifest'))
    const bytes=new Uint8Array(12+ordinary.length+c2pa.length)
    bytes.set(head);new DataView(bytes.buffer).setUint32(4,bytes.length-8,true);bytes.set(kind,8);bytes.set(ordinary,12);bytes.set(c2pa,12+ordinary.length)
    expect(containsContentCredentials(bytes)).toBe(true)
    expect(containsContentCredentials(bytes.slice(0,12+ordinary.length))).toBe(false)
  })
})

describe('WebP metadata stripping',()=>{
  const tag=(value:string)=>new TextEncoder().encode(value)
  const chunk=(name:string,payload:Uint8Array)=>{
    const out=new Uint8Array(8+payload.length+(payload.length&1))
    out.set(tag(name),0);new DataView(out.buffer).setUint32(4,payload.length,true);out.set(payload,8)
    return out
  }
  const join=(parts:Uint8Array[])=>{const size=parts.reduce((n,p)=>n+p.length,0),out=new Uint8Array(size);let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length}return out}
  it('removes ICC, EXIF and XMP chunks, fixes feature flags and preserves image data',()=>{
    const features=new Uint8Array(10);features[0]=0x2c;features[1]=7
    const vp8Data=new Uint8Array([11,22,33,44,55,66])
    const parts=[tag('RIFF'),new Uint8Array(4),tag('WEBP'),chunk('VP8X',features),chunk('ICCP',new Uint8Array([1,2,3])),chunk('EXIF',new Uint8Array([4,5])),chunk('XMP ',new Uint8Array([6,7,8])),chunk('VP8 ',vp8Data)]
    const input=join(parts);new DataView(input.buffer).setUint32(4,input.length-8,true)
    const result=stripWebPMetadata(input)
    expect(result.removedChunks).toEqual(['ICCP','EXIF','XMP '])
    expect(new TextDecoder().decode(result.bytes).includes('ICCP')).toBe(false)
    expect(new TextDecoder().decode(result.bytes).includes('EXIF')).toBe(false)
    expect(new TextDecoder().decode(result.bytes).includes('XMP ')).toBe(false)
    expect(result.bytes[20]&0x2c).toBe(0)
    expect(Array.from(result.bytes.slice(-vp8Data.length))).toEqual(Array.from(vp8Data))
    expect(new DataView(result.bytes.buffer).getUint32(4,true)).toBe(result.bytes.length-8)
  })
  it('does not create a cleaned copy when a WebP has no supported metadata chunks',()=>{
    const features=new Uint8Array(10)
    const vp8Data=new Uint8Array([9,8,7,6])
    const parts=[tag('RIFF'),new Uint8Array(4),tag('WEBP'),chunk('VP8X',features),chunk('VP8 ',vp8Data)]
    const input=join(parts);new DataView(input.buffer).setUint32(4,input.length-8,true)
    expect(()=>stripWebPMetadata(input)).toThrow('No supported EXIF, XMP or ICC metadata chunks')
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
