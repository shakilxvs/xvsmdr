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
 schema:'xvsmdr-cleanup-receipt/v1'
 tool:'XVSMDR'
 operation:'personal-metadata-cleanup'
 processedAt:string
 sourceFile:string
 outputFile:string
 inputBytes:number
 outputBytes:number
 actions:string[]
 verification:string
}
export function makeReceiptExportItem(name:string,path:string,receipt:CleanupReceipt):ExportItem{
 const receiptName=name+'.xvsmdr.json'
 const receiptPath=path+'.xvsmdr.json'
 return {name:receiptName,path:receiptPath,blob:new Blob([JSON.stringify(receipt,null,2)+'\\n'],{type:'application/json'})}
}
