import { describe, it, expect } from 'vitest';
import { shiftDragMoved, shiftDragRange } from './shift-drag';
const a=(day:number,staffId=1)=>({staffId,day});
const occupied=(id:number,day:number)=>id===1&&day===3;
const range=(s:ReturnType<typeof a>,e:ReturnType<typeof a>|null)=>shiftDragRange(s,e,31,occupied);
describe('direct drag on shift grid',()=>{
  it('does not convert a small pointer wobble into a bulk selection',()=>expect(shiftDragMoved(10,10,12,12)).toBe(false));
  it('recognizes an intentional pointer movement',()=>expect(shiftDragMoved(10,10,13,14)).toBe(true));
  it('selects a forward inclusive date range',()=>expect(range(a(1),a(2))).toEqual({ok:true,days:[1,2]}));
  it('selects a backward inclusive date range',()=>expect(range(a(8),a(4))).toEqual({ok:true,days:[4,5,6,7,8]}));
  it('does not silently skip an existing shift between endpoints',()=>expect(range(a(1),a(4))).toEqual({ok:false,error:'occupied'}));
  it('rejects occupied starting and ending cells',()=>{
    expect(range(a(3),a(4))).toEqual({ok:false,error:'occupied'});
    expect(range(a(2),a(3))).toEqual({ok:false,error:'occupied'});
  });
  it('does not cross personnel rows',()=>expect(range(a(1),a(2,2))).toEqual({ok:false,error:'row'}));
  it('rejects a release outside the grid',()=>expect(range(a(1),null)).toEqual({ok:false,error:'row'}));
  it('rejects dates outside the viewed month',()=>{
    expect(range(a(1),a(0))).toEqual({ok:false,error:'row'});
    expect(range(a(1),a(32))).toEqual({ok:false,error:'row'});
    expect(range(a(1.5),a(2))).toEqual({ok:false,error:'row'});
  });
  it('keeps a same-cell drag as one date; UI requires two to save',()=>expect(range(a(2),a(2))).toEqual({ok:true,days:[2]}));
});
