import * as exifr from 'exifr'
import { PDFDocument, PDFName } from 'pdf-lib'
import JSZip from 'jszip'
import { categoryOf, extensionOf, type FileCategory } from './files'

export type MetadataEntry = { key: string; value: string; group: string }
export type Inspection = { category: FileCategory; entries: MetadataEntry[]; notices: string[] }
export type CleanResult = { blob: Blob; notices: string[] }

/**
 * Detect C2PA only from its format-defined container markers.
 * Never scan arbitrary compressed image/audio bytes for words such as
 * "c2pa" or "jumbf": random encoded bytes can contain those strings.
 *
 * Structural markers covered here:
 * - PNG: the C2PA caBX ancillary chunk.
 * - RIFF containers (including WebP/WAV/AVI): the C2PA chunk.
 * - JPEG: APP11 segments carrying the C2PA box identifier.
 *
 * Other containers need their own parser and are not inferred from text.
 */
export type ContentCredentialsInfo = { format: string; marker: string }

export class ProvenancePreservedError extends Error {
  readonly code = 'PROVENANCE_PRESERVED'
  constructor(info: ContentCredentialsInfo) {
    super('Content Credentials detected in '+info.format+' ('+info.marker+'). This authenticity record is preserved, so XVSMDR did not create a cleaned copy.')
    this.name = 'ProvenancePreservedError'
  }
}

/**
 * Detect Content Credentials from format-defined container structures.
 * Arbitrary text scans are deliberately avoided because compressed pixel
 * data may contain the same character sequences by coincidence.
 */
export function findContentCredentials(bytes: Uint8Array): ContentCredentialsInfo | null {
  const ascii=(offset:number,length:number)=>String.fromCharCode(...bytes.slice(offset,offset+length))
  const pngSignature=[137,80,78,71,13,10,26,10]
  if(bytes.length>=8 && pngSignature.every((value,index)=>bytes[index]===value)){
    let offset=8
    while(offset+12<=bytes.length){
      const size=new DataView(bytes.buffer,bytes.byteOffset+offset,4).getUint32(0,false)
      const type=ascii(offset+4,4)
      if(offset+12+size>bytes.length) return null
      if(type==='caBX') return {format:'PNG',marker:'caBX chunk'}
      offset+=12+size
      if(type==='IEND') break
    }
    return null
  }
  if(bytes.length>=12 && ascii(0,4)==='RIFF'){
    let offset=12
    while(offset+8<=bytes.length){
      const type=ascii(offset,4)
      const size=new DataView(bytes.buffer,bytes.byteOffset+offset+4,4).getUint32(0,true)
      const end=offset+8+size+(size&1)
      if(end>bytes.length) return null
      if(type==='C2PA') return {format:'RIFF',marker:'C2PA chunk'}
      offset=end
    }
    return null
  }
  if(bytes.length>=4 && bytes[0]===0xff && bytes[1]===0xd8){
    let offset=2
    while(offset+4<=bytes.length){
      if(bytes[offset]!==0xff) break
      while(offset<bytes.length && bytes[offset]===0xff) offset++
      if(offset>=bytes.length) break
      const marker=bytes[offset++]
      if(marker===0xd9 || marker===0xda) break
      if(marker===0x01 || (marker>=0xd0 && marker<=0xd7)) continue
      if(offset+2>bytes.length) break
      const length=(bytes[offset]<<8)|bytes[offset+1]
      if(length<2 || offset+length>bytes.length) break
      const payloadStart=offset+2,payloadLength=length-2
      if(marker===0xeb && payloadLength>=4 && ascii(payloadStart,4)==='C2PA') return {format:'JPEG',marker:'APP11 C2PA marker'}
      offset+=length
    }
  }
  return null
}

export function containsContentCredentials(bytes: Uint8Array): boolean {
  return findContentCredentials(bytes)!==null
}
export type WebPMetadataStripResult = { bytes: Uint8Array; removedChunks: string[] }

