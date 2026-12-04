import { describe,expect,it } from 'vitest'
import { makeReceiptExportItem, sha256Hex, type CleanupReceipt } from './export'
import { vi } from 'vitest'
const blobText=(blob:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsText(blob)})

describe('XVSMDR cleanup receipts',()=>{
  it('creates a JSON sidecar with a matching filename and truthful processing details',async()=>{
    const receipt:CleanupReceipt={
      schema:'xvsmdr-cleanup-receipt/v2',
      tool:'XVSMDR',
      operation:'personal-metadata-cleanup',
      processedAt:'2026-12-04T12:00:00.000Z',
      sourceFile:'photo.png',
      outputFile:'photo.png',
      inputBytes:1000,
      outputBytes:900,
      actions:['Removed PNG eXIf and tEXt chunks'],
      fingerprints:{algorithm:'SHA-256',source:'a'.repeat(64),output:'b'.repeat(64),note:'Fingerprints identify the exact file bytes. Hashing may be skipped for files larger than 128 MiB or unsupported browsers.'},
      provenanceCheck:{status:'not-detected',summary:'No supported embedded Content Credentials marker was detected.'},
      verification:{reopened:true,readableProperties:[],summary:'The output was reopened and inspected. This is a format-specific check, not a forensic guarantee.'}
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


describe('local file fingerprints',()=>{
  it('returns a lowercase SHA-256 hex digest using Web Crypto',async()=>{
    const digest=new Uint8Array([0xab,0xcd,0x01]).buffer
    const mockCrypto={subtle:{digest:vi.fn(async()=>digest)}}
    const mockBlob={size:11,arrayBuffer:vi.fn(async()=>new ArrayBuffer(11))} as unknown as Blob
    vi.stubGlobal('crypto',mockCrypto)
    try{
      await expect(sha256Hex(mockBlob)).resolves.toBe('abcd01')
      expect(mockCrypto.subtle.digest).toHaveBeenCalledWith('SHA-256',expect.any(ArrayBuffer))
    }finally{vi.unstubAllGlobals()}
  })
})
