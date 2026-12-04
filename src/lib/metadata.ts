import * as exifr from 'exifr'
import { PDFDocument, PDFName } from 'pdf-lib'
import JSZip from 'jszip'
import { categoryOf, extensionOf, type FileCategory } from './files'

export type MetadataEntry = { key: string; value: string; group: string }

export type MetadataSection = { title: string; description: string; entries: MetadataEntry[] }

/**
 * Groups parser-readable fields into practical review categories.
 * These labels are heuristics for navigation, not a sensitivity verdict.
 */
export function groupMetadataEntries(entries: MetadataEntry[]): MetadataSection[] {
  const sections: MetadataSection[] = [
    { title: 'Location', description: 'Coordinates and place-related fields can reveal where a file was created.', entries: [] },
    { title: 'Device & capture', description: 'Camera, device, software and capture-time details.', entries: [] },
    { title: 'Author & identity', description: 'Creator, owner, author and organization fields.', entries: [] },
    { title: 'Descriptions & tags', description: 'Titles, comments, keywords and notes may contain personal context.', entries: [] },
    { title: 'Other details', description: 'Technical, structural and playback properties reported by the current parser.', entries: [] }
  ]

  for (const entry of entries) {
    const field = entry.key.toLowerCase().replace(/[^a-z0-9]/g, '')
    let sectionIndex = 4
    if (/(gps|latitude|longitude|altitude|geotag|coordinates?|bearing|location)/.test(field)) sectionIndex = 0
    else if (/(author|creator|artist|owner|copyright|byline|lastmodifiedby|company|manager|publisher|contact|username|account|organization|organisation)/.test(field)) sectionIndex = 2
    else if (/(make|model|camera|lens|serial|firmware|software|datetime|timestamp|date|time|exposure|fnumber|aperture|shutter|iso|focal|flash|metering|whitebalance|orientation)/.test(field)) sectionIndex = 1
    else if (/(title|subject|keyword|description|comment|caption|instructions|rating|category|contentstatus|album|genre|composer|track|lyrics)/.test(field)) sectionIndex = 3
    sections[sectionIndex].entries.push(entry)
  }

  return sections.filter(section => section.entries.length > 0)
}
export type ProvenanceInspection = { status: 'detected'|'not-detected'|'not-checked'; info?: ContentCredentialsInfo; summary: string }
export type Inspection = { category: FileCategory; entries: MetadataEntry[]; notices: string[]; provenance?: ProvenanceInspection }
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
    const app11Parts:Uint8Array[]=[]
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
      if(marker===0xeb) app11Parts.push(bytes.slice(payloadStart,payloadStart+payloadLength))
      offset+=length
    }
    if(app11Parts.length){
      const length=app11Parts.reduce((sum,part)=>sum+part.length,0)
      const joined=new Uint8Array(length)
      let cursor=0
      for(const part of app11Parts){joined.set(part,cursor);cursor+=part.length}
      const app11Text=new TextDecoder('latin1').decode(joined).toLowerCase()
      // C2PA's JPEG manifest is a JUMBF superbox labelled c2pa.
      if(app11Text.includes('jumb') && app11Text.includes('c2pa')) return {format:'JPEG',marker:'APP11 JUMBF manifest'}
    }
  }
  // ISO-BMFF based files (MP4/MOV/HEIF/HEIC/AVIF) use a dedicated C2PA UUID box.
  if(bytes.length>=16 && ascii(4,4)==='ftyp'){
    const c2paUuid=[0xd8,0xfe,0xc3,0xd6,0x1b,0x0e,0x48,0x3c,0x92,0x97,0x58,0x28,0x87,0x7e,0xc4,0x81]
    let offset=0
    while(offset+8<=bytes.length){
      let size=new DataView(bytes.buffer,bytes.byteOffset+offset,4).getUint32(0,false)
      const type=ascii(offset+4,4)
      let header=8
      if(size===1){
        if(offset+16>bytes.length) break
        const high=new DataView(bytes.buffer,bytes.byteOffset+offset+8,4).getUint32(0,false)
        const low=new DataView(bytes.buffer,bytes.byteOffset+offset+12,4).getUint32(0,false)
        if(high!==0 || low<16) break
        size=low;header=16
      }else if(size===0) size=bytes.length-offset
      if(size<header || offset+size>bytes.length) break
      if(type==='uuid' && size>=header+16 && c2paUuid.every((value,index)=>bytes[offset+header+index]===value)){
        return {format:'ISO BMFF',marker:'C2PA UUID box'}
      }
      offset+=size
    }
  }
  return null
}

export function containsContentCredentials(bytes: Uint8Array): boolean {
  return findContentCredentials(bytes)!==null
}

