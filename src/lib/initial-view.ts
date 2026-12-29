// 初期表示は必要な期間だけ。明示した詳細表示だけ統計用60日履歴を追加する。
import {addDays} from './time';
export function attendanceHistoryStart(from:string,review?:string){return review==='1'?addDays(from,-60):from;}
export function showingDetails(value?:string){return value==='1';}
