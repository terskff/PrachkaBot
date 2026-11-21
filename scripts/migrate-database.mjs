import {DatabaseSync,backup} from 'node:sqlite';
import {readdir,mkdir,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
export async function migrateFile(file){
 const db=new DatabaseSync(file);let backupPath;
 try{
  const tables=()=>new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  let known=tables();
  const current=known.has('machines')&&db.prepare('PRAGMA table_info(bookings)').all().some(c=>c.name==='booked_by')&&known.has('administrator_contacts');
  const hasQuota=db.prepare('PRAGMA table_info(bookings)').all().some(c=>c.name==='quota_exempt');
  const hasCooldown=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='booking_cooldowns'").get();
  if(current&&hasQuota&&hasCooldown&&known.has('resident_bans')&&known.has('resident_ban_events'))return {changed:false};
  await mkdir('work/database-backups',{recursive:true});backupPath=resolve('work/database-backups',new Date().toISOString().replace(/[:.]/g,'-')+'.sqlite');
  await backup(db,backupPath);
  db.exec('BEGIN IMMEDIATE');
  try{
   if(!known.has('bookings'))db.exec(await readFile('drizzle/0000_boring_miracleman.sql','utf8'));
   if(!db.prepare('PRAGMA table_info(bookings)').all().some(c=>c.name==='surname'))db.exec(await readFile('drizzle/0001_fearless_epoch.sql','utf8'));
   known=tables();if(!known.has('delegated_admins'))db.exec(await readFile('drizzle/0002_delegated_admins.sql','utf8'));
   if(!current){
    if(known.has('machines'))throw Error('Unexpected partial multi-machine schema; inspect before continuing.');
    db.exec(await readFile('drizzle/0003_multi_machine.sql','utf8'));
   }
   if(!hasQuota)db.exec(await readFile('drizzle/0004_outage_quota.sql','utf8'));
   known=tables();
   if(known.has('resident_bans')!==known.has('resident_ban_events'))throw Error('Partial resident ban migration; inspect before continuing.');
   if(!known.has('resident_bans'))db.exec(await readFile('drizzle/0005_resident_bans.sql','utf8'));
   if(!hasCooldown)db.exec(await readFile('drizzle/0006_booking_cooldown.sql','utf8'));
   db.exec('COMMIT');return {changed:true,backupPath};
  }catch(error){db.exec('ROLLBACK');throw error;}
 }finally{db.close();}
}
async function filesAt(folder){let entries;try{entries=await readdir(folder,{withFileTypes:true});}catch{return [];}const paths=[];for(const entry of entries){const path=join(folder,entry.name);if(entry.isDirectory())paths.push(...await filesAt(path));else if(entry.name.endsWith('.sqlite'))paths.push(path);}return paths;}
if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)){
 const index=process.argv.indexOf('--file');let file=index>=0?process.argv[index+1]:undefined;
 if(!file){const paths=await filesAt('.wrangler/state/v3/d1');const matching=paths.filter(path=>{const db=new DatabaseSync(path,{readOnly:true});try{return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='bookings'").get();}finally{db.close();}});if(matching.length===1)file=matching[0];else if(paths.length===1)file=paths[0];else throw Error('Specify exactly one local SQLite file: node scripts/migrate-database.mjs --file <path>. Stop the local app first.');}
 const result=await migrateFile(resolve(file));console.log(result.changed?'Local migrations applied; backup: '+result.backupPath:'Multi-machine schema is already current.');
}
