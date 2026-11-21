import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {migrateFile} from '../scripts/migrate-database.mjs';
const dir=await mkdtemp(join(tmpdir(),'laundry-migrate-'));
try{
 const path=join(dir,'legacy.sqlite'),db=new DatabaseSync(path);
 for(const name of ['0000_boring_miracleman.sql','0001_fearless_epoch.sql','0002_delegated_admins.sql'])db.exec(await readFile('drizzle/'+name,'utf8'));
 db.exec("INSERT INTO admin VALUES(1,'123');INSERT INTO delegated_admins VALUES('456','123','old');INSERT INTO bookings(id,date,start,end,user_id,name,surname,dorm,room,created_at) VALUES('old','2027-01-01',480,530,'manual:old','Test','Тестов','14','502','old');");
 db.close();const first=await migrateFile(path);assert.equal(first.changed,true);assert.ok(first.backupPath);
 const next=new DatabaseSync(path,{readOnly:true});assert.equal(next.prepare('SELECT count(*) n FROM administrators WHERE active=1').get().n,2);assert.equal(next.prepare("SELECT booked_by FROM bookings WHERE id='old'").get().booked_by,'legacy');assert.equal(next.prepare('SELECT count(*) n FROM residents').get().n,0);
 assert.equal(next.prepare('SELECT count(*) n FROM booking_cooldowns').get().n,0);next.close();
 assert.equal((await migrateFile(path)).changed,false);
 console.log('Migration: consistent backup, preserved owner/delegates/manual booking; repeat is safe.');
}finally{if(!resolve(dir).startsWith(resolve(tmpdir())+sep+'laundry-migrate-'))throw Error('Unexpected test directory');await rm(dir,{recursive:true});}
