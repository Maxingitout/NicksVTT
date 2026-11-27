const fs=require('fs/promises');const path=require('path');const crypto=require('crypto');
const {createPersistence,validateDatabase}=require('./persistence');
async function main(){
 const source=path.join(__dirname,'data/db.json'), destination='/tmp/vtt-recovery/db.json';
 const p=createPersistence({dataFile:source});
 const db=validateDatabase(JSON.parse(await fs.readFile(source,'utf8')));
 const existing=await p.listBackups();console.log('Existing snapshots:',existing.length);
 await p.save(db,'disaster-recovery-verification');await p.flush();
 const backup=await p.getBackup();console.log('Encrypted R2 snapshot verified:',backup.key);
 const restore=createPersistence({dataFile:destination});await restore.ensureReady();
 const actual=validateDatabase(JSON.parse(await fs.readFile(destination,'utf8')));
 if(JSON.stringify(actual)!==JSON.stringify(db))throw Error('Restored database differs');
 const keys=new Set();const local=new Set();
 for(const item of [...actual.maps,...actual.token_profiles,...actual.tokens]){
  for(const field of ['storage_key','display_storage_key'])if(item[field])keys.add(item[field]);
  if(item.filename && item.storage_provider!=='r2')local.add(item.filename);
 }
 for(const key of keys)await p.getObject(key);
 if(local.size)throw Error(`${local.size} local assets still require migration before full disaster recovery`);
 const result={verified_at:new Date().toISOString(),snapshot:backup.key,checksum:backup.checksum,collections:backup.envelope.collections,verified_assets:keys.size,restored_database_equal:true};
 await fs.writeFile(path.join(__dirname,'../output/recovery-verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
main().catch(error=>{console.error(error.message);process.exitCode=1});

