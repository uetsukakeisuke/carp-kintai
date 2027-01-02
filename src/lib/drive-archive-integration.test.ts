import { beforeAll,afterAll,beforeEach,it,expect,vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const mock=vi.hoisted(()=>({db:null as any,date:'2027-01-01'}));
vi.mock('server-only',()=>({}));
vi.mock('./time',async orig=>({...await orig<typeof import('./time')>(),jstParts:()=>({date:mock.date,minute:1})}));
vi.mock('./db',()=>({sql:async (parts:TemplateStringsArray,...args:unknown[])=>{
 const statement=parts.reduce((a,b,i)=>a+(i?'$'+i:'')+b,'');
 return (await mock.db.query(statement,args)).rows;
}}));
import { queueReportExport,archiveOverview } from './drive-archive';
import { GET,POST } from '../app/api/forms/archive/route';
import { GET as file } from '../app/api/forms/archive/file/route';
const db=new PGlite(),secret='test-only-'.repeat(4);
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const rec=Buffer.from([1,2,3,4,5]),xlsx=Buffer.from([80,75,10,11,13]),hash=sha(rec);
const req=(suffix='',token:string|null=secret,body?:unknown)=>new Request('https://test.invalid/api/forms/archive'+suffix,
 {method:body===undefined?'GET':'POST',headers:{...(token?{'x-archive-secret':token}:{}),'content-type':'application/json'},
 ...(body===undefined?{}:{body:JSON.stringify(body)})});
beforeAll(async()=>{
 mock.db=db;
 await db.exec("create role anon;create role authenticated;create table staff(id integer primary key,name text,role text,active boolean);insert into staff values(1,'架空太郎','staff',true),(2,'管理架空','admin',true);create table settings(id integer primary key,pay_day integer);insert into settings values(1,10);");
 await db.exec(readFileSync('db/migrations/021_staff_expense_claims.sql','utf8'));
 await db.query(`insert into staff_expense_claims(id,staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,created_at)
 values(91,1,'2026-11-01','仮','仮','消耗品費','架空',1000,'company','r.png','image/png',$1,$2,'2026-12-31 14:59:59+00'),
 (92,1,'2026-12-01','仮','仮','消耗品費','架空',2000,'personal','r.png','image/png',decode('06','hex'),$3,'2026-12-31 15:00:00+00')`,[rec,hash,sha(Buffer.from([6]))]);
 await db.exec(readFileSync('db/migrations/030_expense_submission_month.sql','utf8'));
 await db.exec(readFileSync('db/migrations/031_expense_drive_archive.sql','utf8'));
 await db.exec(readFileSync('db/migrations/032_admin_expense_pay_month.sql','utf8'));
},120000);
beforeEach(()=>{
 process.env.DRIVE_ARCHIVE_SECRET=secret;process.env.DRIVE_ARCHIVE_ENABLED='1';process.env.DRIVE_ARCHIVE_ROOT_ID='synthetic-root-folder-123';process.env.DRIVE_ARCHIVE_OWNER='owner@example.invalid';mock.date='2027-01-01';
});
afterAll(async()=>{delete process.env.DRIVE_ARCHIVE_SECRET;delete process.env.DRIVE_ARCHIVE_ENABLED;delete process.env.DRIVE_ARCHIVE_ROOT_ID;delete process.env.DRIVE_ARCHIVE_OWNER;await db.close();},120000);
it('private feature disabled; old payroll key grants no raw receipt access',async()=>{
 expect((await GET(req('',null))).status).toBe(404);
 const oldKey=new Request('https://test.invalid/api/forms/archive',{headers:{'x-import-secret':secret}});
 expect((await GET(oldKey)).status).toBe(404);
 process.env.DRIVE_ARCHIVE_ENABLED='0';
 expect((await GET(req())).status).toBe(404);
 expect(await queueReportExport('2026-12','270110支給分',xlsx)).toBe(false);
});
it('JST close: no receipt before midnight, only submitted December after midnight, not transaction date',async()=>{
 mock.date='2026-12-31';
 expect((await (await GET(req())).json()).receipts).toEqual([]);
 mock.date='2027-01-01';
 const r=await GET(req());expect(r.status).toBe(200);
 const m=await r.json();expect(m.closed[0]).toMatchObject({ym:'2026-12',folder:'270110支給分'});
 expect(m.receipts).toHaveLength(1);
 expect(m.receipts[0]).toMatchObject({id:91,ym:'2026-12',category:'承認待ち',person:'架空太郎',sha:hash});
 expect(JSON.stringify(m)).not.toMatch(/image_data|payee|reject_reason|purpose|amount/);
});
it('file API checks month scope and SHA; raw image unchanged',async()=>{
 const r=await file(req('/file?kind=receipt&id=91&sha='+hash));
 expect(r.status).toBe(200);
 expect(r.headers.get('cache-control')).toContain('no-store');
 expect(Buffer.from(await r.arrayBuffer())).toEqual(rec);
 expect((await file(req('/file?kind=receipt&id=92&sha='+sha(Buffer.from([6]))))).status).toBe(404);
 expect((await file(req('/file?kind=receipt&id=91&sha='+'0'.repeat(64)))).status).toBe(404);
 expect((await file(req('/file?kind=receipt&id=91&sha='+hash,null))).status).toBe(404);
});
it('same exact Excel bytes queued only once, verified acknowledgement discards extra database bytes',async()=>{
 expect(await queueReportExport('2026-12','270110支給分',xlsx)).toBe(true);
 expect(await queueReportExport('2026-12','270110dot',xlsx)).toBe(true);
 expect(await archiveOverview('2026-12')).toEqual({enabled:true,pending:1,archived:0});
 const m=await (await GET(req())).json();expect(m.exports).toHaveLength(1);
 const e=m.exports[0];expect(e.sha).toBe(sha(xlsx));
 const b=await file(req('/file?kind=excel&id='+e.id+'&sha='+e.sha));
 expect(Buffer.from(await b.arrayBuffer())).toEqual(xlsx);
 const ack={kind:'excel',id:e.id,sha:e.sha,fileId:'testdrivefile0001'};
 expect((await POST(req('',secret,ack))).status).toBe(200);
 expect((await POST(req('',secret,ack))).status).toBe(200);
 expect((await POST(req('',secret,{...ack,fileId:'wrongdrivefile0002'}))).status).toBe(409);
 expect(await archiveOverview('2026-12')).toEqual({enabled:true,pending:0,archived:1});
 expect((await file(req('/file?kind=excel&id='+e.id+'&sha='+e.sha))).status).toBe(404);
 expect((await db.query('select bytes,drive_file_id from expense_drive_exports')).rows[0]).toEqual({bytes:null,drive_file_id:ack.fileId});
});
it('receipt acknowledgement does not approve or modify settlement; changed status is queued again',async()=>{
 const r=(await (await GET(req())).json()).receipts[0];
 const ack={kind:'receipt',id:r.id,sha:r.sha,fingerprint:r.fingerprint,fileId:'receiptfile0001'};
 expect((await POST(req('',secret,ack))).status).toBe(200);
 expect((await (await GET(req())).json()).receipts).toEqual([]);
 expect((await db.query('select status,pay_month from staff_expense_claims where id=91')).rows[0]).toEqual({status:'pending',pay_month:null});
 await db.exec("update staff_expense_claims set status='approved',pay_month='2026-12',decided_by=2,payment_method='company_card' where id=91");
 expect((await POST(req('',secret,ack))).status).toBe(409);
 const changed=(await (await GET(req())).json()).receipts[0];
 expect(changed).toMatchObject({id:91,category:'法人カード',previousFileId:ack.fileId});
 expect((await POST(req('',secret,{...ack,fingerprint:changed.fingerprint,fileId:'differentfile0002'}))).status).toBe(409);
 expect((await POST(req('',secret,{...ack,fingerprint:changed.fingerprint}))).status).toBe(200);
});
it('new archival tables deny anonymous and ordinary authenticated access',async()=>{
 const r=await db.query("select relrowsecurity from pg_class where relname in ('expense_drive_exports','expense_drive_receipts')");
 expect(r.rows).toEqual([{relrowsecurity:true},{relrowsecurity:true}]);
 const a=await db.query("select has_table_privilege('anon','expense_drive_exports','SELECT') a,has_table_privilege('authenticated','expense_drive_receipts','SELECT') b");
 expect(a.rows[0]).toEqual({a:false,b:false});
});

it('new administrator December expense archives to December while preserving the real January submission',async()=>{
 await db.exec("create function public.clock_timestamp() returns timestamptz language sql stable as $$select '2027-01-02 03:00:00+00'::timestamptz$$; set search_path=public,pg_catalog");
 const r=await db.query(`insert into staff_expense_claims(id,staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,payment_method,admin_pay_month)
 values(93,2,'2026-12-28','架空','架空','消耗品費','架空',1000,'personal','r.png','image/png',decode('07','hex'),$1,'cash','2026-12') returning submission_month,admin_pay_month`,[sha(Buffer.from([7]))]);
 expect(r.rows[0]).toEqual({submission_month:'2027-01',admin_pay_month:'2026-12'});
 const m=await (await GET(req())).json();
 expect(m.receipts.find((x:{id:number})=>x.id===93)).toMatchObject({ym:'2026-12',folder:'270110支給分',person:'管理架空'});
});
