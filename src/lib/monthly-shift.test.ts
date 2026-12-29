import {describe,it,expect} from 'vitest';
import {monthlyPeriod,nextMonth,monthlyLoads,planMonthly} from './monthly-shift';
const row={line:1,qtyN:2,supDue:'2027-02-02',custDue:'2027-02-05',fromStock:false,toStock:false,received:false,delivered:false};
const rates=new Map([[1,[{effective_from:'2026-01-01',hourly:1200}]],[2,[{effective_from:'2026-01-01',hourly:1500}]]]);
const input={year:2027,month:2,workdays:[1,2,3,4,5],minPeople:0,loads:{'2027-02-02':60},hopes:[{staffId:1,date:'2027-02-02',s:480,e:1140}],existing:[],rates,budget:{'2027-02-02':1200}};
describe('monthly automated draft',()=>{
 it('handles December to January and 1-10 then 11',()=>{expect(nextMonth('2026-12-11')).toEqual({year:2027,month:1});expect(monthlyPeriod(2027,1)).toEqual({open:'2026-12-01',deadline:'2026-12-10',draftDate:'2026-12-11'});});
 it('counts inspection and shipping once per piece on inbound date',()=>{expect(monthlyLoads([row],'2027-02-01','2027-02-28',1,[1,2,3,4,5]).loads).toEqual({'2027-02-02':60})});
 it('uses shipping if receipt done; no work when delivered',()=>{expect(monthlyLoads([{...row,received:true}], '2027-02-01','2027-02-28',1,[1,2,3,4,5]).loads).toEqual({'2027-02-04':60});expect(monthlyLoads([{...row,delivered:true}],'2027-02-01','2027-02-28',1,[1,2,3,4,5]).loads).toEqual({})});
 it('flags missing date, invalid quantity and holidays',()=>{const r=monthlyLoads([{...row,supDue:null},{...row,line:2,qtyN:0},{...row,line:3,supDue:'2027-02-11'}],'2027-02-01','2027-02-28',1,[1,2,3,4,5]);expect(r.issues).toHaveLength(3);expect(r.loads).toEqual({})});
 it('fits 9-18 and actual budget, only necessary minutes',()=>{const r=planMonthly(input);expect(r.add).toEqual([{staffId:1,date:'2027-02-02',s:540,e:600,parts:null}]);expect(r.days[1]).toMatchObject({work:60,cost:1200,short:false})});
 it('no budget overflow even if minPeople required',()=>{const r=planMonthly({...input,minPeople:1,budget:{'2027-02-02':100}});expect(r.add).toEqual([]);expect(r.days[1].short).toBe(true)});
 it('does not add when no valid pay rate',()=>{expect(planMonthly({...input,rates:new Map()}).add).toEqual([])});
 it('does not touch holiday or absent hope',()=>{expect(planMonthly({...input,loads:{'2027-02-11':60},hopes:[{staffId:1,date:'2027-02-11',s:540,e:720}],budget:{'2027-02-11':2000}}).add).toEqual([])});
 it('existing shifts kept; no duplicate staff/day',()=>{expect(planMonthly({...input,existing:[{staffId:1,date:'2027-02-02',s:540,e:570}]}).add).toEqual([])});
 it('split hours remain inside explicit hope range',()=>{const r=planMonthly({...input,hopes:[{staffId:1,date:'2027-02-02',s:480,e:1140,parts:[[480,600],[900,1140]]}]});expect(r.add[0]).toMatchObject({s:540,e:600,parts:[[540,600]]})});
 it('a previously allocated receipt is not counted again when shipping in a later month',()=>{
 const r=monthlyLoads([{...row,identity:'same',received:true,custDue:'2027-03-03'}],'2027-03-01','2027-03-31',1,[1,2,3,4,5],new Set(['same']));expect(r.loads).toEqual({});
 });
 it('requires stable order identity for automated cross-month de-duplication',()=>{expect(monthlyLoads([row],'2027-02-01','2027-02-28',1,[1,2,3,4,5],new Set(),true).issues).toHaveLength(1)});
});