export function stripWebPMetadata(input: Uint8Array): WebPMetadataStripResult {
  const readTag=(offset:number)=>String.fromCharCode(...input.slice(offset,offset+4))
  if(input.length<12 || readTag(0)!=='RIFF' || readTag(8)!=='WEBP') throw new Error('Invalid WebP RIFF container.')
  const chunks:{tag:string;bytes:Uint8Array}[]=[]
  const removedChunks:string[]=[]
  let offset=12
  while(offset+8<=input.length){
    const tag=readTag(offset)
    const size=new DataView(input.buffer,input.byteOffset+offset+4,4).getUint32(0,true)
    const start=offset+8,end=start+size+(size&1)
    if(end>input.length) throw new Error('Malformed WebP chunk length.')
    if(['ICCP','EXIF','XMP '].includes(tag)){removedChunks.push(tag)}
    else {
      const chunk=input.slice(offset,end)
      if(tag==='VP8X'){
        if(size!==10) throw new Error('Invalid VP8X feature header.')
        chunk[8] &= ~0x2c
      }
      chunks.push({tag,bytes:chunk})
    }
    offset=end
  }
  if(offset!==input.length) throw new Error('Trailing or truncated data in WebP container.')
  if(!removedChunks.length) throw new Error('No supported EXIF, XMP or ICC metadata chunks were found. No cleaned copy was created.')
  const total=12+chunks.reduce((sum,chunk)=>sum+chunk.bytes.length,0)
  const output=new Uint8Array(total)
  output.set(input.slice(0,12),0)
  let cursor=12
  for(const chunk of chunks){output.set(chunk.bytes,cursor);cursor+=chunk.bytes.length}
  new DataView(output.buffer).setUint32(4,total-8,true)
  return {bytes:output,removedChunks}
}


const printable = (value: unknown): string => value instanceof Date
  ? value.toISOString()
  : typeof value === 'object' ? JSON.stringify(value) : String(value)

const addEntry = (entries: MetadataEntry[], key: string, value: unknown, group: string) => {
  if (value !== undefined && value !== null && value !== '') entries.push({ key, value: printable(value), group })
}

function xmlValue(xml:string,tag:string):string {
  const match=xml.match(new RegExp('<(?:[A-Za-z0-9_.-]+:)?'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_.-]+:)?'+tag+'\\s*>','i'))
  return (match?.[1]||'').replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").trim()
}
async function inspectOffice(file:File):Promise<MetadataEntry[]> {
  const zip=await JSZip.loadAsync(await file.arrayBuffer()),entries:MetadataEntry[]=[]
  const core=zip.file('docProps/core.xml')
  if(core){
    const xml=await core.async('text')
    const fields:[string,string][]=[['Title','title'],['Subject','subject'],['Creator','creator'],['Keywords','keywords'],['Description','description'],['Last modified by','lastModifiedBy'],['Revision','revision'],['Created','created'],['Modified','modified'],['Category','category'],['Content status','contentStatus']]
    for(const [label,tag] of fields){const value=xmlValue(xml,tag);if(value)addEntry(entries,label,value,'Office properties')}
  }
  const app=zip.file('docProps/app.xml')
  if(app){
    const xml=await app.async('text')
    for(const tag of ['Application','AppVersion','Company','Manager','Template','TotalTime','Pages','Words','Characters','Slides','Notes','HiddenSlides']){const value=xmlValue(xml,tag);if(value)addEntry(entries,tag,value,'Application properties')}
  }
  return entries
}

