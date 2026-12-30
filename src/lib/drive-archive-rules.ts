export const ARCHIVE_START = '2026-12';
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const validYm=(value:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const validHash=(value:string)=>/^[a-f0-9]{64}$/.test(value);
export function receiptCategory(status:string,kind:string,method:string|null){
 if(status==='rejected')return '差戻し';
 if(status!=='approved')return '承認待ち';
 if(kind==='personal'){
  if(method==='cash')return '個人立替・現金';
  if(method==='personal_card')return '個人立替・カード';
  if(method==='personal_other')return '個人立替・その他';
  return '個人立替・方法確認';
 }
 if(kind==='company'){
  if(method==='company_card')return '法人カード';
  if(method==='company_other')return '法人その他';
  return '法人決済・方法確認';
 }
 return '要確認';
}
export function lastClosedMonth(today:string){
 const [y,m]=today.slice(0,7).split('-').map(Number);
 return m===1?`${y-1}-12`:`${y}-${String(m-1).padStart(2,'0')}`;
}
export function receiptExt(mime:string){
 return {'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[mime]??null;
}
export function personFolder(name:string,staffId:number,duplicate:boolean){
 const normalized=name.normalize('NFC').replace(/[\\/\u0000-\u001f\u007f]/g,' ').trim().slice(0,80);
 if(!normalized) return `スタッフ-${staffId}`;
 return duplicate||normalized!==name? `${normalized}（${staffId}）`:normalized;
}
