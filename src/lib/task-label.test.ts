import {describe,it,expect} from 'vitest';
import {taskLabel} from './task-label';
describe('explicit task markers',()=>{
 it('recognizes DOT and preserves instruction text',()=>expect(taskLabel('【DOT】 検査')).toEqual({dot:true,urgent:false,text:'検査'}));
 it('marks an urgent DOT task',()=>expect(taskLabel('【DOT・緊急】 出荷確認')).toEqual({dot:true,urgent:true,text:'出荷確認'}));
 it('marks existing urgent tasks without claiming AI origin',()=>expect(taskLabel('緊急！入荷')).toEqual({dot:false,urgent:true,text:'緊急！入荷'}));
 it('does not label normal notes that merely mention DOT',()=>expect(taskLabel('DOTに確認')).toEqual({dot:false,urgent:false,text:'DOTに確認'}));
});