function parseId3(fileBytes: Uint8Array, entries: MetadataEntry[]) {
  if (fileBytes.length < 10 || String.fromCharCode(...fileBytes.slice(0,3)) !== 'ID3') return
  const size = ((fileBytes[6]&0x7f)<<21)|((fileBytes[7]&0x7f)<<14)|((fileBytes[8]&0x7f)<<7)|(fileBytes[9]&0x7f)
  const end = Math.min(fileBytes.length, 10 + size)
  let offset = 10
  const labels: Record<string,string> = {TIT2:'Title',TPE1:'Artist',TALB:'Album',TDRC:'Year',TYER:'Year',TRCK:'Track',TCON:'Genre',TCOM:'Composer',TPUB:'Publisher'}
  while (offset + 10 <= end) {
    const id = String.fromCharCode(...fileBytes.slice(offset, offset+4))
    if (!/^[A-Z0-9]{4}$/.test(id) || id === '\\0\\0\\0\\0') break
    const frameSize = (fileBytes[3]===4)
      ? ((fileBytes[offset+4]&0x7f)<<21)|((fileBytes[offset+5]&0x7f)<<14)|((fileBytes[offset+6]&0x7f)<<7)|(fileBytes[offset+7]&0x7f)
      : (fileBytes[offset+4]<<24)|(fileBytes[offset+5]<<16)|(fileBytes[offset+6]<<8)|fileBytes[offset+7]
    if (!frameSize || offset+10+frameSize>end) break
    if (labels[id] && frameSize > 1) {
      const encoding = fileBytes[offset+10]
      const bytes = fileBytes.slice(offset+11, offset+10+frameSize)
      let value = ''
      try { value = new TextDecoder(encoding===1?'utf-16':encoding===2?'utf-16be':'utf-8').decode(bytes).replace(/\\0/g,'').trim() } catch { /* ignore malformed frame */ }
      addEntry(entries, labels[id], value, 'ID3 tags')
    }
    offset += 10 + frameSize
  }
}

async function inspectWav(file: File, entries: MetadataEntry[]) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length < 12 || String.fromCharCode(...bytes.slice(0,4)) !== 'RIFF') return
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.slice(offset,offset+4))
    const size = new DataView(bytes.buffer, bytes.byteOffset+offset+4,4).getUint32(0,true)
    const start = offset+8, end = Math.min(bytes.length,start+size)
    if (id === 'LIST' && String.fromCharCode(...bytes.slice(start,start+4)) === 'INFO') {
      let p=start+4
      const labels: Record<string,string> = {INAM:'Title',IART:'Artist',IPRD:'Album',ICRD:'Year',IGNR:'Genre',ICMT:'Comment',ISFT:'Software',ICOP:'Copyright'}
      while(p+8<=end) {
        const tag=String.fromCharCode(...bytes.slice(p,p+4))
        const len=new DataView(bytes.buffer,bytes.byteOffset+p+4,4).getUint32(0,true)
        addEntry(entries,labels[tag]||tag,new TextDecoder().decode(bytes.slice(p+8,Math.min(end,p+8+len))).replace(/\\0/g,'').trim(),'WAV INFO')
        p+=8+len+(len%2)
      }
    }
    offset=start+size+(size%2)
  }
}

async function inspectMedia(file: File, category: 'audio'|'video', entries: MetadataEntry[]) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return
  const url=URL.createObjectURL(file)
  try {
    const media=document.createElement(category==='audio'?'audio':'video')
    media.preload='metadata'
    await new Promise<void>((resolve,reject)=>{
      media.onloadedmetadata=()=>resolve()
      media.onerror=()=>reject(new Error('Media metadata could not be read'))
      media.src=url
    })
    addEntry(entries,'Duration (seconds)',Number.isFinite(media.duration)?media.duration.toFixed(2):'Unknown','Media')
    if (category==='video') {
      const video=media as HTMLVideoElement
      addEntry(entries,'Width',video.videoWidth,'Media')
      addEntry(entries,'Height',video.videoHeight,'Media')
    }
    addEntry(entries,'File size (bytes)',file.size,'File')
    addEntry(entries,'MIME type',file.type||'Not declared','File')
  } finally { URL.revokeObjectURL(url) }
}

