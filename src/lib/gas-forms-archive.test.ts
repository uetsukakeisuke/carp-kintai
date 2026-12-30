import { describe,it,expect } from 'vitest';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { gasFormsScript } from './gas-forms';
import { XLSX_MIME, lastClosedMonth, personFolder, receiptCategory } from './drive-archive-rules';

const ARCHIVE_ROOT_ID='synthetic-root-folder-123',ARCHIVE_OWNER='owner@example.invalid';
const destination={rootId:ARCHIVE_ROOT_ID,owner:ARCHIVE_OWNER};
const dirMime='application/vnd.google-apps.folder';
const digest=(alg:string,b:number[]|Buffer)=>createHash(alg).update(Buffer.from(b)).digest('hex');
const owner={type:'user',role:'owner',emailAddress:ARCHIVE_OWNER};
const link={type:'anyone',role:'reader',allowFileDiscovery:false};
const metadataLink={type:'anyone',role:'reader',view:'metadata',inheritedPermissionsDisabled:true};
const month={ym:'2026-12',folder:'270110支給分',file:'2701給与報告フォーム.xlsx',hash:'reporthash'};
class Node {
 constructor(public id:string, public name:string,public parent:string|null,public mime=dirMime,public perm:any[]=[owner],public limited=false,public bytes:number[]=[]){}
 getId(){return this.id}
 getName(){return this.name}
 isTrashed(){return false}
 getLastUpdated(){return new Date(1000)}
 getUrl(){return 'https://drive.google.com/'+this.id}
 getBlob(){return new BlobMock(this.bytes,this.mime)}
 moveTo(to:Node){this.parent=to.id;return this;}
}
class BlobMock {
 constructor(public bytes:number[],public mime='application/octet-stream'){}
 getBytes(){return this.bytes}
 getContentType(){return this.mime}
 setName(_name:string){return this}
 setContentType(value:string){this.mime=value;return this}
}
function mock(){
 const nodes=new Map<string,Node>();
 let serial=0,creates=0,uploads=0,fetches=0,acks=0,lockCalls=0,locked=false,createAfterFail=false,ackFail=false;
 const permissionWrites:string[]=[];
 const propsMap=new Map<string,string>();
 const props={getProperty:(k:string)=>propsMap.get(k)??null,setProperty:(k:string,v:string)=>propsMap.set(k,v),deleteProperty:(k:string)=>propsMap.delete(k)};
 const iterator=(arr:any[])=>({hasNext:()=>arr.length>0,next:()=>arr.shift()});
 const add=(id:string,name:string,parent:string|null,mime=dirMime,perm:any[]=[owner],limited=false,bytes:number[]=[]):Node=>{
  const n=new Node(id,name,parent,mime,perm,limited,bytes);
  Object.assign(n,{
   getFolders:()=>iterator([...nodes.values()].filter(x=>x.parent===id&&x.mime===dirMime)),
   getFilesByName:(name:string)=>iterator([...nodes.values()].filter(x=>x.parent===id&&x.name===name&&x.mime!==dirMime)),
  });nodes.set(id,n);return n;
 };
 const root=add(ARCHIVE_ROOT_ID,'給与報告',null,dirMime,[owner,link]);
 const fileBytes=[80,75,1,2,3,4,5],receiptBytes=[137,80,78,71,2,3];
 const fetch=(url:string,options:any)=>{
  if(url.includes('/upload/drive/v3/files?uploadType=multipart')){
   uploads++;
   const b=Buffer.from(options.payload);const sep=Buffer.from('\r\n\r\n');
   const first=b.indexOf(sep)+4;
   const metaEnd=b.indexOf(Buffer.from('\r\n--'),first);
   const m=JSON.parse(b.subarray(first,metaEnd).toString());
   if(nodes.has(m.id))return response(409,{});
   const start=b.indexOf(sep,metaEnd)+4;
   const end=b.lastIndexOf(Buffer.from('\r\n--'));
   const bytes=[...b.subarray(start,end)];
   // Drive inherits the existing parent's permission (our code never grants it).
   const inherited=nodes.get(m.parents[0])?.perm??[owner];
   add(m.id,m.name,m.parents[0],m.mimeType,inherited,false,bytes);
   return response(200,{id:m.id,md5Checksum:digest('md5',bytes)});
  }
  throw new Error('Unexpected fetch '+url);
 };
 const response=(status:number,body:any)=>({getResponseCode:()=>status,getContentText:()=>JSON.stringify(body)});
 const context=vm.createContext({
  console:{warn:()=>{}},Date,JSON,encodeURIComponent,DriveApp:{getFolderById:(id:string)=>nodes.get(id),getFileById:(id:string)=>nodes.get(id)},
  PropertiesService:{getScriptProperties:()=>props},LockService:{getScriptLock:()=>({tryLock:()=>{lockCalls++;if(locked)return false;locked=true;return true;},releaseLock:()=>{locked=false;}})},
  ScriptApp:{getOAuthToken:()=> 'fake-oauth'},UrlFetchApp:{fetch},
  Utilities:{DigestAlgorithm:{MD5:'md5',SHA_256:'sha256'},computeDigest:(a:string,b:number[])=>[...createHash(a).update(Buffer.from(b)).digest()],getUuid:()=> 'fake-boundary',newBlob:(v:string)=>new BlobMock([...Buffer.from(v)])},
 });
 vm.runInContext(gasFormsScript('https://example.invalid','fake-payroll','fake-archive',destination),context);
 const c=context as any;
 c.drive=(path:string,method:string,body?:any)=>{
  if(path.startsWith('files/generateIds'))return {ids:['driveid-'+String(++serial).padStart(10,'0')]};
  if(path.includes('/permissions')){
   if(method!=='get'){permissionWrites.push(path);throw new Error('Do not alter ACLs');}
   // Production's Drive API returns 400 on the extra metadata-view request and field.
   if(path.includes('includePermissionsForView')||path.includes('inheritedPermissionsDisabled'))throw new Error('Drive API 400');
   const id=decodeURIComponent(path.split('/')[1]);const n=nodes.get(id);
   if(!n)throw new Error('Drive API 404');
   // Default (content) ACL excludes permissions to additional metadata views.
   return {permissions:n.perm.filter(v=>v.view!=='metadata')};
  }
  if(method==='post'&&path==='files?fields=id'){
   creates++;
   if(nodes.has(body.id))throw new Error('Drive API 409');
   const inherited=body.inheritedPermissionsDisabled===true?[owner]:(nodes.get(body.parents[0])?.perm??[owner]);
   const n=add(body.id,body.name,body.parents[0],dirMime,inherited,body.inheritedPermissionsDisabled===true);
   if(createAfterFail){createAfterFail=false;throw new Error('network lost after create')}
   return {id:n.id};
  }
  if(path.startsWith('files/')){
   const id=decodeURIComponent(path.split('/')[1].split('?')[0]);const n=nodes.get(id);
   if(!n)throw new Error('Drive API 404');
   return {id:n.id,name:n.name,mimeType:n.mime,parents:n.parent?[n.parent]:[],ownedByMe:true,trashed:false,owners:[{emailAddress:ARCHIVE_OWNER}],inheritedPermissionsDisabled:n.limited,md5Checksum:digest('md5',n.bytes)};
  }
  throw new Error('unexpected drive '+path);
 };
 c.fetchFile=()=>{fetches++;return new BlobMock(fileBytes,XLSX_MIME)};
 c.archiveBlob=(kind:string,r:any)=>{fetches++;return new BlobMock(kind==='excel'?fileBytes:receiptBytes,r.mime??XLSX_MIME)};
 c.archiveCall=(_p:string,method:string)=>{if(method==='post'){acks++;if(ackFail)throw new Error('ack failed');return {ok:true};}return {closed:[],receipts:[],exports:[]};};
 c.call=(_p:string,method:string)=>method==='get'?{forms:[]}:{ok:true};
 return {c,nodes,props,root,add,fileBytes,receiptBytes,permissionWrites,failCreate:()=>{createAfterFail=true},failAck:(v:boolean)=>{ackFail=v},counts:()=>({creates,uploads,fetches,acks,lockCalls})};
}
const excel=(bytes:number[])=>({...month,id:8,sha:digest('sha256',bytes),filename:'2701給与報告フォーム-DOT出力-1234.xlsx'});
const receipt=(bytes:number[],category='承認待ち')=>({...month,id:91,staffId:3,person:'架空太郎',category,mime:'image/png',sha:digest('sha256',bytes),filename:'receipt-91-abc.png',fingerprint:'test',previousFileId:null});

