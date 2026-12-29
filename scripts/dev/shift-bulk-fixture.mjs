import postgres from 'postgres';
import { createHash } from 'node:crypto';
const url = process.env.DATABASE_URL;
if (!url || new URL(url).hostname !== '127.0.0.1') throw Error('Local synthetic DB only');
const db = postgres(url, { max: 1 });
try {
  const [store] = await db`insert into stores(name,budget_weekday,budget_friday,budget_weekend) values('架空テスト店舗',100000,100000,100000) returning id`;
  const [other] = await db`insert into stores(name,budget_weekday,budget_friday,budget_weekend) values('架空別店舗',100000,100000,100000) returning id`;
  for (const [name,role,token] of [['架空スタッフA','staff','dummy-a'],['架空スタッフB','staff','dummy-b'],['架空管理者','admin','dummy-admin']]) {
    const [s] = await db`insert into staff(name,role,pin_hash,pin_must_change,store_id) values(${name},${role},'test-only',false,${store.id}) returning id`;
    await db`insert into sessions(token_hash,kind,staff_id,expires_at) values(${createHash('sha256').update(token).digest('hex')},'user',${s.id},now()+interval '1 day')`;
    await db`insert into wage_rates(staff_id, effective_from, hourly) values(${s.id},'2026-01-01',1500)`;
    if (token==='dummy-a') {
      await db`insert into shifts(staff_id,work_date,store_id,start_min,end_min) values(${s.id},'2027-01-03',${store.id},660,900),(${s.id},'2027-01-05',${other.id},660,900)`;
    }
  }
} finally { await db.end() }
