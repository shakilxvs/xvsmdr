import { describe,expect,it } from 'vitest'
import { makeReceiptExportItem, type CleanupReceipt } from './export'
const blobText=(blob:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsText(blob)})

describe('XVSMDR cleanup receipts',()=>{
  it('creates a JSON sidecar with a matching filename and truthful processing details',async()=>{
    const receipt:CleanupReceipt={
      schema:'xvsmdr-cleanup-receipt/v1',
      tool:'XVSMDR',
      operation:'personal-metadata-cleanup',
      processedAt:'2026-12-04T12:00:00.000Z',
      sourceFile:'photo.png',
      outputFile:'photo.png',
      inputBytes:1000,
      outputBytes:900,
      actions:['Removed PNG eXIf and tEXt chunks'],
      verification:'The cleaned output was reopened with the XVSMDR inspection engine.'
    }
    const item=makeReceiptExportItem('photo.png','Folder/photo.png',receipt)
    expect(item.name).toBe('photo.png.xvsmdr.json')
    expect(item.path).toBe('Folder/photo.png.xvsmdr.json')
    expect(item.blob.type).toBe('application/json')
    const parsed=JSON.parse(await blobText(item.blob))
    expect(parsed).toEqual(receipt)
    expect(parsed.processedAt).toBe('2026-12-04T12:00:00.000Z')
  })
})
