import * as exifr from 'exifr'
import { PDFDocument } from 'pdf-lib'
import { categoryOf, extensionOf, type FileCategory } from './files'
export type MetadataEntry={key:string;value:string;group:string}
export type Inspection={category:FileCategory;entries:MetadataEntry[];notices:string[]}
const printable=(v:unknown)=>v instanceof Date?v.toISOString():typeof v==='object'?JSON.stringify(v):String(v)
export async function inspectFile(file:File):Promise<Inspection>{
 const category=categoryOf(file.name,file.type),entries:MetadataEntry[]=[],notices:string[]=[]
 const add=(key:string,value:unknown,group:string)=>{if(value!==undefined&&value!==null&&value!=='')entries.push({key,value:printable(value),group})}
 if(category==='image'){
  try{const data=await exifr.parse(file,{tiff:true,exif:true,gps:true,iptc:true,xmp:true,icc:false});if(data)Object.entries(data).forEach(([k,v])=>add(k,v,k.toLowerCase().includes('gps')?'Location':'Image'));else notices.push('No readable EXIF, IPTC or XMP metadata was found.')}
  catch{notices.push('This image format could not be fully parsed by the bundled browser engine.')}
 }else if(category==='pdf'){
  try{const pdf=await PDFDocument.load(await file.arrayBuffer(),{ignoreEncryption:false,updateMetadata:false});add('Title',pdf.getTitle(),'Document');add('Author',pdf.getAuthor(),'Document');add('Subject',pdf.getSubject(),'Document');add('Keywords',pdf.getKeywords(),'Document');add('Creator',pdf.getCreator(),'Document');add('Producer',pdf.getProducer(),'Document');add('Creation date',pdf.getCreationDate(),'Document');add('Modification date',pdf.getModificationDate(),'Document');add('Page count',pdf.getPageCount(),'Structure')}
  catch{notices.push('PDF inspection failed. The file may be encrypted, malformed or unsupported.')}
 }else if(category==='audio')notices.push('Audio tag inspection adapter is not yet available in this build.')
 else if(category==='video)notices.push('Video container and codec inspection is not yet wired.')
 else if(['document','presentation','spreadsheet'].includes(category))notices.push('Office package property inspection is not yet wired.')
 else notices.push('This format has no metadata inspection adapter yet.')
 return {category,entries,notices}
}
export async function editPdfMetadata(file:File,values:Record<string,string>):Promise<Blob>{
 if(extensionOf(file.name)!=='pdf')throw new Error('Only PDF files can use this editor.')
 const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false})
 const set=(k:string,fn:(v:string)=>void)=>{const v=values[k]?.trim();if(v)fn(v)}
 set('Title',v=>pdf.setTitle(v));set('Author',v=>pdf.setAuthor(v));set('Subject',v=>pdf.setSubject(v));set('Keywords',v=>pdf.setKeywords(v.split(',').map(s=>s.trim()).filter(Boolean)));set('Creator',v=>pdf.setCreator(v));set('Producer',v=>pdf.setProducer(v))
 return new Blob([await pdf.save()],{type:'application/pdf'})
}
export async function removePdfMetadata(file:File):Promise<Blob>{
 const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false})
 pdf.setTitle('');pdf.setAuthor('');pdf.setSubject('');pdf.setKeywords([]);pdf.setCreator('');pdf.setProducer('');pdf.setCreationDate(new Date(0));pdf.setModificationDate(new Date(0))
 return new Blob([await pdf.save()],{type:'application/pdf'})
}
