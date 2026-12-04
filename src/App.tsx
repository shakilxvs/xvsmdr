import { useCallback, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownToLine, ArrowRight, AudioLines, Check, ChevronDown, CircleHelp, File as FileIcon, FileAudio, FileImage, FileText, Film, Folder, FolderOpen, HardDrive, Info, LockKeyhole, Menu, Search, ShieldCheck, Sparkles, Upload, X } from 'lucide-react'
import { useDropzone } from 'react-dropzone'
import { categoryOf, fileLabel, formatBytes, type FileCategory } from './lib/files'
import { inspectFile, cleanFile, groupMetadataEntries, ProvenancePreservedError, type Inspection, type MetadataEntry } from './lib/metadata'
import { downloadBlob, zipOutputs, makeReceiptExportItem, sha256Hex, type ExportItem } from './lib/export'

type CleanupReceipt = { schema:'xvsmdr-cleanup-receipt/v2'; tool:'XVSMDR'; operation:'personal-metadata-cleanup'; processedAt:string; sourceFile:string; outputFile:string; inputBytes:number; outputBytes:number; actions:string[]; fingerprints:{algorithm:'SHA-256';source:string|null;output:string|null;note:string}; provenanceCheck:{status:'detected'|'not-detected'|'not-checked';marker?:string;summary:string}; verification:{reopened:true;readableProperties:string[];summary:string} }
type WorkspaceFile = { id:string; file:File; path:string; category:FileCategory; status:'ready'|'reading'|'done'|'error'|'protected'; inspection?:Inspection; output?:Blob; error?:string; receipt?:CleanupReceipt }
const id = () => crypto.randomUUID()
const categories: {key:FileCategory;label:string;icon:typeof FileIcon}[] = [
  {key:'image',label:'Images',icon:FileImage},{key:'audio',label:'Audio',icon:FileAudio},{key:'video',label:'Video',icon:Film},{key:'pdf',label:'PDF',icon:FileText},{key:'document',label:'Word',icon:FileIcon},{key:'presentation',label:'Slides',icon:FileText},{key:'spreadsheet',label:'Sheets',icon:FileText}
]
const pageCopy:Record<string,{title:string;description:string}> = {
  '/image-metadata-editor':{title:'Image metadata editor',description:'Inspect personal metadata in your photos and remove supported fields without inventing capture details.'},
  '/image-metadata-remover':{title:'Image metadata remover',description:'Review and remove supported personal photo metadata, including location fields, where available.'},
  '/pdf-metadata-editor':{title:'PDF metadata editor',description:'Inspect common PDF document properties and update supported fields without rebuilding the visible pages.'},
  '/pdf-metadata-remover':{title:'PDF metadata remover',description:'Clear common PDF information properties and download a new copy. Some advanced or indirect metadata may remain.'},
  '/word-metadata-editor':{title:'Word metadata editor',description:'Learn how document properties work and check current browser support for DOC and DOCX files.'},
  '/powerpoint-metadata-editor':{title:'PowerPoint metadata editor',description:'Review presentation properties and compatibility before changing a PPT or PPTX file.'},
  '/audio-metadata-editor':{title:'Audio metadata editor',description:'Explore common audio tags including artist, album, title, year and track information.'},
  '/video-metadata-editor':{title:'Video metadata tools',description:'Check container details and learn which video metadata operations are supported locally.'},
  '/bulk-metadata-editor':{title:'Bulk metadata editor',description:'Prepare a group of files, inspect supported properties and export processed copies together.'},
  '/privacy':{title:'Privacy comes first',description:'Files selected in the workspace are processed locally. They are not uploaded to an XVSMDR server.'},
  '/about':{title:'About XVSMDR',description:'A practical, privacy-first workspace for understanding and managing file metadata.'},
  '/help':{title:'Help & compatibility',description:'See what works today, what is partial, and what is not yet supported.'}
}