function assertNoContentCredentials(bytes: Uint8Array): void {
  const info=findContentCredentials(bytes)
  if(info) throw new ProvenancePreservedError(info)
}
export type ContainerStripResult = { bytes: Uint8Array; removedChunks: string[] }

const PNG_SIGNATURE = new Uint8Array([137,80,78,71,13,10,26,10])
const textAt = (bytes:Uint8Array,offset:number,length:number) => String.fromCharCode(...bytes.slice(offset,offset+length))

/**
 * Removes PNG metadata chunks that can carry personal/descriptive data.
 * Pixel data, animation chunks and rendering chunks are kept intact.
 */
export function stripPngPersonalMetadata(input:Uint8Array):ContainerStripResult {
  if(input.length<8 || !PNG_SIGNATURE.every((value,index)=>input[index]===value)) throw new Error('Invalid PNG signature.')
  const removable=new Set(['eXIf','tEXt','zTXt','iTXt','tIME'])
  const chunks:Uint8Array[]=[]
  const removedChunks:string[]=[]
  let offset=8,foundIend=false
  while(offset+12<=input.length){
    const length=new DataView(input.buffer,input.byteOffset+offset,4).getUint32(0,false)
    const type=textAt(input,offset+4,4)
    const end=offset+12+length
    if(end>input.length) throw new Error('Malformed PNG chunk length.')
    const raw=input.slice(offset,end)
    if(removable.has(type)) removedChunks.push(type)
    else chunks.push(raw)
    offset=end
    if(type==='IEND'){foundIend=true;break}
  }
  if(!foundIend || offset!==input.length) throw new Error('PNG end marker is missing or trailing data is present.')
  if(!removedChunks.length) throw new Error('No supported personal PNG metadata chunks were found. The original was not changed.')
  const output=new Uint8Array(8+chunks.reduce((sum,chunk)=>sum+chunk.length,0))
  output.set(input.slice(0,8),0)
  let cursor=8
  for(const chunk of chunks){output.set(chunk,cursor);cursor+=chunk.length}
  return {bytes:output,removedChunks}
}

/**
 * Removes JPEG EXIF, XMP, IPTC and comment segments. ICC profiles and the
 * compressed image scan are preserved to avoid unnecessary color/quality loss.
 */
export function stripJpegPersonalMetadata(input:Uint8Array):ContainerStripResult {
  if(input.length<4 || input[0]!==0xff || input[1]!==0xd8) throw new Error('Invalid JPEG start-of-image marker.')
  const parts:Uint8Array[]=[input.slice(0,2)]
  const removedChunks:string[]=[]
  let offset=2,foundEnd=false
  while(offset<input.length){
    const start=offset
    if(input[offset]!==0xff) throw new Error('Malformed JPEG marker sequence.')
    while(offset<input.length && input[offset]===0xff) offset++
    if(offset>=input.length) throw new Error('Truncated JPEG marker.')
    const marker=input[offset++]
    if(marker===0xd9){parts.push(input.slice(start));foundEnd=true;break}
    if(marker===0xda){
      if(offset+2>input.length) throw new Error('Truncated JPEG scan header.')
      const length=(input[offset]<<8)|input[offset+1]
      if(length<2 || offset+length>input.length) throw new Error('Malformed JPEG scan header.')
      parts.push(input.slice(start));foundEnd=true;break
    }
    if(marker===0x01 || (marker>=0xd0 && marker<=0xd7)){
      parts.push(input.slice(start,offset));continue
    }
    if(offset+2>input.length) throw new Error('Truncated JPEG segment length.')
    const length=(input[offset]<<8)|input[offset+1]
    if(length<2 || offset+length>input.length) throw new Error('Malformed JPEG segment length.')
    const end=offset+length,payloadStart=offset+2,payloadLength=length-2
    const payload=textAt(input,payloadStart,Math.min(payloadLength,64))
    const isExif=marker===0xe1 && payload.startsWith('Exif\u0000\u0000')
    const isXmp=marker===0xe1 && (payload.startsWith('http://ns.adobe.com/xap/1.0/') || payload.startsWith('http://ns.adobe.com/xmp/extension/'))
    const isIptc=marker===0xed && payload.startsWith('Photoshop 3.0\u0000')
    const isComment=marker===0xfe
    if(isExif || isXmp || isIptc || isComment){
      removedChunks.push(isExif?'APP1-EXIF':isXmp?'APP1-XMP':isIptc?'APP13-IPTC':'COM')
    }else parts.push(input.slice(start,end))
    offset=end
  }
  if(!foundEnd) throw new Error('JPEG end-of-image or scan data was not found.')
  if(!removedChunks.length) throw new Error('No supported personal JPEG metadata segments were found. The original was not changed.')
  const length=parts.reduce((sum,part)=>sum+part.length,0),output=new Uint8Array(length)
  let cursor=0
  for(const part of parts){output.set(part,cursor);cursor+=part.length}
  return {bytes:output,removedChunks}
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
    if(['EXIF','XMP '].includes(tag)){removedChunks.push(tag)}
    else {
      const chunk=input.slice(offset,end)
      if(tag==='VP8X'){
        if(size!==10) throw new Error('Invalid VP8X feature header.')
        chunk[8] &= ~0x0c
      }
      chunks.push({tag,bytes:chunk})
    }
    offset=end
  }
  if(offset!==input.length) throw new Error('Trailing or truncated data in WebP container.')
  if(!removedChunks.length) throw new Error('No supported EXIF or XMP personal metadata chunks were found. No cleaned copy was created.')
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
  const ext=extensionOf(file.name)
  const checkedExtensions=new Set(['jpg','jpeg','png','webp','wav','avi','mp4','mov','m4v','heic','heif','avif','m4a'])
  let provenance:ProvenanceInspection={status:'not-checked',summary:'This format is outside the embedded Content Credentials container checks currently supported by XVSMDR.'}
  if(checkedExtensions.has(ext) && file.size<=128*1024*1024){
    const containerBytes=new Uint8Array(await file.arrayBuffer())
    const info=findContentCredentials(containerBytes)
    provenance=info
      ? {status:'detected',info,summary:'A supported provenance marker is present in this file container. XVSMDR preserves this record and will not create a cleaned copy.'}
      : {status:'not-detected',summary:'No supported embedded Content Credentials marker was detected. This does not prove whether a file is AI-generated, and it cannot predict labels applied by a platform.'}
    if(info) notices.push('Content Credentials found: '+info.format+' '+info.marker+'. This is provenance information, not camera/GPS metadata. XVSMDR preserves it and marks the file Protected.')
  } else if(checkedExtensions.has(ext)) {
    provenance={status:'not-checked',summary:'This file is larger than 128 MB. XVSMDR skipped the full-file provenance scan to avoid excessive in-browser memory use.'}
  }
  if(category==='image') {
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
  return {category,entries,notices,provenance}
}

