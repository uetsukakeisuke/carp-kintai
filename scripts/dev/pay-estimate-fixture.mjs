import postgres from 'postgres';
import bcrypt from 'bcryptjs';
import {createHash} from 'node:crypto';
const url=process.env.DATABASE_URL;
if (!url || new URL(url).hostname !== '127.0.0.1') throw new Error('Local fixture only');
const sql=postgres(url,{max:1});
const hash=v=>createHash('sha256').update(v).digest('hex');
const now=new Date();
const jp=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const month=jp.slice(0,7);
if(Number(jp.slice(8))<5) throw Error('fixture needs at least 5 days in month');
const mode=process.argv[2]??'seed';
try {
 if(mode==='update'){await sql`update punches set minute=630 where staff_id=(select id from staff where name='架空スタッフA') and work_date=${month+'-02'} and kind='out'`;}
 else if(mode==='expire') {await sql`update slip_unlocks set expires_at=now()-interval '1 second' where staff_id=(select id from staff where name='架空スタッフA')`;}
 else {
  const pinHash=await bcrypt.hash('2580',4);
  for(const [name,payType,hourly,token] of [['架空スタッフA','hourly',1200,'fake-session-a'],['架空スタッフB','hourly',2000,'fake-session-b'],['架空スタッフC','monthly',1800,'fake-session-c']]){
    const [s]=await sql`insert into staff (name,role,pay_type,pin_hash,pin_must_change,slip_pin_hash) values (${name},'staff',${payType},${pinHash},false,${pinHash}) returning id`;
    await sql`insert into sessions(token_hash,kind,staff_id,expires_at) values(${hash(token)},'user',${s.id},now()+interval '1 day')`;
    await sql`insert into wage_rates(staff_id,effective_from,hourly) values(${s.id},${month+'-01'},${hourly})`;
    for(const [date,minute,kind] of name.endsWith('A')?[[month+'-02',540,'in'],[month+'-02',600,'out'],[month+'-03',540,'in'],[month+'-03',660,'out'],[month+'-04',540,'in']]:[[month+'-02',540,'in'],[month+'-02',600,'out']]){
      await sql`insert into punches(staff_id,work_date,minute,kind) values(${s.id},${date},${minute},${kind})`;
    }
  }
 }
} finally {await sql.end()}