function MetadataInventory({ entries }: { entries: MetadataEntry[] }) {
  const sections = groupMetadataEntries(entries)
  const reviewCount = sections.filter(section => section.title !== 'Other details').reduce((total, section) => total + section.entries.length, 0)

  return <div className="metadata-inventory">
    <div className="metadata-overview">
      <div className="metadata-overview-stat"><b>{reviewCount}</b><span>fields worth reviewing</span></div>
      <div className="metadata-overview-stat"><b>{entries.length}</b><span>properties read by this parser</span></div>
      <p>These groups help you review the information found. They are heuristic categories, not a complete privacy or forensic assessment.</p>
    </div>
    <div className="metadata-sections">{sections.map(section => <section className="metadata-section" key={section.title}>
      <div className="metadata-section-heading"><div><h4>{section.title}</h4><p>{section.description}</p></div><span>{section.entries.length}</span></div>
      <div className="metadata-grid">{section.entries.map((entry, index) => <div className="metadata-pair" key={entry.key + '-' + index}><span>{entry.key}</span><b>{entry.value}</b></div>)}</div>
    </section>)}</div>
  </div>
}

function App(){
  const [files,setFiles]=useState<WorkspaceFile[]>([])
  const [selected,setSelected]=useState<string[]>([])
  const [query,setQuery]=useState('')
  const [activeCategory,setActiveCategory]=useState<FileCategory|'all'>('all')
  const [busy,setBusy]=useState(false)
  const [includeReceipt,setIncludeReceipt]=useState(true)
  const [notice,setNotice]=useState('')
  const [mobileNav,setMobileNav]=useState(false)
  const [activeTab,setActiveTab]=useState<'inspect'|'clean'>('inspect')
  const [searchOpen,setSearchOpen]=useState(false)
  const inputRef=useRef<HTMLInputElement>(null)
  const currentPath=window.location.pathname
  const copy=pageCopy[currentPath]
  const onDrop=useCallback((accepted:File[],rejected:unknown[])=>{
    const entries=accepted.map(file=>({id:id(),file,path:(file as File & {webkitRelativePath?:string}).webkitRelativePath||file.name,category:categoryOf(file.name,file.type),status:'ready' as const}))
    setFiles(old=>[...old,...entries])
    if(rejected.length)setNotice('Some files were not accepted by the browser.')
    if(entries.length)setNotice(`${entries.length} file${entries.length===1?'':'s'} added to this local workspace.`)
  },[])
  const {getRootProps,getInputProps,isDragActive,open}=useDropzone({onDrop,noClick:true,noKeyboard:true,multiple:true})
  const visible=useMemo(()=>files.filter(item=>(activeCategory==='all'||item.category===activeCategory)&&item.file.name.toLowerCase().includes(query.toLowerCase())),[files,activeCategory,query])
  const chosen=files.filter(f=>selected.includes(f.id))
  const addFolder=()=>inputRef.current?.click()
  const removeSelected=()=>{setFiles(old=>old.filter(f=>!selected.includes(f.id)));setSelected([]);setNotice('Removed from workspace. Original files on your device were not changed.')}
  const inspectSelected=async()=>{
    if(!chosen.length){setNotice('Choose at least one file first.');return}
    setBusy(true);setActiveTab('inspect')
    for(const item of chosen){
      setFiles(old=>old.map(f=>f.id===item.id?{...f,status:'reading'}:f))
      try{
        const inspection=await inspectFile(item.file)
        setFiles(old=>old.map(f=>f.id===item.id?{...f,status:inspection.provenance?.status==='detected'?'protected':'done',inspection}:f))
      }catch{
        setFiles(old=>old.map(f=>f.id===item.id?{...f,status:'error',error:'Could not inspect this file.'}:f))
      }
    }
    setBusy(false);setNotice('Inspection finished. Review each file for format-specific limitations.')
  }
  const selectedReady=chosen.length>0&&chosen.every(f=>f.inspection)
  const exportSelected=async()=>{
    const cleaningExport=activeTab==='clean'
    const eligible=cleaningExport?chosen.filter(f=>f.output):chosen
    if(!eligible.length){setNotice(cleaningExport?'No verified cleaned copies are ready. Run the metadata cleaner first.':'Choose at least one file first.');return}
    const outputs:ExportItem[]=eligible.map(f=>({name:f.file.name,path:f.path,blob:cleaningExport?f.output!:f.file}))
    if(cleaningExport&&includeReceipt){
      for(const item of eligible){
        if(item.receipt) outputs.push(makeReceiptExportItem(item.file.name,item.path||item.file.name,item.receipt))
      }
    }
    if(cleaningExport&&eligible.length<chosen.length)setNotice(eligible.length+' cleaned file(s) exported. '+(chosen.length-eligible.length)+' file(s) were skipped because cleaning did not produce an output.')
    if(outputs.length===1){downloadBlob(outputs[0].blob,outputs[0].name)}
    else {setBusy(true);try{const zip=await zipOutputs(outputs);downloadBlob(zip,cleaningExport?'xvsmdr-cleaned-export.zip':'xvsmdr-export.zip')}catch{setNotice('ZIP export failed. Try exporting a smaller selection.')}finally{setBusy(false)}}
  }
  const toggle=(fileId:string)=>setSelected(s=>s.includes(fileId)?s.filter(x=>x!==fileId):[...s,fileId])
  const startClean=async()=>{
    if(!chosen.length){setNotice('Choose at least one file first.');return}
    setActiveTab('clean');setBusy(true)
    let cleaned=0,skipped=0
    const failureDetails:string[]=[]
    for(const item of chosen){
      try{
        const result=await cleanFile(item.file)
        const outputFile=new File([result.blob],item.file.name,{type:item.file.type||result.blob.type,lastModified:Date.now()})
        const check=await inspectFile(outputFile)
        check.notices.push(...result.notices)
        const [sourceFingerprint,outputFingerprint]=await Promise.all([sha256Hex(item.file),sha256Hex(result.blob)])
        const provenance=check.provenance||{status:'not-checked' as const,summary:'This output format is outside the embedded Content Credentials checks currently supported by XVSMDR.'}
        const readableProperties=check.entries.map(entry=>entry.key)
        const receipt:CleanupReceipt={
          schema:'xvsmdr-cleanup-receipt/v2',
          tool:'XVSMDR',
          operation:'personal-metadata-cleanup',
          processedAt:new Date().toISOString(),
          sourceFile:item.file.name,
          outputFile:item.file.name,
          inputBytes:item.file.size,
          outputBytes:result.blob.size,
          actions:[...result.notices],
          fingerprints:{
            algorithm:'SHA-256',
            source:sourceFingerprint,
            output:outputFingerprint,
            note:'Fingerprints identify exact file bytes. A null value means hashing was skipped because the file was larger than 128 MiB, Web Crypto was unavailable, or hashing failed.'
          },
          provenanceCheck:{
            status:provenance.status,
            marker:provenance.info?provenance.info.format+' · '+provenance.info.marker:undefined,
            summary:provenance.summary
          },
          verification:{
            reopened:true,
            readableProperties,
            summary:'The output was reopened and inspected by XVSMDR. The listed properties are only what the current format parser can read; this is not a forensic guarantee that every metadata location is empty.'
          }
        }
        setFiles(old=>old.map(f=>f.id===item.id?{...f,output:result.blob,receipt,status:'done',inspection:check,error:undefined}:f))
        cleaned++
      }catch(error){
        skipped++
        const message=error instanceof Error?error.message:'Could not clean this file.'
        const isProtected=error instanceof ProvenancePreservedError
        failureDetails.push(item.file.name+': '+message)
        let inspection=item.inspection
        if(isProtected&&!inspection){try{inspection=await inspectFile(item.file)}catch{/* keep the protection explanation visible even if inspection is unavailable */}}
        setFiles(old=>old.map(f=>f.id===item.id?{...f,status:isProtected?'protected':'error',error:message,output:undefined,inspection}:f))
      }
    }
    setBusy(false)
    setNotice('Metadata cleaning finished: '+cleaned+' file(s) cleaned, '+skipped+' skipped. Originals were not changed.'+(failureDetails.length?' Details: '+failureDetails.join(' | '):'')+' Only successfully cleaned copies can be exported.')
  }
  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="XVSMDR home"><img src="/xvsmdr.svg" alt="" /><span>XVSMDR</span></a>
      <nav className={mobileNav?'nav nav-open':'nav'}>
        <a href="/">Home</a><a href="/#workspace">Workspace</a><a href="/#features">Features</a><a href="/about">About</a><a href="/help">Help</a>
      </nav>
      <div className="top-actions"><a className="privacy-pill" href="/privacy"><LockKeyhole size={14}/> Private by design</a><button className="icon-button mobile-menu" onClick={()=>setMobileNav(v=>!v)} aria-label="Toggle navigation">{mobileNav?<X size={20}/>:<Menu size={20}/>}</button></div>
    </header>
    {copy?<main className="content-page"><span className="eyebrow">XVSMDR GUIDE</span><h1>{copy.title}</h1><p className="lead">{copy.description}</p><section className="prose"><h2>How XVSMDR works</h2><p>Choose files on your device and inspect the metadata that the browser engines can read. Processing is designed to stay local. Your originals are never overwritten.</p><h2>Know the limits</h2><p>Metadata support depends on the file format, its internal structure, encryption, and the browser engine. A file extension alone does not mean every operation is supported. XVSMDR checks selected formats for embedded Content Credentials, preserves detected provenance, and clearly reports when a format is not covered. A missing marker is not an AI-authenticity verdict.</p><a className="primary-button" href="/#workspace">Open workspace <ArrowRight size={16}/></a></section></main>:<main>
      <section className="hero">
        <div className="hero-copy"><span className="eyebrow"><span className="eyebrow-dot"/> YOUR FILES. YOUR DEVICE.</span><h1>File metadata.<br/><span>Under your control.</span></h1><p>Inspect files and remove supported personal metadata. Privately, right in your browser.</p><div className="hero-points"><span><ShieldCheck size={15}/> Local processing</span><span><LockKeyhole size={15}/> No uploads</span><span><Sparkles size={15}/> Simple by design</span></div><a className="text-link" href="#workspace">Explore your files <ArrowRight size={16}/></a></div>
        <div className="hero-art" aria-hidden="true"><div className="art-glow"/><div className="art-card art-back"><div className="art-file-line"/><div className="art-file-line short"/><div className="art-file-line"/><div className="art-file-line tiny"/></div><div className="art-card art-front"><div className="art-file-top"><div className="art-file-icon"><FileImage size={23}/></div><span>IMAGE DETAILS</span><span className="art-dot"/></div><div className="art-title">summer-photo.jpg</div><div className="art-meta"><span>Camera</span><b>Canon EOS</b></div><div className="art-meta"><span>Location</span><b>Not shared</b></div><div className="art-meta"><span>Created</span><b>12 Aug 2026</b></div><div className="art-safe"><ShieldCheck size={15}/> Stays on this device</div></div><div className="art-float"><LockKeyhole size={16}/><span>100% local workflow</span></div></div>
      </section>
      <section className="workspace-section" id="workspace">
        <div className="section-heading"><div><span className="eyebrow">THE WORKSPACE</span><h2>Start with a file.</h2><p>Drop something in. Your originals stay untouched.</p></div><span className="local-badge"><span/> Local session</span></div>
        <div className="workspace-card" {...getRootProps()}>
          <input {...getInputProps()} />
          <input ref={inputRef} type="file" multiple {...({webkitdirectory:'',directory:''} as object)} className="visually-hidden" onChange={e=>{if(e.target.files)onDrop(Array.from(e.target.files),[]);e.target.value=''}} />
          {files.length===0?<div className={isDragActive?'dropzone dropzone-active':'dropzone'}>
            <div className="upload-symbol"><Upload size={22}/></div><h3>{isDragActive?'Drop your files here':'Bring your files here'}</h3><p>Images, audio, video and documents. Files never leave your device.</p><div className="upload-actions"><button className="primary-button" onClick={e=>{e.stopPropagation();open()}}><Upload size={16}/> Upload files</button><button className="secondary-button" onClick={e=>{e.stopPropagation();addFolder()}}><Folder size={16}/> Upload folder</button></div><span className="drop-hint">or drag and drop files anywhere in this area</span>
          </div>:<div className="library">
            <div className="library-toolbar"><div><h3>Your files <span className="count">{files.length}</span></h3><p>Only available in this browser session</p></div><div className="library-actions"><button className="secondary-button small" onClick={e=>{e.stopPropagation();open()}}><Upload size={14}/> Add files</button><button className="secondary-button small" onClick={e=>{e.stopPropagation();addFolder()}}><FolderOpen size={14}/> Add folder</button></div></div>
            <div className="filters"><div className="searchbox"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a file"/></div><select value={activeCategory} onChange={e=>setActiveCategory(e.target.value as FileCategory|'all')} aria-label="Filter by file type"><option value="all">All formats</option>{categories.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></div>
            <div className="file-list">{visible.map(f=>{const Icon=categories.find(c=>c.key===f.category)?.icon||FileIcon;return <div className={selected.includes(f.id)?'file-row file-row-selected':'file-row'} key={f.id}><label className="file-check"><input type="checkbox" checked={selected.includes(f.id)} onChange={()=>toggle(f.id)}/><span/></label><div className="file-icon"><Icon size={18}/></div><div className="file-info"><b>{f.file.name}</b><span>{fileLabel(f.category)} · {formatBytes(f.file.size)}{f.path!==f.file.name?' · '+f.path:''}</span>{f.error&&<span className="file-error">{f.error}</span>}</div><span className={'status status-'+f.status}>{f.status==='ready'?'Ready':f.status==='reading'?'Inspecting':f.status==='done'?(f.output?'Cleaned':'Inspected'):f.status==='protected'?'Protected':'Error'}</span><button className="row-remove" aria-label={'Remove '+f.file.name} onClick={()=>{setFiles(old=>old.filter(x=>x.id!==f.id));setSelected(s=>s.filter(x=>x!==f.id))}}><X size={16}/></button></div>})}</div>
            <div className="library-footer"><span>{selected.length} selected</span><div><button className="quiet-button" onClick={e=>{e.stopPropagation();setSelected(files.map(f=>f.id))}}>Select all</button><button className="quiet-button" onClick={e=>{e.stopPropagation();removeSelected()}}>Remove</button></div></div>
            {activeTab==='clean'&&<label className="receipt-option"><input type="checkbox" checked={includeReceipt} onChange={e=>setIncludeReceipt(e.target.checked)}/> Include XVSMDR cleanup receipt (.json) in export</label>}<div className="work-actions"><button className="secondary-button" disabled={!selected.length||busy} onClick={e=>{e.stopPropagation();inspectSelected()}}><Search size={15}/> Inspect metadata</button><button className="secondary-button" disabled={!selected.length||busy} onClick={e=>{e.stopPropagation();startClean()}}><Sparkles size={15}/> Clean personal metadata</button><button className="primary-button" disabled={!selected.length||busy||(activeTab==='clean'&&!chosen.some(f=>f.output))} onClick={e=>{e.stopPropagation();exportSelected()}}><ArrowDownToLine size={15}/> {activeTab==='clean'?'Export cleaned copies':'Export originals'}</button></div>
          </div>}
          {notice&&<div className="notice" role="status"><Info size={15}/>{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss"><X size={14}/></button></div>}
        </div>
        {chosen.some(f=>f.inspection)&&<div className="results-panel"><div className="results-heading"><div><span className="eyebrow">INSPECTION RESULTS</span><h3>What’s inside</h3></div><span className="result-count">{chosen.filter(f=>f.inspection).length} inspected</span></div>{chosen.filter(f=>f.inspection).map(f=><article className="result-file" key={f.id}><div className="result-file-title"><b>{f.file.name}</b><span>{f.inspection?.entries.length||0} readable properties</span></div>{f.inspection?.provenance&&<div className={'provenance-report provenance-'+f.inspection.provenance.status}><div className="provenance-report-title"><ShieldCheck size={15}/><b>{f.inspection.provenance.status==='detected'?'Content Credentials detected':f.inspection.provenance.status==='not-detected'?'No supported provenance marker detected':'Provenance check not available'}</b></div>{f.inspection.provenance.info&&<div className="provenance-marker">{f.inspection.provenance.info.format} · {f.inspection.provenance.info.marker}</div>}<p>{f.inspection.provenance.summary}</p><p className="provenance-footnote">This checks embedded container markers only. XVSMDR does not identify AI-generated content or predict social platform labels.</p></div>}{f.inspection?.entries.length?<MetadataInventory entries={f.inspection.entries}/>:null}{f.inspection?.notices.map((n,i)=><p className="limitation" key={i}><Info size={14}/>{n}</p>)}{f.error&&<p className="limitation"><Info size={14}/>{f.error}</p>}{f.output&&<p className="limitation"><Check size={14}/>A cleaned copy is ready to export. Your original file was not changed.</p>}{f.receipt&&<div className="audit-report"><div className="audit-heading"><ShieldCheck size={15}/><b>Cleanup verification</b><span>{formatBytes(f.receipt.inputBytes)} → {formatBytes(f.receipt.outputBytes)}</span></div><p>{f.receipt.verification.summary}</p><div className="audit-detail"><span>Readable properties after cleaning</span><b>{f.receipt.verification.readableProperties.length?f.receipt.verification.readableProperties.join(', '):'None reported by this parser'}</b></div><div className="audit-detail"><span>Provenance check</span><b>{f.receipt.provenanceCheck.status==='detected'?'Detected':f.receipt.provenanceCheck.status==='not-detected'?'Not detected':'Not checked'}{f.receipt.provenanceCheck.marker?' · '+f.receipt.provenanceCheck.marker:''}</b></div><div className="audit-hashes"><span>Original SHA-256</span><code>{f.receipt.fingerprints.source||'Not available'}</code><span>Cleaned copy SHA-256</span><code>{f.receipt.fingerprints.output||'Not available'}</code></div><p className="audit-note">{f.receipt.fingerprints.note}</p></div>}</article>)}</div>}
      </section>
      <section className="formats-section" id="features"><div className="section-heading"><div><span className="eyebrow">BUILT FOR REAL FILES</span><h2>One calm place for every format.</h2><p>Capabilities are format-specific and shown honestly.</p></div><a className="text-link" href="/help">View compatibility <ArrowRight size={15}/></a></div><div className="format-grid">{categories.map(({key,label,icon:Icon})=><div className="format-tile" key={key}><div className="format-icon"><Icon size={19}/></div><b>{label}</b><span>{key==='image'?'JPG, PNG, WebP, TIFF':key==='audio'?'MP3, WAV, FLAC, M4A':key==='video'?'MP4, MOV, MKV, WebM':key==='pdf'?'PDF properties':key==='document'?'DOC, DOCX, RTF':key==='presentation'?'PPT, PPTX, ODP':'XLS, XLSX, CSV, ODS'}</span></div>)}</div></section>
      <section className="privacy-section"><div className="privacy-icon"><ShieldCheck size={24}/></div><div><span className="eyebrow">PRIVATE BY DEFAULT</span><h2>Your files stay yours.</h2><p>XVSMDR processes selected files inside your browser. It removes supported personal metadata, does not fabricate camera or location details, and preserves detected Content Credentials. Some complex file operations remain format-dependent.</p><a href="/privacy" className="text-link">Read our privacy approach <ArrowRight size={15}/></a></div><div className="privacy-stat"><b>0</b><span>file uploads to our servers</span></div></section>
      <section className="faq-section"><span className="eyebrow">GOOD TO KNOW</span><h2>Simple, with no surprises.</h2><div className="faq-grid"><div><h3>Are my files uploaded?</h3><p>No. The workspace reads selected files locally and creates output files in your browser.</p></div><div><h3>Does every format support metadata removal?</h3><p>No. Cleaning is format-specific and some formats are not supported yet. Content Credentials are provenance records and are not silently removed. Metadata cleanup cannot change how an AI detector classifies the file.</p></div><div><h3>Will my original change?</h3><p>No. Export creates a separate copy. Removing a file from the workspace only clears the current session list.</p></div></div></section>
    </main>}
    <footer className="footer"><a className="brand" href="/"><img src="/xvsmdr.svg" alt=""/><span>XVSMDR</span></a><span>Private file tools. Built with care.</span><div><a href="/privacy">Privacy</a><a href="/about">About</a><a href="/help">Help</a></div><span className="copyright">© {new Date().getFullYear()} XVSMDR</span></footer>
  </div>
}
export default App