export async function inspectFile(file: File): Promise<Inspection> {
  const category=categoryOf(file.name,file.type)
  const entries:MetadataEntry[]=[]
  const notices:string[]=[]
  if(category==='image') {
    const ext=extensionOf(file.name)
    const sourceBytes=new Uint8Array(await file.arrayBuffer())
    const provenance=findContentCredentials(sourceBytes)
    if(provenance) notices.push('Content Credentials found: '+provenance.format+' '+provenance.marker+'. This is provenance information, not camera/GPS metadata. XVSMDR preserves it and marks the file Protected.')
    if(!['jpg','jpeg','png','webp','tif','tiff','heic','heif','avif','dng','cr2','nef','arw'].includes(ext)) notices.push('Image format recognized, but metadata parsing depends on browser support.')
    try {
      const data=await exifr.parse(file,{tiff:true,exif:true,gps:true,iptc:true,xmp:true,icc:false})
      if(data) Object.entries(data).forEach(([key,value])=>addEntry(entries,key,value,key.toLowerCase().includes('gps')?'Location':'Image'))
      else notices.push('No readable EXIF, IPTC or XMP personal metadata was found.')
    } catch { notices.push('The image metadata parser could not read this file.') }
  } else if(category==='pdf') {
    try {
      const pdf=await PDFDocument.load(await file.arrayBuffer(),{ignoreEncryption:false,updateMetadata:false})
      addEntry(entries,'Title',pdf.getTitle(),'Document');addEntry(entries,'Author',pdf.getAuthor(),'Document')
      addEntry(entries,'Subject',pdf.getSubject(),'Document');addEntry(entries,'Keywords',pdf.getKeywords(),'Document')
      addEntry(entries,'Creator',pdf.getCreator(),'Document');addEntry(entries,'Producer',pdf.getProducer(),'Document')
      addEntry(entries,'Creation date',pdf.getCreationDate(),'Document');addEntry(entries,'Modification date',pdf.getModificationDate(),'Document')
      addEntry(entries,'Page count',pdf.getPageCount(),'Structure')
      if(pdf.catalog.get(PDFName.of('Metadata'))) notices.push('An XMP metadata stream is present in this PDF.')
      const infoRef=pdf.context.trailerInfo.Info
      if(infoRef){const info=pdf.context.lookup(infoRef) as unknown as {keys?:()=>unknown[]};if(info.keys)addEntry(entries,'Info dictionary entries',info.keys().length,'Structure')}
    } catch { notices.push('PDF inspection failed. The file may be encrypted, malformed or unsupported.') }
  } else if(category==='document'||category==='presentation'||category==='spreadsheet') {
    try {
      if(['docx','pptx','xlsx'].includes(extensionOf(file.name))) {
        const office=await inspectOffice(file);entries.push(...office)
        if(!office.length) notices.push('No standard Office core or application properties were found.')
      } else notices.push('Legacy Office formats are recognized but cannot be safely parsed in this browser build. Save as DOCX, PPTX or XLSX first.')
    } catch { notices.push('Office package inspection failed. The file may be encrypted, malformed or unsupported.') }
  } else if(category==='audio') {
    const ext=extensionOf(file.name)
    if(ext==='mp3') parseId3(new Uint8Array(await file.arrayBuffer()),entries)
    else if(ext==='wav') await inspectWav(file,entries)
    await inspectMedia(file,'audio',entries).catch(()=>notices.push('Browser playback metadata could not be read for this audio file.'))
    if(!entries.some(e=>e.group==='ID3 tags'||e.group==='WAV INFO')) notices.push('Embedded tag inspection is currently supported for MP3 ID3 and WAV INFO chunks. Other audio formats show browser-readable technical details only.')
  } else if(category==='video') {
    await inspectMedia(file,'video',entries).catch(()=>notices.push('The browser could not read this video container.'))
    notices.push('Video inspection currently reports browser-readable duration and dimensions, not every embedded container tag. Video metadata removal is not yet supported.')
  } else if(category==='text') {
    addEntry(entries,'File size (bytes)',file.size,'File');addEntry(entries,'MIME type',file.type||'Not declared','File')
    notices.push('Plain text files do not have a standard metadata container. File-system timestamps are not exposed by the browser.')
  } else notices.push('This file type is not supported yet.')
  return {category,entries,notices}
}