describe('monthly Drive archive safeguards (GAS generated script, local services only)',()=>{
 it('generated JavaScript syntax and JST cutoff',()=>{
  expect(()=>new vm.Script(gasFormsScript('https://example.invalid','fake','fake',destination))).not.toThrow();
  expect(lastClosedMonth('2026-12-31')).toBe('2026-11');
  expect(lastClosedMonth('2027-01-01')).toBe('2026-12');
 });
 it('receipt first, Excel later resolve the already-existing payout folder',()=>{
  const m=mock(),old=m.add('legacy','270110支給分',m.root.id);
  const r=m.c.receiptRoot(m.root,m.props,month);
  expect(r.parent).toBe(old.id);
  expect(m.c.monthFolder(m.root,m.props,{...month,folder:'270110dot'}).id).toBe(old.id);
  expect(m.counts().creates).toBe(1);
 });
 it('Excel first, receipt later create one canonical month folder only',()=>{
  const m=mock();const f=m.c.monthFolder(m.root,m.props,month);
  expect(f.name).toBe('270110dot');
  expect(f.limited).toBe(false);expect(f.perm).toEqual([owner,link]);
  const r=m.c.receiptRoot(m.root,m.props,month);
  expect(r.parent).toBe(f.id);
  expect(r.limited).toBe(false);expect(r.perm).toEqual([owner,link]);
  expect(m.permissionWrites).toEqual([]);
  expect(m.counts().creates).toBe(2);
 });
 it('legacy renamed to DOT reuses the same saved ID',()=>{
  const m=mock(); const old=m.add('legacy','270110支給分',m.root.id);
  m.c.monthFolder(m.root,m.props,month);
  old.name='270110dot';
  expect(m.c.monthFolder(m.root,m.props,month).id).toBe(old.id);
 });
 it('two aliases stop, never pick first or create more',()=>{
  const m=mock();m.add('a','270110支給分',m.root.id);m.add('b','270110dot',m.root.id);
  expect(()=>m.c.monthFolder(m.root,m.props,month)).toThrow('重複');
  expect(m.counts().creates).toBe(0);
 });
 it('different payout day in same month stops instead of duplicating',()=>{
  const m=mock();m.add('a','270105支給分',m.root.id);
  expect(()=>m.c.monthFolder(m.root,m.props,month)).toThrow('不一致');
  expect(m.counts().creates).toBe(0);
 });
 it('folder created but response timed out: next run reuses reserved ID',()=>{
  const m=mock();m.failCreate();
  expect(()=>m.c.monthFolder(m.root,m.props,month)).toThrow('network');
  const f=m.c.monthFolder(m.root,m.props,month);
  expect(f.id).toBe('driveid-0000000001');
  expect(m.counts().creates).toBe(1);
 });
 it('existing receipt folder is accepted when default ACL excludes metadata-only inherited link',()=>{
  const m=mock(),old=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const r=m.add('restricted','領収証',old.id,dirMime,[owner,metadataLink],true);
  expect(m.c.receiptRoot(m.root,m.props,month).id).toBe(r.id);
 });
 it('existing linked receipt folder accepts original and reuses its ID, person/payment inherit the read-only link',()=>{
  const m=mock(),old=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const root=m.add('receipts','領収証',old.id,dirMime,[owner,link],false);
  const r=receipt(m.receiptBytes);m.c.saveReceipt(m.root,m.props,r);
  const copy=[...m.nodes.values()].find(x=>x.name===r.filename)!;
  expect(copy.bytes).toEqual(m.receiptBytes);expect(copy.perm).toEqual([owner,link]);
  const category=m.nodes.get(copy.parent!)!,person=m.nodes.get(category.parent!)!;
  expect(person.parent).toBe(root.id);
  expect(m.permissionWrites).toEqual([]);
  expect(m.counts().uploads).toBe(1);
 });
 it('existing restricted folder may remain owner-only; no ACL change is made',()=>{
  const m=mock(),old=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const root=m.add('restricted','領収証',old.id,dirMime,[owner,metadataLink],true);
  const r=receipt(m.receiptBytes);m.c.saveReceipt(m.root,m.props,r);
  const copy=[...m.nodes.values()].find(x=>x.name===r.filename)!;
  expect(copy.perm).toEqual([owner,metadataLink]);expect(root.limited).toBe(true);
  expect(m.permissionWrites).toEqual([]);
 });
 it.each([
  {type:'anyone',role:'reader',allowFileDiscovery:true},
  {type:'anyone',role:'reader'},
  {type:'anyone',role:'writer',allowFileDiscovery:false},
  {type:'anyone',role:'commenter',allowFileDiscovery:false},
  {type:'group',role:'reader',emailAddress:'unapproved@example.invalid'},
  {type:'user',role:'reader',emailAddress:'unapproved@example.invalid'}
 ])('unsafe direct permission on a receipt folder blocks before image fetch: %o',permission=>{
  const m=mock(),old=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  m.add('unsafe','領収証',old.id,dirMime,[owner,permission],true);
  expect(()=>m.c.saveReceipt(m.root,m.props,receipt(m.receiptBytes))).toThrow('アクセス権');
  expect(m.counts().fetches).toBe(0);expect(m.permissionWrites).toEqual([]);
 });
 it('existing non-discoverable reader link permits automatic payroll Excel and exact download in the same folder',()=>{
  const m=mock(),legacy=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  expect(m.c.saveOne(m.root,m.props,month).status).toBe('created');
  m.c.saveDownload(m.root,m.props,excel(m.fileBytes));
  const copies=[...m.nodes.values()].filter(x=>x.parent===legacy.id&&x.mime===XLSX_MIME);
  expect(copies).toHaveLength(2);
  for(const copy of copies){expect(copy.bytes).toEqual(m.fileBytes);expect(copy.perm).toEqual([owner,link]);}
  expect(legacy.perm).toEqual([owner,link]);
  expect(m.counts().creates).toBe(0);
 });
 it.each([
  {type:'anyone',role:'reader',allowFileDiscovery:true},
  {type:'anyone',role:'reader'},
  {type:'anyone',role:'reader',allowFileDiscovery:null},
  {type:'anyone',role:'writer',allowFileDiscovery:false},
  {type:'anyone',role:'commenter',allowFileDiscovery:false},
  {type:'domain',role:'reader',allowFileDiscovery:false},
  {type:'user',role:'reader',emailAddress:'unapproved@example.invalid'}
 ])('unsafe or unverified payroll permission stops before workbook fetch: %o',(permission)=>{
  const m=mock();m.add('legacy','270110支給分',m.root.id,dirMime,[owner,permission]);
  expect(()=>m.c.saveDownload(m.root,m.props,excel(m.fileBytes))).toThrow('アクセス権');
  expect(()=>m.c.saveOne(m.root,m.props,month)).toThrow('アクセス権');
  expect(m.counts().fetches).toBe(0);
  expect(m.counts().uploads).toBe(0);
 });
 it('missing ordinary ACL and unexpected ACL view both stop before fetching a workbook',()=>{
  const m=mock(),legacy=m.add('legacy','270110支給分',m.root.id,dirMime,[]);
  expect(()=>m.c.saveDownload(m.root,m.props,excel(m.fileBytes))).toThrow('権限を確認');
  legacy.perm=[owner,{type:'anyone',role:'reader',allowFileDiscovery:false,view:'unexpected'}];
  expect(()=>m.c.saveDownload(m.root,m.props,excel(m.fileBytes))).toThrow('権限ビュー');
  expect(m.counts().fetches).toBe(0);
 });
 it('existing directly shared Excel with unsafe public write is never reused',()=>{
  const m=mock(),legacy=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const e=excel(m.fileBytes);
  m.add('badexcel',e.filename,legacy.id,XLSX_MIME,[owner,{type:'anyone',role:'writer',allowFileDiscovery:false}],false,m.fileBytes);
  expect(()=>m.c.saveDownload(m.root,m.props,e)).toThrow('アクセス権');
  expect(m.counts().uploads).toBe(0);
  expect(m.counts().acks).toBe(0);
 });
 it('new month inherits approved parent link, including receipt originals, without writing permissions',()=>{
  const m=mock();const r=receipt(m.receiptBytes);
  m.c.saveReceipt(m.root,m.props,r);
  const monthNode=[...m.nodes.values()].find(x=>x.name==='270110dot')!;
  expect(monthNode.parent).toBe(m.root.id);
  const copy=[...m.nodes.values()].find(x=>x.name===r.filename)!;
  expect(copy.perm).toEqual([owner,link]);
  expect(m.permissionWrites).toEqual([]);
 });
 it('unsafe receipt category blocks before image fetch even when parent link is fine',()=>{
  const m=mock(),legacy=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const root=m.add('receipts','領収証',legacy.id,dirMime,[owner,link],false);
  const person=m.add('person','架空太郎',root.id,dirMime,[owner,link]);
  m.add('category','承認待ち',person.id,dirMime,[owner,{type:'anyone',role:'reader',allowFileDiscovery:true}]);
  expect(()=>m.c.saveReceipt(m.root,m.props,receipt(m.receiptBytes))).toThrow('アクセス権');
  expect(m.counts().fetches).toBe(0);
 });
 it('existing unsafe directly shared original never ACKs or moves',()=>{
  const m=mock(),legacy=m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const root=m.add('receipts','領収証',legacy.id,dirMime,[owner,link],false);
  const person=m.add('person','架空太郎',root.id,dirMime,[owner,link]);
  const category=m.add('category','承認待ち',person.id,dirMime,[owner,link]);
  const r=receipt(m.receiptBytes);
  const orig=m.add('receipt',''+r.filename,category.id,r.mime,[owner,{type:'anyone',role:'writer',allowFileDiscovery:false}],false,m.receiptBytes);
  expect(()=>m.c.saveReceipt(m.root,m.props,{...r,category:'法人カード',previousFileId:orig.id})).toThrow('アクセス権');
  expect(orig.parent).toBe(category.id);expect(m.counts().acks).toBe(0);expect(m.counts().uploads).toBe(0);
 });
 it('unsafe root prevents creating a new month and never fetches original',()=>{
  const m=mock();m.root.perm=[owner,{type:'anyone',role:'reader',allowFileDiscovery:true}];
  expect(()=>m.c.saveReceipt(m.root,m.props,receipt(m.receiptBytes))).toThrow('アクセス権');
  expect(m.counts().creates).toBe(0);expect(m.counts().fetches).toBe(0);
 });
 it('exact Excel copy, manually edited original unchanged, same download retry is not duplicated',()=>{
  const m=mock(),f=m.add('legacy','270110支給分',m.root.id);
  const manual=m.add('original',month.file,f.id,XLSX_MIME,[owner],false,[9,9]);
  m.failAck(true);
  expect(()=>m.c.saveDownload(m.root,m.props,excel(m.fileBytes))).toThrow('ack failed');
  m.failAck(false);
  m.c.saveDownload(m.root,m.props,excel(m.fileBytes));
  expect(m.counts().uploads).toBe(1);
  expect(manual.bytes).toEqual([9,9]);
  const copies=[...m.nodes.values()].filter(x=>x.name===excel(m.fileBytes).filename);
  expect(copies).toHaveLength(1);
  expect(copies[0].bytes).toEqual(m.fileBytes);
 });
 it('wrong Excel bytes never upload',()=>{
  const m=mock();m.add('legacy','270110支給分',m.root.id);
  expect(()=>m.c.saveDownload(m.root,m.props,excel([1,2,3]))).toThrow('取得内容');
  expect(m.counts().uploads).toBe(0);
 });
 it('approval moves one checked receipt, preserving identical bytes and ID',()=>{
  const m=mock();m.add('legacy','270110支給分',m.root.id,dirMime,[owner,link]);
  const r=receipt(m.receiptBytes);
  m.c.saveReceipt(m.root,m.props,r);
  const old=[...m.nodes.values()].find(x=>x.name===r.filename)!;
  expect(m.nodes.get(old.parent!)!.name).toBe('承認待ち');
  m.c.saveReceipt(m.root,m.props,{...r,category:'法人カード',previousFileId:old.id});
  expect(m.nodes.get(old.parent!)!.name).toBe('法人カード');
  expect(old.bytes).toEqual(m.receiptBytes);
  expect(m.counts().uploads).toBe(1);
 });
 it('receipt classification does not turn card hints into company payment',()=>{
  expect(receiptCategory('pending','company','company_card')).toBe('承認待ち');
  expect(receiptCategory('approved','personal','cash')).toBe('個人立替・現金');
  expect(receiptCategory('approved','personal','personal_card')).toBe('個人立替・カード');
  expect(receiptCategory('approved','company','company_card')).toBe('法人カード');
  expect(receiptCategory('approved','company',null)).toBe('法人決済・方法確認');
  expect(receiptCategory('rejected','personal','cash')).toBe('差戻し');
  expect(personFolder('架空太郎',3,false)).toBe('架空太郎');
  expect(personFolder('架空太郎',3,true)).toBe('架空太郎（3）');
 });
 it('single script lock surrounds normal and archive jobs',()=>{
  const m=mock();m.c.saveForms();
  expect(m.counts().lockCalls).toBe(1);
 });
});
