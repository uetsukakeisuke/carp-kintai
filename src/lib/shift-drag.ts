/** UI-only helpers. The server-side bulk insert remains the final authority. */
export type ShiftDragCell = { staffId: number; day: number };
export type ShiftDragRange = { ok: true; days: number[] } | { ok: false; error: 'row' | 'occupied' };
export function shiftDragMoved(x: number, y: number, nowX: number, nowY: number): boolean {
  return Math.hypot(nowX-x, nowY-y) >= 5;
}
/** A drag is valid only for a single staff row, in the current month, with no occupied date in-between. */
export function shiftDragRange(start: ShiftDragCell, end: ShiftDragCell | null, monthLength: number, occupied: (staffId:number,day:number)=>boolean): ShiftDragRange {
  if (!end || !Number.isInteger(start.day) || !Number.isInteger(end.day) ||
      start.staffId !== end.staffId || start.day < 1 || end.day < 1 || start.day > monthLength || end.day > monthLength) return {ok:false,error:'row'};
  const first=Math.min(start.day,end.day), last=Math.max(start.day,end.day);
  const days=Array.from({length:last-first+1},(_,i)=>first+i);
  return days.some(day=>occupied(start.staffId,day)) ? {ok:false,error:'occupied'} : {ok:true,days};
}