export async function cleanImageMetadata(file:File):Promise<CleanResult> {
  const ext=extensionOf(file.name)
  if(!['jpg','jpeg','png','webp'].includes(ext)) throw new Error('Image cleaning currently supports JPEG, PNG and WebP only.')
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  const provenance=findContentCredentials(sourceBytes)
  if(provenance) throw new ProvenancePreservedError(provenance)
  if(ext==='webp'){
    const result=stripWebPMetadata(sourceBytes)
    return {blob:new Blob([result.bytes.buffer.slice(result.bytes.byteOffset,result.bytes.byteOffset+result.bytes.byteLength) as ArrayBuffer],{type:'image/webp'}),notices:[`Removed WebP metadata chunks: ${result.removedChunks.join(', ')}. The ICC color profile was removed and color appearance may vary slightly. Image bitstream and animation chunks were preserved.`]}
  }
  if(typeof createImageBitmap==='undefined') throw new Error('This browser does not support local image re-encoding.')
  const bitmap=await createImageBitmap(file)
  try {
    const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height
    const ctx=canvas.getContext('2d');if(!ctx) throw new Error('Canvas is unavailable.')
    ctx.drawImage(bitmap,0,0)
    const type=ext==='jpg'||ext==='jpeg'?'image/jpeg':ext==='png'?'image/png':'image/webp'
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Image export failed.')),type,0.96))
    if(!blob.type) throw new Error('The browser could not encode this image.')
    const remaining=await exifr.parse(blob,{tiff:true,exif:true,gps:true,iptc:true,xmp:true,icc:false}).catch(()=>undefined)
    if(remaining && Object.keys(remaining).some(key=>/gps|latitude|longitude|xmp|iptc|artist|copyright|owner|serial/i.test(key))) throw new Error('The exported image still contains readable personal metadata. No cleaned copy was provided.')
    return {blob,notices:['Image was re-encoded. This removes common embedded metadata, but may change image compression or discard animation, color profiles and other non-pixel data.']}
  } finally {bitmap.close()}
}

export async function cleanPdfMetadata(file:File):Promise<CleanResult> {
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  if(containsContentCredentials(sourceBytes)) throw new Error('This PDF contains Content Credentials (C2PA). XVSMDR will not silently remove provenance records. The original was left unchanged.')
  const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false})
  const infoRef=pdf.context.trailerInfo.Info
  if(infoRef){const info=pdf.context.lookup(infoRef) as unknown as {delete?:(key:PDFName)=>void};if(info.delete)for(const key of ['Title','Author','Subject','Keywords','Creator','Producer','CreationDate','ModDate'])info.delete(PDFName.of(key))}
  pdf.catalog.delete(PDFName.of('Metadata'))
  return {blob:new Blob([await pdf.save()],{type:'application/pdf'}),notices:['Cleared the PDF Info dictionary and catalog XMP reference. This does not remove attachments, comments, signatures, hidden objects, embedded files or metadata embedded in page content.']}
}

