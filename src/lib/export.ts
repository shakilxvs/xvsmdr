import { BlobWriter,ZipWriter,BlobReader } from '@zip.js/zip.js'
import { uniqueFilename } from './files'
export type ExportItem={name:string;path?:string;blob:Blob}
export async function zipOutputs(items:ExportItem[]):Promise<Blob>{
 const writer=new BlobWriter('application/zip'),zip=new ZipWriter(writer),used=new Set<string>()
 for(const item of items){const parts=(item.path||item.name).split('/').filter(Boolean),base=parts.pop()||item.name,safe=uniqueFilename(base,used);await zip.add([...parts,safe].join('/'),new BlobReader(item.blob))}
 return zip.close()
}
export function downloadBlob(blob:Blob,filename:string):void{
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.style.display='none';document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000)
}

export type CleanupReceipt = {
 schema:'xvsmdr-cleanup-receipt/v2'
 tool:'XVSMDR'
 operation:'personal-metadata-cleanup'
 processedAt:string
 sourceFile:string
 outputFile:string
 inputBytes:number
 outputBytes:number
 actions:string[]
 fingerprints:{
  algorithm:'SHA-256'
  source:string|null
  output:string|null
  note:string
 }
 provenanceCheck:{
  status:'detected'|'not-detected'|'not-checked'
  marker?:string
  summary:string
 }
 verification:{
  reopened:true
  readableProperties:string[]
  summary:string
 }
}
export function makeReceiptExportItem(name:string,path:string,receipt:CleanupReceipt):ExportItem{
 const receiptName=name+'.xvsmdr.json'
 const receiptPath=path+'.xvsmdr.json'
 return {name:receiptName,path:receiptPath,blob:new Blob([JSON.stringify(receipt,null,2)+'\n'],{type:'application/json'})}
}


/**
 * Computes a local SHA-256 fingerprint for a Blob.
 * Files above 128 MiB are skipped to avoid another large in-memory allocation.
 * A null result means hashing was unavailable or intentionally skipped.
 */
export async function sha256Hex(blob:Blob):Promise<string|null>{
 if(blob.size>128*1024*1024||!globalThis.crypto?.subtle)return null
 try{
  const digest=await globalThis.crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
 }catch{return null}
}