export async function cleanImageMetadata(file:File):Promise<CleanResult> {
  const ext=extensionOf(file.name)
  if(!['jpg','jpeg','png','webp'].includes(ext)) throw new Error('Personal metadata cleaning currently supports JPEG, PNG and WebP.')
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  assertNoContentCredentials(sourceBytes)
  const result=ext==='jpg'||ext==='jpeg'
    ? stripJpegPersonalMetadata(sourceBytes)
    : ext==='png'
      ? stripPngPersonalMetadata(sourceBytes)
      : stripWebPMetadata(sourceBytes)
  const type=ext==='jpg'||ext==='jpeg'?'image/jpeg':ext==='png'?'image/png':'image/webp'
  const copy=result.bytes.slice()
  const blob=new Blob([copy.buffer as ArrayBuffer],{type})
  const remaining=await exifr.parse(blob,{tiff:true,exif:true,gps:true,iptc:true,xmp:true,icc:false}).catch(()=>undefined)
  if(remaining && Object.keys(remaining).some(key=>/gps|latitude|longitude|xmp|iptc|artist|copyright|owner|serial|imageDescription|userComment/i.test(key))){
    throw new Error('Verification found readable personal metadata in the output. No cleaned copy was provided.')
  }
  return {blob,notices:[`Removed supported personal metadata: ${result.removedChunks.join(', ')}. Image data and ICC color profile were preserved. Content Credentials are handled separately and are not removed.`]}
}

export async function cleanPdfMetadata(file:File):Promise<CleanResult> {
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  assertNoContentCredentials(sourceBytes)
  const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false})
  const infoRef=pdf.context.trailerInfo.Info
  if(infoRef){const info=pdf.context.lookup(infoRef) as unknown as {delete?:(key:PDFName)=>void};if(info.delete)for(const key of ['Title','Author','Subject','Keywords','Creator','Producer','CreationDate','ModDate'])info.delete(PDFName.of(key))}
  pdf.catalog.delete(PDFName.of('Metadata'))
  return {blob:new Blob([await pdf.save()],{type:'application/pdf'}),notices:['Cleared the PDF Info dictionary and catalog XMP reference. This does not remove attachments, comments, signatures, hidden objects, embedded files or metadata embedded in page content.']}
}

export async function cleanOfficeMetadata(file:File):Promise<CleanResult> {
  const sourceBytes=new Uint8Array(await file.arrayBuffer())
  assertNoContentCredentials(sourceBytes)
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
  assertNoContentCredentials(bytes)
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
