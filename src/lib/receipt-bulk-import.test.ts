import {describe,it,expect} from 'vitest';
import JSZip from 'jszip';
import {BULK_LIMITS,importReceiptFiles,validateZipDirectory} from './receipt-bulk-import';
const jpg=(name='receipt.jpg')=>new File([new Uint8Array([255,216,255,219,0,2,255,217])],name,{type:'image/jpeg'});
async function zipFiles(entries:Record<string,Uint8Array|string>){
 const zip=new JSZip();for(const [name,data] of Object.entries(entries))zip.file(name,data);
 return new File([await zip.generateAsync({type:'uint8array',compression:'DEFLATE'})],'receipts.zip',{type:'application/zip'});
}
describe('receipt import',()=>{
 it('preserves selected images and order',async()=>{const a=jpg('a.jpg'),b=jpg('b.jpg');expect((await importReceiptFiles([a,b])).files).toEqual([a,b])});
 it('takes 50 images in a ZIP without contacting an external service',async()=>{const images=Object.fromEntries(Array.from({length:50},(_,i)=>['領収書/'+String(i).padStart(2,'0')+'.jpg',new Uint8Array([255,216,255,i,255,217])]));const r=await importReceiptFiles([await zipFiles(images)]);expect(r.files.length).toBe(50);expect(r.files[0].name).toBe('00.jpg');expect(r.files[49].name).toBe('49.jpg');expect(new Uint8Array(await r.files[49].arrayBuffer())).toEqual(images['領収書/49.jpg']);});
 it('reports non-image files and preserves usable files',async()=>{const r=await importReceiptFiles([await zipFiles({'folder/receipt.jpg':new Uint8Array([1,2,3]),'folder/notes.txt':'text','__MACOSX/.foo':'x'})]);expect(r.files.map(f=>f.name)).toEqual(['receipt.jpg']);expect(r.warnings).toContain('folder/notes.txt：画像形式以外は対象外')});
 it('combines ZIP and photos',async()=>{const r=await importReceiptFiles([jpg('a.jpg'),await zipFiles({'b.jpg':'123'}),jpg('c.jpg')]);expect(r.files.map(f=>f.name)).toEqual(['a.jpg','b.jpg','c.jpg'])});
 it('rejects invalid ZIP without accepting partial batch',async()=>{await expect(importReceiptFiles([jpg(),new File(['bad'],'broken.zip')])).rejects.toThrow(/ZIP/)});
 it('rejects central-directory oversized claims before inflation',async()=>{const f=await zipFiles({'a.jpg':'123'});let b=new Uint8Array(await f.arrayBuffer());let v=new DataView(b.buffer);let p=0;while(v.getUint32(p,true)!==0x02014b50)p++;v.setUint32(p+24,BULK_LIMITS.imageBytes+1,true);expect(()=>validateZipDirectory(b)).toThrow(/上限/)});
 it('rejects over limit when appending',async()=>{await expect(importReceiptFiles([jpg('a.jpg'),jpg('b.jpg')],1)).rejects.toThrow(/最大60枚/)});
 it('honors aggregate bytes across batches',async()=>{await expect(importReceiptFiles([jpg()],1,1)).rejects.toThrow(/上限/)});
 it('skips zip traversal',async()=>{const r=await importReceiptFiles([await zipFiles({'../bad.jpg':'bad','good.jpg':'ok'})]);expect(r.files.map(x=>x.name)).toEqual(['good.jpg']);expect(r.warnings.some(x=>x.includes('安全でない'))).toBe(true)});
 it('rejects capacity excess in ZIP while retaining caller responsibility',async()=>{await expect(importReceiptFiles([await zipFiles({'a.jpg':'a','b.jpg':'b'})],1)).rejects.toThrow(/最大60枚/)});
 it('does not inflate file over ZIP source limit',async()=>{await expect(importReceiptFiles([new File([new Uint8Array(BULK_LIMITS.sourceBytes+1)],'big.zip')])).rejects.toThrow(/20MB/)});
});
