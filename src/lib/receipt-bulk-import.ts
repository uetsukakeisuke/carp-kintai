/** Receipts stay on the device. One image is one claim; the server never receives a ZIP. */
export const BULK_LIMITS={count:60,sourceBytes:20_000_000,imageBytes:15_000_000,totalBytes:120_000_000,zipEntries:300} as const;
const IMAGE_TYPES:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',heic:'image/heic',heif:'image/heif'};
const imageType=(name:string)=>IMAGE_TYPES[name.split('.').pop()?.toLowerCase()??''];
export type ReceiptImport={files:File[],warnings:string[]};
const invalidZip=()=>new Error('ZIPの形式が不正か、対応していません。通常のZIPとして圧縮し直してください。');
const tooLarge=()=>new Error('ZIPの展開サイズが上限を超えています。ファイルを分けてください。');
/** Verify bounded central directory before passing a ZIP to the decoder. No ZIP64, split or encrypted archives. */
export function validateZipDirectory(bytes:Uint8Array){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);const u16=(p:number)=>v.getUint16(p,true),u32=(p:number)=>v.getUint32(p,true);
 let end=-1;for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--){if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){end=p;break}}
 if(end<0||u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw invalidZip();
 const count=u16(end+10),offset=u32(end+16),length=u32(end+12);
 if(count>BULK_LIMITS.zipEntries||offset+length!==end||offset>bytes.length)throw invalidZip();
 let cursor=offset,total=0;const sizes:number[]=[];
 for(let i=0;i<count;i++){
  if(cursor+46>end||u32(cursor)!==0x02014b50)throw invalidZip();
  const flags=u16(cursor+8),method=u16(cursor+10),packed=u32(cursor+20),size=u32(cursor+24),nameLen=u16(cursor+28),extraLen=u16(cursor+30),commentLen=u16(cursor+32);
  if(flags&1||![0,8].includes(method)||packed===0xffffffff||size===0xffffffff||u32(cursor+42)===0xffffffff||cursor+46+nameLen+extraLen+commentLen>end)throw invalidZip();
  if(size>BULK_LIMITS.imageBytes||total+size>BULK_LIMITS.totalBytes)throw tooLarge();
  total+=size;sizes.push(size);cursor+=46+nameLen+extraLen+commentLen;
 }
 if(cursor!==end)throw invalidZip();
 return {count,total,sizes};
}
type ChunkStream={on(event:'data',cb:(data:Uint8Array)=>void):ChunkStream;on(event:'error',cb:(error:Error)=>void):ChunkStream;on(event:'end',cb:()=>void):ChunkStream;resume():void;pause():void};
function boundedInflate(entry:{internalStream(type:'uint8array'):ChunkStream},max:number):Promise<Uint8Array>{
 return new Promise((resolve,reject)=>{
  let length=0,done=false;const chunks:Uint8Array[]=[];const stream=entry.internalStream('uint8array');
  stream.on('data',chunk=>{if(done)return;length+=chunk.byteLength;if(length>max){done=true;stream.pause();reject(tooLarge());return;}chunks.push(chunk)});
  stream.on('error',err=>{if(!done){done=true;reject(err)}});
  stream.on('end',()=>{if(done)return;done=true;const out=new Uint8Array(length);let at=0;for(const c of chunks){out.set(c,at);at+=c.length}resolve(out)});
  stream.resume();
 });
}
export async function importReceiptFiles(inputs:File[],remaining:number=BULK_LIMITS.count,maxTotal:number=BULK_LIMITS.totalBytes):Promise<ReceiptImport>{
 const warnings:string[]=[],files:File[]=[];let bytes=0;
 if(inputs.length>remaining)throw new Error('最大60枚です。残りは次の取り込みに分けてください。');
 const add=(f:File)=>{if(files.length>=remaining)throw new Error('最大60枚です。ZIPを分けてください。');
  if(!f.size||f.size>BULK_LIMITS.imageBytes)throw new Error(f.name+' は画像サイズが上限（15MB）を超えているか空です。');
  if(bytes+f.size>maxTotal)throw tooLarge();bytes+=f.size;files.push(f)};
 for(const f of inputs){
  if(/\.zip$/i.test(f.name)||f.type==='application/zip'||f.type==='application/x-zip-compressed'){
   if(f.size>BULK_LIMITS.sourceBytes)throw new Error(f.name+' はZIPの上限（20MB）を超えています。');
   const archive=new Uint8Array(await f.arrayBuffer());const info=validateZipDirectory(archive);
   const {default:JSZip}=await import('jszip');
   let zip;try{zip=await JSZip.loadAsync(archive,{createFolders:false,decodeFileName:b=>{const data=Array.isArray(b)?Uint8Array.from(b.map(c=>c.charCodeAt(0))):b;try{return new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{return new TextDecoder('shift_jis').decode(data)}}})}catch{throw invalidZip()}
   const entries=Object.values(zip.files);
   if(entries.length!==info.count)throw invalidZip();
   const before=files.length;
   for(const e of entries){
    if(e.dir)continue;const name=e.unsafeOriginalName??e.name;
    if(name.includes('\\')||name.startsWith('/')||name.split('/').some(n=>n==='..')||/^[a-z]:/i.test(name)){warnings.push('安全でないZIP内パスは対象外にしました');continue}
    if(name.split('/').some(n=>n==='__MACOSX'||n.startsWith('.')))continue;
    if(typeof e.unixPermissions==='number'&&(e.unixPermissions&0xf000)===0xa000){warnings.push('リンク形式のファイルは対象外にしました');continue}
    const type=imageType(name);if(!type){warnings.push(name+'：画像形式以外は対象外');continue;}
    if(files.length>=remaining)throw new Error('最大60枚です。ZIPを分けてください。');
    const available=Math.min(BULK_LIMITS.imageBytes,maxTotal-bytes);
    const data=await boundedInflate(e as unknown as {internalStream(type:'uint8array'):ChunkStream},available);
    // Browsers verify/decode the actual image in the shared receipt preparation and OCR.
    add(new File([data],name.split('/').pop()||'receipt', {type}));
   }
   if(before===files.length)warnings.push(f.name+'：取り込める領収書画像がありません');
  }else if(f.type.startsWith('image/')||imageType(f.name)){
   add(f.type?f:new File([f],f.name,{type:imageType(f.name)}));
  }else warnings.push(f.name+'：画像またはZIPを選んでください');
 }
 return {files,warnings};
}