export async function cleanOfficeMetadata(file:File):Promise<CleanResult> {
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  if(containsContentCredentials(sourceBytes)) throw new Error('This Office file contains Content Credentials (C2PA). XVSMDR will not silently remove provenance records. The original was left unchanged.')
  const ext=extensionOf(file.name)
  if(!['docx','pptx','xlsx'].includes(ext)) throw new Error('Only DOCX, PPTX and XLSX package files can be cleaned.')
  const zip=await JSZip.loadAsync(await file.arrayBuffer())
  const propertyPaths=['docProps/core.xml','docProps/app.xml','docProps/custom.xml']
  if(!propertyPaths.some(path=>zip.file(path))) throw new Error('No standard Office document properties were found to remove.')
  for(const path of propertyPaths) zip.remove(path)
  const rels=zip.file('_rels/.rels')
  if(rels){
    let xml=await rels.async('text')
    xml=xml.replace(/<Relationship\b(?=[^>]*\bTarget=["']docProps\/(?:core|app|custom)\.xml["'])[^>]*\/?\s*>/gi,'')
    zip.file('_rels/.rels',xml)
  }
  const types=zip.file('[Content_Types].xml')
  if(types){
    let xml=await types.async('text')
    xml=xml.replace(/<Override\b(?=[^>]*\bPartName=["']\/docProps\/(?:core|app|custom)\.xml["'])[^>]*\/?\s*>/gi,'')
    zip.file('[Content_Types].xml',xml)
  }
  const blob=await zip.generateAsync({type:'blob',mimeType:file.type||'application/octet-stream',compression:'DEFLATE',compressionOptions:{level:6}})
  return {blob,notices:['Removed the standard Office core, application and custom document-property parts. Comments, revisions, embedded objects and metadata stored elsewhere may remain.']}
}

function stripMp3Tags(bytes:Uint8Array):Uint8Array {
  let start=0,end=bytes.length,removed=false
  if(bytes.length>=10 && String.fromCharCode(...bytes.slice(0,3))==='ID3') {
    const size=((bytes[6]&0x7f)<<21)|((bytes[7]&0x7f)<<14)|((bytes[8]&0x7f)<<7)|(bytes[9]&0x7f)
    start=Math.min(bytes.length,10+size+((bytes[5]&0x10)?10:0));removed=true
  }
  if(end-start>=128 && String.fromCharCode(...bytes.slice(end-128,end-125))==='TAG'){end-=128;removed=true}
  if(!removed) throw new Error('No ID3v2 or ID3v1 tags were found in this MP3.')
  if(start>=end) throw new Error('No audio payload remained after removing tags.')
  return bytes.slice(start,end)
}

async function cleanWav(file:File):Promise<CleanResult> {
  const bytes=new Uint8Array(await file.arrayBuffer())
  if(bytes.length<12||String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||String.fromCharCode(...bytes.slice(8,12))!=='WAVE') throw new Error('Invalid WAV container.')
  const chunks:Uint8Array[]=[bytes.slice(0,12)]
  let offset=12,removed=false
  while(offset+8<=bytes.length) {
    const id=String.fromCharCode(...bytes.slice(offset,offset+4))
    const size=new DataView(bytes.buffer,bytes.byteOffset+offset+4,4).getUint32(0,true)
    const end=offset+8+size+(size%2)
    if(end>bytes.length) throw new Error('Malformed WAV chunk.')
    const isInfo=id==='LIST'&&String.fromCharCode(...bytes.slice(offset+8,offset+12))==='INFO'
    if(!isInfo) chunks.push(bytes.slice(offset,end));else removed=true
    offset=end
  }
  if(!removed) throw new Error('No WAV INFO metadata chunk was found to remove.')
  const total=chunks.reduce((sum,part)=>sum+part.length,0),out=new Uint8Array(total),view=new DataView(out.buffer)
  let p=0;for(const part of chunks){out.set(part,p);p+=part.length}
  view.setUint32(4,out.length-8,true)
  return {blob:new Blob([out],{type:'audio/wav'}),notices:['Removed the WAV INFO metadata chunk. Other RIFF chunks and non-INFO metadata may remain.']}
}

export async function cleanFile(file:File):Promise<CleanResult> {
  const category=categoryOf(file.name,file.type),ext=extensionOf(file.name)
  if(category==='image') return cleanImageMetadata(file)
  if(category==='pdf') return cleanPdfMetadata(file)
  if(category==='document'||category==='presentation'||category==='spreadsheet') return cleanOfficeMetadata(file)
  if(category==='audio'&&ext==='mp3') {
    const bytes=stripMp3Tags(new Uint8Array(await file.arrayBuffer()))
    return {blob:new Blob([bytes],{type:'audio/mpeg'}),notices:['Removed leading ID3v2 and trailing ID3v1 tags. Other metadata formats or tags in unsupported audio containers may remain.']}
  }
  if(category==='audio'&&ext==='wav') return cleanWav(file)
  throw new Error('Cleaning is not implemented for this format. The original file is unchanged.')
}
