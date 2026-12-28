import postgres from 'postgres';
import bcrypt from 'bcryptjs';
import {createHash} from 'node:crypto';
const url=process.env.DATABASE_URL;
if(!url||new URL(url).hostname!=='127.0.0.1')throw Error('Local synthetic DB only');
const db=postgres(url,{max:1}),hash=t=>createHash('sha256').update(t).digest('hex');
try{
 const pin=await bcrypt.hash('2580',4);
 for(const [name,role,token] of [['架空スタッフA','staff','dummy-a'],['架空スタッフB','staff','dummy-b'],['架空管理者','admin','dummy-admin']]){
  const [s]=await db`insert into staff(name,role,pin_hash,slip_pin_hash,pin_must_change) values(${name},${role},${pin},${pin},false) returning id`;
  await db`insert into sessions(token_hash,kind,staff_id,expires_at) values(${hash(token)},'user',${s.id},now()+interval '1 day')`;
 }
}finally{await db.end()}
