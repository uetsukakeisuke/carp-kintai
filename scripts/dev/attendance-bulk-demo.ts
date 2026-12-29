// Isolated browser test only. Creates its own empty, ephemeral in-memory PGlite.
// It never accepts an external connection string, persistent database path or real records.
import {PGlite} from '@electric-sql/pglite';
import {PGLiteSocketServer} from '@electric-sql/pglite-socket';
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {jstParts} from '../../src/lib/time';
(async()=>{
 const db=await PGlite.create();
 for(const name of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await db.exec(readFileSync('db/migrations/'+name,'utf8'));
 await db.exec("insert into stores(id,name) values(8001,'架空店舗A'),(8002,'架空店舗B')");
 const month=jstParts().date.slice(0,7);
 if(Number(jstParts().date.slice(8))<8)throw Error('Browser fixture requires at least seven past days in the current month');
 for(const [id,name,role,token] of [[9001,'架空スタッフA','staff','dummy-a'],[9002,'架空スタッフB','staff','dummy-b'],[9003,'架空管理者','admin','dummy-admin']] as const){
  await db.query("insert into staff(id,name,role,store_id,pin_hash,pin_must_change) values($1,$2,$3,8001,$4,false)",[id,name,role,bcrypt.hashSync('2580',4)]);
  await db.query("insert into sessions(token_hash,kind,staff_id,expires_at) values($1,'user',$2,now()+interval '1 day')",[createHash('sha256').update(token).digest('hex'),id]);
  await db.query("insert into wage_rates(staff_id,effective_from,hourly) values($1,'2026-01-01',1500)",[id]);
 }
 await db.query("insert into punches(staff_id,store_id,work_date,kind,minute,via) values(9001,8001,$1,'in',540,'admin'),(9001,8001,$1,'out',1020,'admin'),(9001,8002,$2,'in',540,'admin')",[month+'-03',month+'-04']);
 await db.query("insert into correction_requests(staff_id,work_date,kind,minute,reason) values(9001,$1,'in',540,'架空修正申請')",[month+'-05']);
 await db.query("insert into published_shifts(staff_id,store_id,work_date,start_min,end_min) values(9001,8001,$1,540,1020)",[month+'-02']);
 const server=new PGLiteSocketServer({db,host:'127.0.0.1',port:5549});
 await server.start();console.log('EPHEMERAL ATTENDANCE TEST READY');
 const stop=async()=>{await server.stop();await db.close();process.exit(0);};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
})();
