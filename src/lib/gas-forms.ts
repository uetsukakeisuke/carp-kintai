import { XLSX_MIME } from './drive-archive-rules';

// Replace the existing company GAS project, never install a second project.
// All folder creation, normal payroll sync, receipt archiving, and exact download copies
// run under the same ScriptLock and resolver.
export function gasFormsScript(appUrl:string,secret:string,archiveKey:string|null=null, destination:{rootId:string;owner:string}={rootId:"",owner:""}){
 return `// カープ勤怠：給与報告・領収証を同一支給月フォルダへ
// 既存の給与報告GASプロジェクトへ上書き貼付。一つだけのプロジェクト・トリガーで運用。
// 既存支給分フォルダを再利用、新規のみYYMMDDdot。二重・共有範囲不明時は保存停止。
// 給与Excel・領収証とも、既存の検索不可・閲覧専用リンクを尊重。公開権限は新規付与しない。
// 管理者Excel出力のコピーは原本を上書きせず、実際に出力したバイトをそのまま保管。
const APP_URL = ${JSON.stringify(appUrl)};
const SECRET = ${JSON.stringify(secret)};
const ARCHIVE_SECRET = ${JSON.stringify(archiveKey??'')};
const ROOT_ID = ${JSON.stringify(destination.rootId)};
const OWNER = ${JSON.stringify(destination.owner)};
const XLSX = ${JSON.stringify(XLSX_MIME)};
const FOLDER = 'application/vnd.google-apps.folder';

function saveForms() {
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(1000))return; // receipt and Excel share the same writer
 const started=Date.now();
 try {
  const root=rootFolder();
  const props=PropertiesService.getScriptProperties();
  try {
  const list=call('/api/forms','get');
  const results=list.forms.map(function(f){
   try{return saveOne(root,props,f);}
   catch(e){return {ym:f.ym,file:f.file,folder:f.folder,status:'error',error:'保存を停止しました。フォルダ・アクセス権・接続を確認してください'};}
  });
  call('/api/forms','post',{results:results});
  } catch(e) {console.warn('給与報告の自動保存停止');}
  if(ARCHIVE_SECRET)archiveAll(root,props,started);
 } finally {lock.releaseLock();}
}

function drive(path,method,body){
 const r=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/'+path,{
  method:method||'get',contentType:'application/json',muteHttpExceptions:true,
  headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},
  payload:body===undefined?undefined:JSON.stringify(body)
 });
 const code=r.getResponseCode();
 if(code<200||code>=300)throw new Error('Drive API '+code);
 return JSON.parse(r.getContentText()||'{}');
}
function meta(id,optional){
 try{return drive('files/'+encodeURIComponent(id)+'?fields=id,name,mimeType,parents,trashed,ownedByMe,owners(emailAddress),inheritedPermissionsDisabled,md5Checksum,modifiedTime','get');}
 catch(e){if(optional&&String(e).indexOf('Drive API 404')>=0)return null;throw e;}
}
function verifyAccess(id,allowExistingLinkReader){
 let next='',owner=false;
 do{
  const p=drive('files/'+encodeURIComponent(id)+'/permissions?fields=nextPageToken,permissions(type,role,emailAddress,view,allowFileDiscovery)&pageSize=100'+(next?'&pageToken='+encodeURIComponent(next):''),'get');
  if(!Array.isArray(p.permissions)||!p.permissions.length)throw new Error('権限を確認できません');
  p.permissions.forEach(function(v){
   // Request only ordinary content permissions. The extra metadata view is not
   // supported by this Drive API deployment. Unexpected non-default views fail closed.
   if(v.view!==undefined&&v.view!==null&&v.view!=='')throw new Error('権限ビューを確認できません');
   if(v.type==='user'&&v.role==='owner'&&String(v.emailAddress||'').toLowerCase()===OWNER.toLowerCase()){owner=true;return;}
   // Owner explicitly allows existing non-discoverable read-only links for payroll Excel and receipt originals.
   // No permission grant or modification is made.
   if(allowExistingLinkReader===true&&v.type==='anyone'&&v.role==='reader'&&v.allowFileDiscovery===false)return;
   throw new Error('許可されていないアクセス権があります');
  });
  next=p.nextPageToken||'';
 }while(next);
 if(!owner)throw new Error('所有者を確認できません');
}
function verifyMeta(m,parent,mime){
 if(!m||m.trashed!==false||m.ownedByMe!==true||m.mimeType!==mime||
    !Array.isArray(m.owners)||m.owners.length!==1||
    String(m.owners[0].emailAddress||'').toLowerCase()!==OWNER.toLowerCase())throw new Error('所有者・種類が不一致です');
 if(parent&&(!Array.isArray(m.parents)||m.parents.length!==1||m.parents[0]!==parent))throw new Error('親フォルダ不一致です');
}
function privateFolder(id,parent,limited,allowExistingLinkReader){
 const m=meta(id);
 verifyMeta(m,parent,FOLDER);
 if(limited&&m.inheritedPermissionsDisabled!==true)throw new Error('アクセス制限付きの領収証フォルダではありません');
 verifyAccess(id,allowExistingLinkReader===true&&!limited);
 return m;
}
function rootFolder(){
 const m=meta(ROOT_ID);
 verifyMeta(m,null,FOLDER);
 if(m.name!=='給与報告')throw new Error('給与報告フォルダを確認してください');
 return DriveApp.getFolderById(ROOT_ID);
}
function allFolders(parent,predicate){
 const it=parent.getFolders(), found=[];
 while(it.hasNext()){const x=it.next();if(!x.isTrashed()&&predicate(x.getName()))found.push(x);}
 return found;
}
function allFiles(parent,name){
 const it=parent.getFilesByName(name),found=[];
 while(it.hasNext()){const x=it.next();if(!x.isTrashed())found.push(x);}
 return found;
}
function allocateId(){
 const r=drive('files/generateIds?count=1&space=drive&type=files','get');
 if(!r.ids||r.ids.length!==1)throw new Error('DriveのIDを確保できません');
 return r.ids[0];
}

// Keep the reserved Drive ID before creating a folder. A network timeout cannot
// cause another folder to be created under a different ID on the next run.
function folderOnce(parent,props,key,name,predicate,restrict,allowExistingLinkReader){
 const prop='arc:folder:'+key;
 const saved=JSON.parse(props.getProperty(prop)||'null');
 let matches=allFolders(parent,predicate);
 if(matches.length>1)throw new Error('月または個人のフォルダが重複しています');
 if(matches.length===1){
  const f=matches[0],m=meta(f.getId());
  verifyMeta(m,parent.getId(),FOLDER);
  verifyAccess(f.getId(),allowExistingLinkReader===true&&!restrict);
  if(saved&&saved.id!==f.getId())throw new Error('保存先IDが変わっています');
  props.setProperty(prop,JSON.stringify({id:f.getId(),created:true}));
  return f;
 }
 if(allFiles(parent,name).length)throw new Error('同じ名前のファイルがあります');
 if(saved&&saved.created)throw new Error('以前の保存先が見つかりません');
 const id=saved?saved.id:allocateId();
 if(!saved)props.setProperty(prop,JSON.stringify({id:id,created:false}));
 let m=meta(id,true);
 if(!m){
  // A new folder inherits existing permissions only; do not create it under an unsafe parent.
  verifyAccess(parent.getId(),allowExistingLinkReader===true);
  const body={id:id,name:name,mimeType:FOLDER,parents:[parent.getId()]};
  if(restrict)body.inheritedPermissionsDisabled=true;
  drive('files?fields=id','post',body);
  m=meta(id);
 }
 verifyMeta(m,parent.getId(),FOLDER);
 if(m.name!==name)throw new Error('フォルダ名が不一致です');
 matches=allFolders(parent,predicate);
 if(matches.length!==1||matches[0].getId()!==id)throw new Error('作成結果を確認できません。再作成しません');
 privateFolder(id,parent.getId(),restrict===true,allowExistingLinkReader);
 props.setProperty(prop,JSON.stringify({id:id,created:true}));
 return matches[0];
}
function monthFolder(root,props,f){
 if(!/^\\d{4}-(0[1-9]|1[0-2])$/.test(f.ym)||!/^\\d{6}(支給分|dot)$/i.test(f.folder))throw new Error('支給月を確認してください');
 const pay=f.folder.slice(0,6),prefix=pay.slice(0,4),name=pay+'dot';
 // Include all actual payout dates for this month: a changed payday must not
 // accidentally create a second folder. Support old suffix and DOT case.
 const pattern=new RegExp('^'+prefix+'[0-9]{2}(支給分|dot)$','i');
 const matches=allFolders(root,function(n){return pattern.test(n);});
 if(matches.length>1)throw new Error('支給月フォルダが重複しています');
 if(matches.length===1&&matches[0].getName().slice(0,6)!==pay)throw new Error('支給日と既存フォルダが不一致です');
 return folderOnce(root,props,'month:'+f.ym,name,function(n){return pattern.test(n);},false,true);
}
function childFolder(parent,props,key,name,restrict,allowExistingLinkReader){
 return folderOnce(parent,props,key,name,function(n){return n===name;},restrict,allowExistingLinkReader);
}

function saveOne(root,props,f){
 const folder=monthFolder(root,props,f);
 const key='form:'+f.ym;
 const saved=JSON.parse(props.getProperty(key)||'null');
 let file=null;
 if(saved){const m=meta(saved.id,true);if(m&&!m.trashed){verifyMeta(m,folder.getId(),XLSX);file=DriveApp.getFileById(saved.id);}}
 const out=function(status,fl){return {ym:f.ym,file:f.file,folder:folder.getName(),status:status,url:fl?fl.getUrl():undefined};};
 const duplicates=allFiles(folder,f.file);
 if(duplicates.length>1)throw new Error('給与報告フォームが重複しています');
 if(!file){
  if(duplicates.length===1)return out('exists',duplicates[0]);
  privateFolder(folder.getId(),root.getId(),false,true); // existing non-discoverable reader link allowed
  const blob=fetchFile(f).setName(f.file);
  privateFolder(folder.getId(),root.getId(),false,true);
  file=uploadExact(folder,props,'normal:'+f.ym+':'+f.hash,f.file,blob,null,true);
  remember(props,key,file,f.hash);
  props.deleteProperty('arc:upload:normal:'+f.ym+':'+f.hash);
  return out('created',file);
 }
 if(duplicates.length!==1||duplicates[0].getId()!==file.getId())throw new Error('給与報告ファイルの移動・改名を確認してください');
 if(file.getLastUpdated().getTime()!==saved.updated)return out('edited',file);
 if(saved.hash===f.hash)return out('unchanged',file);
 privateFolder(folder.getId(),root.getId(),false,true);
 verifyAccess(file.getId(),true);
 const blob=fetchFile(f);
 // Re-check manual edit immediately before overwrite.
 if(file.getLastUpdated().getTime()!==saved.updated)return out('edited',file);
 privateFolder(folder.getId(),root.getId(),false,true);
 verifyAccess(file.getId(),true);
 const res=UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/'+file.getId()+'?uploadType=media&fields=id,modifiedTime,md5Checksum',{
  method:'patch',contentType:XLSX,payload:blob.getBytes(),muteHttpExceptions:true,
  headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}
 });
 if(res.getResponseCode()!==200)throw new Error('給与報告の保存失敗');
 const updated=JSON.parse(res.getContentText());
 if(updated.md5Checksum!==digest(Utilities.DigestAlgorithm.MD5,blob.getBytes()))throw new Error('給与報告の照合失敗');
 verifyAccess(file.getId(),true);
 props.setProperty(key,JSON.stringify({id:file.getId(),hash:f.hash,updated:Date.parse(updated.modifiedTime)}));
 return out('saved',file);
}
function remember(props,key,file,hash){
 props.setProperty(key,JSON.stringify({id:file.getId(),hash:hash,updated:DriveApp.getFileById(file.getId()).getLastUpdated().getTime()}));
}

function digest(alg,bytes){
 return Utilities.computeDigest(alg,bytes).map(function(b){return ((b+256)%256).toString(16).padStart(2,'0');}).join('');
}
function approvedArchiveMime(mime){return [XLSX,'image/jpeg','image/png','image/webp'].indexOf(mime)>=0;}
function verifyBlob(file,parent,mime,sha,md5,allowExistingLinkReader){
 const m=meta(file.getId());
 verifyMeta(m,parent,mime);
 verifyAccess(file.getId(),allowExistingLinkReader===true&&approvedArchiveMime(mime));
 if(md5&&m.md5Checksum!==md5)throw new Error('保存内容が異なります');
 if(sha&&digest(Utilities.DigestAlgorithm.SHA_256,file.getBlob().getBytes())!==sha)throw new Error('保存内容が異なります');
}
function uploadExact(folder,props,key,name,blob,sha,allowExistingLinkReader){
 const parent=folder.getId();
 const bytes=blob.getBytes(),mime=blob.getContentType();
 if(allowExistingLinkReader===true&&!approvedArchiveMime(mime))throw new Error('許可された保管形式以外は公開リンクを許可しません');
 const actual=digest(Utilities.DigestAlgorithm.SHA_256,bytes);
 if(sha&&actual!==sha)throw new Error('取得内容が異なります');
 const md5=digest(Utilities.DigestAlgorithm.MD5,bytes);
 const prop='arc:upload:'+key;
 const saved=props.getProperty(prop);
 const same=allFiles(folder,name);
 if(same.length>1)throw new Error('保管ファイルが重複しています');
 if(same.length===1){
  if(saved&&saved!==same[0].getId())throw new Error('保管ファイルIDが異なります');
  verifyBlob(same[0],parent,mime,actual,md5,allowExistingLinkReader);
  return same[0];
 }
 const id=saved||allocateId();
 if(!saved)props.setProperty(prop,id);
 const m=meta(id,true);
 if(!m){
  // Preallocated ID is reused on timeout; no alternate ID is ever allocated.
  const boundary='carp_'+Utilities.getUuid().replace(/-/g,'');
  const header='--'+boundary+'\\r\\nContent-Type: application/json; charset=UTF-8\\r\\n\\r\\n'+
    JSON.stringify({id:id,name:name,mimeType:mime,parents:[parent]})+
    '\\r\\n--'+boundary+'\\r\\nContent-Type: '+mime+'\\r\\n\\r\\n';
  const footer='\\r\\n--'+boundary+'--\\r\\n';
  const payload=Utilities.newBlob(header).getBytes().concat(bytes,Utilities.newBlob(footer).getBytes());
  verifyAccess(parent,allowExistingLinkReader===true);
  const r=UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,md5Checksum',{
   method:'post',contentType:'multipart/related; boundary='+boundary,payload:payload,muteHttpExceptions:true,
   headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}
  });
  if(r.getResponseCode()!==200&&r.getResponseCode()!==201)throw new Error('Driveに写せません');
 }
 const file=DriveApp.getFileById(id);
 if(file.getName()!==name)throw new Error('保管名が異なります');
 verifyBlob(file,parent,mime,actual,md5,allowExistingLinkReader);
 const after=allFiles(folder,name);
 if(after.length!==1||after[0].getId()!==id)throw new Error('重複確認が必要です');
 return file;
}
function receiptRoot(root,props,r){
 const month=monthFolder(root,props,r);
 privateFolder(month.getId(),root.getId(),false,true);
 const folder=childFolder(month,props,'receipts:'+r.ym,'領収証',false,true);
 privateFolder(folder.getId(),month.getId(),false,true);
 return folder;
}
function archiveAll(root,props,started){
 const data=archiveCall('/api/forms/archive','get');
 // Closing an empty month still creates the same monthly receipt folder.
 data.closed.forEach(function(r){try{receiptRoot(root,props,r);}catch(e){console.warn('領収証フォルダ作成停止');}});
 data.receipts.forEach(function(r){
  if(Date.now()-started>240000)return;
  try{saveReceipt(root,props,r);}catch(e){console.warn('領収証保管停止：申請ID '+r.id);}
 });
 data.exports.forEach(function(r){
  if(Date.now()-started>240000)return;
  try{saveDownload(root,props,r);}catch(e){console.warn('Excel保管停止：出力ID '+r.id);}
 });
}
function saveReceipt(root,props,r){
 const receipts=receiptRoot(root,props,r);
 const person=childFolder(receipts,props,'person:'+r.ym+':'+r.staffId,r.person,false,true);
 privateFolder(person.getId(),receipts.getId(),false,true);
 const category=childFolder(person,props,'category:'+r.ym+':'+r.staffId+':'+r.category,r.category,false,true);
 privateFolder(category.getId(),person.getId(),false,true);
 // Search all categories, not just the new category, to survive reclassification
 // or a timeout after a file was created but before the app received the result.
 const candidates=[];
 const children=allFolders(person,function(){return true;});
 children.forEach(function(c){
  allFiles(c,r.filename).forEach(function(f){candidates.push({folder:c,file:f});});
 });
 if(candidates.length>1)throw new Error('同じ領収証が複数あります');
 let file;
 if(candidates.length===1){
  const x=candidates[0];file=x.file;
  if(r.previousFileId&&r.previousFileId!==file.getId())throw new Error('領収証のID不一致');
  const reserved=props.getProperty('arc:upload:receipt:'+r.id);
  if(reserved&&reserved!==file.getId())throw new Error('領収証の予約ID不一致');
  privateFolder(x.folder.getId(),person.getId(),false,true);
  verifyBlob(file,x.folder.getId(),r.mime,r.sha,null,true);
  if(x.folder.getId()!==category.getId()){
   privateFolder(JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,root.getId(),false,true);
  privateFolder(receipts.getId(),JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,false,true);
   privateFolder(category.getId(),person.getId(),false,true);
   file.moveTo(category); // only the app-generated, checksum-matching file
  }
 }else{
  if(r.previousFileId)throw new Error('以前に保管した領収証が見つかりません');
  const blob=archiveBlob('receipt',r).setName(r.filename);
  privateFolder(JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,root.getId(),false,true);
  privateFolder(receipts.getId(),JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,false,true);
  privateFolder(person.getId(),receipts.getId(),false,true);
  privateFolder(category.getId(),person.getId(),false,true);
  file=uploadExact(category,props,'receipt:'+r.id,r.filename,blob,r.sha,true);
 }
 privateFolder(JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,root.getId(),false,true);
 privateFolder(receipts.getId(),JSON.parse(props.getProperty('arc:folder:month:'+r.ym)).id,false,true);
 privateFolder(person.getId(),receipts.getId(),false,true);
 privateFolder(category.getId(),person.getId(),false,true);
 verifyBlob(file,category.getId(),r.mime,r.sha,null,true);
 archiveCall('/api/forms/archive','post',{kind:'receipt',id:r.id,sha:r.sha,fileId:file.getId(),fingerprint:r.fingerprint});
 props.deleteProperty('arc:upload:receipt:'+r.id);
}
function saveDownload(root,props,r){
 const folder=monthFolder(root,props,r);
 // An existing non-discoverable viewer link is authorized for Excel. No broad ACL is added.
 privateFolder(folder.getId(),root.getId(),false,true);
 const blob=archiveBlob('excel',r).setName(r.filename);
 privateFolder(folder.getId(),root.getId(),false,true);
 const file=uploadExact(folder,props,'excel:'+r.id,r.filename,blob,r.sha,true);
 archiveCall('/api/forms/archive','post',{kind:'excel',id:r.id,sha:r.sha,fileId:file.getId()});
 props.deleteProperty('arc:upload:excel:'+r.id);
}
function appFetch(path,method,body,key,header){
 const headers={};headers[header]=key;
 const r=UrlFetchApp.fetch(APP_URL+path,{
  method:method,contentType:'application/json',muteHttpExceptions:true,
  headers:headers,payload:body?JSON.stringify(body):undefined
 });
 if(r.getResponseCode()!==200)throw new Error('アプリとの連携に失敗しました');
 return r;
}
function call(path,method,body){
 return JSON.parse(appFetch(path,method,body,SECRET,'x-import-secret').getContentText());
}
function archiveCall(path,method,body){
 return JSON.parse(appFetch(path,method,body,ARCHIVE_SECRET,'x-archive-secret').getContentText());
}
function archiveBlob(kind,r){
 const response=appFetch('/api/forms/archive/file?kind='+kind+'&id='+r.id+'&sha='+r.sha,'get',null,ARCHIVE_SECRET,'x-archive-secret');
 return response.getBlob().setContentType(kind==='excel'?XLSX:r.mime);
}
function fetchFile(f){
 const r=appFetch('/api/forms/file?ym='+encodeURIComponent(f.ym),'get',null,SECRET,'x-import-secret');
 const headers=r.getAllHeaders();
 const name=Object.keys(headers).find(function(k){return k.toLowerCase()==='x-form-hash';});
 if(!name||String(headers[name])!==f.hash)throw new Error('給与報告の内容が更新されたため再試行');
 return r.getBlob().setContentType(XLSX);
}
function setup(){
 ScriptApp.getProjectTriggers().forEach(function(t){if(t.getHandlerFunction()==='saveForms')ScriptApp.deleteTrigger(t);});
 ScriptApp.newTrigger('saveForms').timeBased().everyHours(1).create();
 saveForms();
}
`;
}
