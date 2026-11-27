const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {catalog,benefits,validateChoices}=require('./subclass-benefits');
const {grantChange,proposal,commitChange,persistCharacter,slotsFor,maintainEffects,castSubclassSpell}=require('./subclass-changes');
const actor={id:2,role:'player'},dm={id:1,role:'dm'};
function hero(className='Fighter',level=10,subclass='Champion'){
 return {user_id:2,name:'Subclass test',character_class:className,level,class_level:`${className} ${level}`,class_levels:{[className]:level},subclasses:{[className]:subclass},subclass,abilities:{str:16,dex:14,con:12,int:16,wis:16,cha:14},known_spells:[],resources:{manual:{label:'Personal counter',current:2,max:4}},class_choices:{manual:['Keep this']},hp_max:80,hp_current:60,speed:30,spell_slots:{},inventory:['My sword'],origin_traits:[{name:'Combat Superiority',source:'manual',description:'Keep this namesake'}]};
}
function complete(c,class_name,subclass,mode='change'){
 const choices={},used=new Set();
 // Re-query for dependent options (Circle of the Land).
 for(const req of benefits(c,class_name,subclass,{}).requirements){choices[req.id]=req.kind==='text'?['Wolf']:req.options.filter(v=>req.kind!=='spell'||!used.has(v)).slice(0,req.count);if(req.kind==='spell')choices[req.id].forEach(v=>used.add(v));}
 const body={class_name,subclass,choices,mode};const review=proposal(c,body,actor);assert.equal(review.valid,true,review.validation);return {...body,review_token:review.review_token};
}
test('48 subclasses: all earned features, valid choices and resource ownership at levels 3–20',()=>{
 assert.equal(Object.values(catalog.classes).reduce((n,c)=>n+Object.keys(c).length,0),48);
 for(const [name,subs] of Object.entries(catalog.classes))for(const subclass of Object.keys(subs))for(let level=3;level<=20;level++){
   const other=Object.keys(subs).find(s=>s!==subclass);const c=grantChange(hero(name,level,other),dm);
   const body=complete(c,name,subclass),next=commitChange(c,body,actor),effect=next.subclass_effects[name];
   validateChoices(effect);assert(effect.features.length);assert(effect.features.every(f=>f.level<=level&&f.source.subclass===subclass));
   assert.equal(next.subclass_change_grants,0);assert.equal(c.subclass_change_grants,1);
   for(const resource of effect.resources){assert.equal(next.resources[resource.key].source.subclass,subclass);assert(resource.max>0);}
 }
});
test('Handbook cantrip and proficiency replacement choices are required',()=>{
 const rogue=benefits(hero('Rogue',3,'Thief'),'Rogue','Arcane Trickster',{});
 assert(rogue.spells.some(s=>s.name==='Mage Hand'));
 assert.equal(rogue.requirements.find(r=>r.id==='cantrips').count,2);
 const wizard=hero('Wizard',6,'Evoker');wizard.known_spells=['Minor Illusion'];
 const illusionist=benefits(wizard,'Wizard','Illusionist',{});
 assert.equal(illusionist.requirements.find(r=>r.id==='replacement_cantrip').count,1);
 const ranger=hero('Ranger',7,'Hunter');ranger.saving_throw_proficiencies=['wis'];
 assert.deepEqual(benefits(ranger,'Ranger','Gloom Stalker',{}).requirements.find(r=>r.id==='iron_mind').options,['Intelligence','Charisma']);
});
test('subclass casting spends its owned counter and preserves data on failure',()=>{
 let c=grantChange(hero('Warlock',5,'Fiend Patron'),dm);
 c=commitChange(c,complete(c,'Warlock','Archfey Patron'),actor);
 const body={class_name:'Warlock',spell:'Misty Step',use_free:true};
 const result=castSubclassSpell(c,body,actor);
 assert.equal(result.cast.ability,'cha');assert.equal(result.cast.attack_bonus,5);
 assert.equal(c.resources['subclass:Warlock:steps'].current,2);
 assert.equal(result.character.resources['subclass:Warlock:steps'].current,1);
 const exhausted=castSubclassSpell(result.character,body,actor).character;
 const before=JSON.stringify(exhausted);
 assert.throws(()=>castSubclassSpell(exhausted,body,actor),/No free casting/);
 assert.equal(JSON.stringify(exhausted),before);
 assert.throws(()=>castSubclassSpell(c,body,{id:3,role:'player'}),/owner/);
});
test('grant and spend permission enforcement',()=>{
 assert.throws(()=>grantChange(hero(),actor),/Only the DM/);
 const c=grantChange(hero(),{id:4,role:'co_dm'});assert.equal(c.subclass_grant_ledger[0].granted_by,4);
 assert.throws(()=>proposal(c,{class_name:'Fighter',subclass:'Battle Master'},{id:3,role:'player'}),/owner/);
 assert.throws(()=>proposal(hero(),{class_name:'Fighter',subclass:'Battle Master'},actor),/grant/);
 assert.throws(()=>proposal(c,{class_name:'Fighter',subclass:'Life Domain'},actor),/valid/);
 assert.throws(()=>proposal(c,{class_name:'Fighter',subclass:'Champion'},actor),/different/);
});
test('multiclass eligibility uses class level and preserves other subclass effects',()=>{
 let c=hero();c.class_levels={Fighter:10,Rogue:2};c.level=12;c.subclasses.Rogue='';c=grantChange(c,dm);
 assert.throws(()=>proposal(c,{class_name:'Rogue',subclass:'Soulknife'},actor),/level 3/);
 let next=commitChange(c,complete(c,'Fighter','Battle Master'),actor);next.class_levels.Rogue=3;next.level=13;next=grantChange(next,dm);
 const changed=commitChange(next,complete(next,'Rogue','Soulknife'),actor);
 assert.deepEqual(changed.subclass_effects.Fighter,next.subclass_effects.Fighter);assert.equal(changed.resources['subclass:Fighter:superiority'].max,5);assert.equal(changed.resources['subclass:Rogue:psionic'].max,4);
});
test('required choices, invalid spells, duplicates and stale review cannot consume a grant',()=>{
 const c=grantChange(hero(),dm),body=complete(c,'Fighter','Eldritch Knight');
 assert.throws(()=>commitChange(c,{...body,choices:{}},actor),/Complete/);
 assert.throws(()=>commitChange(c,{...body,choices:{...body.choices,prepared:['Wish']}},actor),/Complete/);
 assert.throws(()=>commitChange({...c,hp_current:59},body,actor),/Review/);
 assert.equal(c.subclass_change_grants,1);assert.equal(c.subclasses.Fighter,'Champion');
});
test('separate grants precisely remove owned resources, spells, choices and bonuses',()=>{
 let c=grantChange(hero(),dm);c=commitChange(c,complete(c,'Fighter','Battle Master'),actor);
 const original=JSON.stringify(c);assert.throws(()=>commitChange(c,complete({...c,subclass_change_grants:1},'Fighter','Champion'),actor),/grant/);assert.equal(JSON.stringify(c),original);
 c=grantChange(c,dm);const next=commitChange(c,complete(c,'Fighter','Psi Warrior'),actor);
 assert(!next.resources['subclass:Fighter:superiority']);assert(next.resources['subclass:Fighter:psionic']);assert(!next.subclass_effects.Fighter.choices.maneuvers);
 assert.deepEqual(next.resources.manual,c.resources.manual);assert.deepEqual(next.class_choices.manual,['Keep this']);assert.deepEqual(next.origin_traits,c.origin_traits);assert.equal(next.subclass_change_history.length,2);assert(next.subclass_change_history[1].grant.spent_at);
});
test('legacy migration preserves all uncertain and manually entered data',()=>{
 const old=hero('Fighter',10,'Eldritch Knight');old.known_spells=['Shield','Magic Missile'];old.class_choices.subclass_spells={Fighter:['Shield']};old.resources.superiority_dice={current:2,max:4,label:'Superiority Dice'};
 const c=grantChange(old,dm),body=complete(c,'Fighter','Champion'),review=proposal(c,body,actor),next=commitChange(c,body,actor);
 assert(review.warnings.some(w=>w.includes('Legacy')));assert.deepEqual(next.known_spells,old.known_spells);assert.deepEqual(next.class_choices,old.class_choices);assert.deepEqual(next.resources.superiority_dice,old.resources.superiority_dice);
});
test('spell ownership preserves shared/manual/feat spells but removes exclusive subclass spells',()=>{
 let c=hero('Bard',6,'College of Dance');c.known_spells=['Charm Person'];c=grantChange(c,dm);c=commitChange(c,complete(c,'Bard','College of Glamour'),actor);
 assert(c.known_spells.includes('Mirror Image'));assert(c.known_spells.includes('Command'));
 c.feat_spells={'Command':{feat:'Test feat',ability:'cha',level:1}};
 c=grantChange(c,dm);const next=commitChange(c,complete(c,'Bard','College of Valor'),actor);
 assert(next.known_spells.includes('Charm Person'));assert(next.known_spells.includes('Command'));assert(!next.known_spells.includes('Mirror Image'));
 assert.deepEqual(next.spell_sources['Command'],['feat:Test feat']);
});
test('failed validation/persistence retain original character and unused grant',async()=>{
 const c=grantChange(hero(),dm),db={characters:[c]},original=JSON.stringify(db),next=commitChange(c,complete(c,'Fighter','Battle Master'),actor);let saves=0;
 await assert.rejects(persistCharacter(db,c,next,async()=>{saves++;throw Error('Disk full')}),/Disk full/);
 assert.equal(saves,1);assert.equal(JSON.stringify(db),original);
 await persistCharacter(db,c,next,async candidate=>{saves++;assert.equal(candidate.characters[0].subclass_change_grants,0)});assert.equal(saves,2);assert.equal(db.characters[0],next);
});
test('subclass HP and multiclass spell-slot changes undo only owned deltas',()=>{
 let c=grantChange(hero('Sorcerer',10,'Wild Magic Sorcery'),dm);c=commitChange(c,complete(c,'Sorcerer','Draconic Sorcery'),actor);assert.equal(c.hp_max,90);assert.equal(c.hp_current,60);
 c=grantChange(c,dm);c=commitChange(c,complete(c,'Sorcerer','Clockwork Sorcery'),actor);assert.equal(c.hp_max,80);
 assert.deepEqual(slotsFor({...hero(),class_levels:{Fighter:7,Wizard:3},subclasses:{Fighter:'Eldritch Knight',Wizard:'Evoker'}}),[4,3,2]);
});
test('level advancement keeps tracked sources and creates pending higher-level choices',()=>{
 let c=grantChange(hero('Fighter',3,'Champion'),dm);c=commitChange(c,complete(c,'Fighter','Battle Master'),actor);
 const next=maintainEffects({...c,class_levels:{Fighter:7},level:7},c);assert.equal(next.subclass_effects.Fighter.requirements[0].count,5);assert.equal(next.subclass_effects.Fighter.choices.maneuvers.length,3);assert.equal(next.resources['subclass:Fighter:superiority'].max,5);
});
test('HTTP permissions, draft persistence, concurrent one-use spend, ordinary-save bypass and restart',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'vtt-subclass-'));const file=path.join(directory,'db.json');
 const password='test:'+crypto.pbkdf2Sync('test-password','test',10000,64,'sha512').toString('hex');
 const db=Object.fromEntries(['users','campaigns','maps','tokens','fog','characters','walls','spawn_points','token_profiles','roll_logs','notes'].map(k=>[k,[]]));
 db.users=[{id:1,username:'DM',role:'dm',password},{id:2,username:'Player',role:'player',password},{id:3,username:'Other',role:'player',password},{id:4,username:'CoDM',role:'co_dm',password}];db.characters=[hero()];await fs.writeFile(file,JSON.stringify(db));
 let child;const port=3187,base=`http://127.0.0.1:${port}/api/`;
 const start=async()=>{child=spawn(process.execPath,[path.join(__dirname,'server.js')],{env:{...process.env,PORT:String(port),VTT_DATA_FILE:file,MAP_STORAGE:'local',R2_ACCOUNT_ID:'',R2_BUCKET:'',R2_ACCESS_KEY_ID:'',R2_SECRET_ACCESS_KEY:'',R2_BACKUP_ENCRYPTION_KEY:'',JWT_SECRET:'isolated-tests-with-sufficient-length'},stdio:['ignore','pipe','pipe']});child.stderr.on('data',data=>process.stderr.write(data));await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Startup timeout')),15000);child.stdout.on('data',v=>{if(String(v).includes('Server started')){clearTimeout(t);resolve()}});child.once('exit',code=>{clearTimeout(t);reject(Error('Server exit '+code))});});};
 const stop=async()=>{if(child?.exitCode===null){const c=child;await new Promise(resolve=>{c.once('exit',resolve);c.kill()});}};
 const call=async(route,token,method='GET',body)=>{const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()}};
 const login=async name=>(await call('login','', 'POST',{username:name,password:'test-password'})).body.token;
 try{
   await start();const player=await login('Player'),other=await login('Other'),co=await login('CoDM');
   const denied=await call('characters/2/grant-subclass-change',player,'POST',{});assert.equal(denied.status,403,JSON.stringify(denied.body));
   assert.equal((await call('characters/2/grant-subclass-change',co,'POST',{})).status,200);
   let c=(await call('characters/2',player)).body;const body=complete(c,'Fighter','Battle Master');
   assert.equal((await call('characters/2/change-subclass',other,'POST',body)).status,403);
   assert.equal((await call('characters/2',player,'PUT',{...c,subclasses:{Fighter:'Battle Master'}})).status,403);
   assert.equal((await call('characters/2/subclass-change-draft',player,'POST',body)).status,200);
   await stop();await start();c=(await call('characters/2',player)).body;assert.equal(c.subclass_change_grants,1);assert.equal(c.subclass_change_pending.subclass,'Battle Master');assert.equal(c.subclass_grant_ledger[0].granted_by,4);
   const current=complete(c,'Fighter','Battle Master');const responses=await Promise.all([call('characters/2/change-subclass',player,'POST',current),call('characters/2/change-subclass',player,'POST',current)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,403]);
   c=(await call('characters/2',player)).body;assert.equal(c.subclass_change_history.length,1);assert.equal(c.subclass_change_grants,0);
   const saved=await call('characters/2',player,'PUT',{...c,subclass_change_grants:100,subclass_grant_ledger:[],subclass_effects:{},spell_sources:{}});assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.subclass_change_grants,0);assert(saved.body.subclass_effects.Fighter);
   await stop();await start();c=(await call('characters/2',player)).body;assert.equal(c.subclass_change_grants,0);assert.equal(c.subclasses.Fighter,'Battle Master');
 }finally{await stop();await fs.rm(directory,{recursive:true,force:true});}
});
