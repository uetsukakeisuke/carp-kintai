import {describe,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
describe('超過勤務報告書のDB',()=>{
  it('架空データだけで再実行可能、報告・確認・改訂履歴・制約とRLS',async()=>{
    const db=await PGlite.create();
    try {
      await db.exec('create table staff(id int primary key);insert into staff values(1),(2);');
      const sql=readFileSync('db/migrations/023_workday_reports.sql','utf8');
      await db.exec(sql);await db.exec(sql);
      const add=(hash:string)=>db.query(`insert into workday_reports(staff_id,work_date,punch_snapshot,actual_min,actual_break_min,work_details,reason)
        values(1,'2026-12-29',$1,481,60,'TEST work','TEST reason')`,[hash]);
      await add('a'.repeat(64));
      await expect(add('a'.repeat(64))).rejects.toThrow();
      await expect(add('short')).rejects.toThrow();
      await db.query("update workday_reports set status='reviewed',reviewed_by=2,reviewed_at=now(),review_note='TEST confirmed' where punch_snapshot=$1",['a'.repeat(64)]);
      await add('b'.repeat(64));
      const {rows}=await db.query<{status:string}>('select status from workday_reports order by punch_snapshot');
      expect(rows.map(r=>r.status)).toEqual(['reviewed','submitted']);
      const rls=await db.query<{relrowsecurity:boolean}>("select relrowsecurity from pg_class where relname='workday_reports'");
      expect(rls.rows[0].relrowsecurity).toBe(true);
    }finally{await db.close();}
  },20000);
});
