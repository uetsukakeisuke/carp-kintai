import type { PunchKind } from './calc';
import { hm } from './time';

export type PunchFaceInput = {
  kind: PunchKind;
  minute: number;
  face?: string | null;
  via?: string | null;
  original_minute?: number | null;
  correction_reason?: string | null;
};
export const PUNCH_EVENT_LABEL: Record<PunchKind, string> = {
  in:'出勤', out:'退勤', break_start:'休憩開始', break_end:'休憩終了',
};
const routes: Record<string,string> = {
  mobile:'個人画面', terminal:'店舗端末', admin:'管理者の入力・修正', correction:'修正申請の承認', auto:'自動退勤',
};
export function needsFaceReview(face?:string|null) {
  return face==='mismatch'||face==='skipped'||face==='reregistered'||face==='file';
}
/** サーバーに記録された結果だけを表示。写真・照合失敗の個別理由を推測しない。 */
export function describePunchFace(p:PunchFaceInput) {
  const route=routes[p.via??'']??'打刻経路の記録なし';
  const common={event:PUNCH_EVENT_LABEL[p.kind], time:hm(p.minute),route, photo:'顔写真は保存していません（閲覧できる写真なし）', needsReview:needsFaceReview(p.face)};
  switch(p.face){
    case 'ok':return {...common,label:'照合一致',reason:'端末から登録された顔と一致したという照合結果が届いています。'};
    case 'mismatch':return {...common,label:'照合不一致',reason:'端末から登録された顔と一致しなかったという結果が届いています。不一致の個別原因は記録されていません。'};
    case 'skipped':return {...common,label:'照合未実施',reason:'顔の照合をせずに打刻したという記録です。撮影を試したか、照合を省略した理由は記録されていません。'};
    case 'file':return {...common,label:'画像ファイルで確認',reason:'カメラの映像ではなく、選んだ画像ファイルで顔を確認・登録したという結果が届いています。その場で本人が写ったものかはわかりません。'};
    case 'registered':return {...common,label:'端末で初回登録',reason:'端末から初回の顔登録という結果が届いています。既存の顔と照合した記録ではありません。'};
    case 'reregistered':return {...common,label:'端末で再登録',reason:'端末から顔の再登録という結果が届いています。再登録前の顔と一致を確認した記録ではありません。'};
    default:{
      if(p.via==='admin'||p.via==='correction'||p.via==='auto')return {...common,label:'顔照合対象外',reason:'管理者入力・修正申請の承認・自動処理による打刻のため、端末での顔照合結果はありません。'};
      return {...common,label:'照合結果の記録なし',reason:'顔照合の結果が保存されていません。照合の実施・撮影の有無はこの記録から確認できません。'};
    }
  }
}
export function faceEventText(p:PunchFaceInput){
  const d=describePunchFace(p);
  return `${d.event} ${d.time}（${d.label}）`;
}
export function faceReviewEntries<T extends PunchFaceInput & {staff_id:number;work_date:string;id:number|string}>(punches:T[], staff:{id:number;name:string}[]){
  const names=new Map(staff.map(s=>[s.id,s.name]));
  // 同姓同名や同一日の別打刻をまとめない。IDでイベントを追う。
  return punches.filter(p=>needsFaceReview(p.face)&&names.has(p.staff_id)).map(p=>({...p,name:names.get(p.staff_id)!})).sort((a,b)=>b.work_date.localeCompare(a.work_date)||a.minute-b.minute||Number(a.id)-Number(b.id));
}
