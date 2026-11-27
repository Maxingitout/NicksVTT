const crypto=require('node:crypto');
const {benefits,validateChoices,catalog}=require('./subclass-benefits');
const clone=value=>JSON.parse(JSON.stringify(value));
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const classLevels=c=>Object.keys(c.class_levels||{}).length?c.class_levels:{[c.character_class]:Number(c.level)||0};
const subclasses=c=>({...((c.subclass&&c.character_class)?{[c.character_class]:c.subclass}:{}),...c.subclasses});
const sourceId=source=>`subclass:${source.class_name}:${source.subclass}`;
const error=(message,status=400)=>Object.assign(Error(message),{status});
function authorize(actor,userId,grant=false){
 if(!actor||(grant?!['dm','co_dm'].includes(actor.role):actor.id!==userId||!['player','dm','co_dm'].includes(actor.role)))throw error(grant?'Only the DM or co-DM can grant subclass changes':'Only the character’s owner can spend this grant',403);
}
function ledger(c){
 const records=clone(c.subclass_grant_ledger||[]);
 // Preserve old numeric permissions with explicit unknown granting provenance.
 const missing=Math.max(0,Number(c.subclass_change_grants)||0)-records.filter(g=>!g.spent_at).length;
 for(let i=0;i<missing;i++)records.push({id:`legacy:${c.user_id}:${records.length}`,granted_by:null,granted_at:null,legacy:true});
 return records;
}
function grantChange(c,actor,at=Date.now()){
 authorize(actor,c.user_id,true);
 const next=clone(c);next.subclass_grant_ledger=ledger(next);
 if(next.subclass_grant_ledger.filter(g=>!g.spent_at).length>=20)throw error('This character already has 20 unused subclass changes');
 next.subclass_grant_ledger.push({id:crypto.randomUUID(),granted_by:actor.id,granted_role:actor.role,granted_at:at});
 next.subclass_change_grants=next.subclass_grant_ledger.filter(g=>!g.spent_at).length;
 next.updated_at=at;return next;
}
function migrate(c){
 const next=clone(c);next.class_levels=classLevels(next);next.subclasses=subclasses(next);
 next.subclass_effects=next.subclass_effects||{};
 next.spell_sources=next.spell_sources||{};
 // Existing flat spells have uncertain provenance, even when a legacy choices
 // list has the same name. Never infer exclusive ownership from those names.
 for(const name of next.known_spells||[])if(!next.spell_sources[name])next.spell_sources[name]=['legacy-or-manual'];
 for(const [name,feat] of Object.entries(next.feat_spells||{}))next.spell_sources[name]=[...new Set([...(next.spell_sources[name]||[]),'feat:'+feat.feat])];
 next.subclass_grant_ledger=ledger(next);
 return next;
}
const numeric=effects=>Object.values(effects||{}).flatMap(e=>e.bonuses||[]).reduce((s,b)=>{if(['hp','speed','initiative'].includes(b.kind)&&!b.condition)s[b.kind]=(s[b.kind]||0)+Number(b.value);return s;},{});
const FULL=[[],[2],[3],[4,2],[4,3],[4,3,2],[4,3,3],[4,3,3,1],[4,3,3,2],[4,3,3,3,1],[4,3,3,3,2],[4,3,3,3,2,1],[4,3,3,3,2,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1],[4,3,3,3,2,1,1,1,1],[4,3,3,3,3,1,1,1,1],[4,3,3,3,3,2,1,1,1],[4,3,3,3,3,2,2,1,1]];
function slotsFor(c){
 const levels=classLevels(c),subs=subclasses(c);
 const casters=Object.entries(levels).filter(([n,l])=>l>0&&(['Bard','Cleric','Druid','Sorcerer','Wizard','Paladin','Ranger'].includes(n)||(n==='Fighter'&&subs[n]==='Eldritch Knight')||(n==='Rogue'&&subs[n]==='Arcane Trickster')));
 if(casters.length===1&&['Fighter','Rogue'].includes(casters[0][0]))return catalog.thirdCaster[casters[0][1]]?.slots||[];
 const level=casters.reduce((sum,[n,l])=>sum+(['Paladin','Ranger'].includes(n)?Math.ceil(l/2):['Fighter','Rogue'].includes(n)?Math.floor(l/3):l),0);
 return FULL[Math.min(20,level)]||[];
}
function recalculateSlots(next,previous){
 const before=slotsFor(previous),after=slotsFor(next);
 next.spell_slots=clone(previous.spell_slots||{});
 // Apply only the known class-slot delta. Extra/manual slots and expended uses
 // survive; changing into a caster does not refill previously spent slots.
 for(let i=0;i<9;i++){
   const delta=(after[i]||0)-(before[i]||0);if(!delta)continue;
   const old=next.spell_slots[i+1]||{max:0,remaining:0};
   const max=Math.max(0,Number(old.max||0)+delta);
   next.spell_slots[i+1]={max,remaining:Math.max(0,Math.min(max,Number(old.remaining||0)+Math.max(0,delta)))};
 }
}
function replaceEffects(input,className,effect){
 const next=migrate(input),old=next.subclass_effects[className],oldNumeric=numeric(next.subclass_effects);
 const oldId=old&&sourceId(old.source);
 if(oldId){
   for(const [name,owners] of Object.entries(next.spell_sources))next.spell_sources[name]=owners.filter(id=>id!==oldId);
   // Resource identity and ownership both have to match; names are irrelevant.
   for(const [key,value] of Object.entries(next.resources||{}))if(value.source&&sourceId(value.source)===oldId)delete next.resources[key];
 }
 next.subclass_effects[className]=effect;
 const id=sourceId(effect.source);
 for(const spell of effect.spells)next.spell_sources[spell.name]=[...new Set([...(next.spell_sources[spell.name]||[]),id])];
 next.known_spells=Object.entries(next.spell_sources).filter(([,owners])=>owners.length).map(([name])=>name);
 next.resources={...next.resources};
 for(const r of effect.resources){
   const prior=input.resources?.[r.key];
   // Namespaced collisions without our source are still preserved.
   if(prior&&!prior.source)throw error('An unowned resource uses a reserved subclass key; ask the DM to rename it');
   next.resources[r.key]={...r,current:oldId===id&&prior?Math.min(r.max,prior.current):r.max};
 }
 const newNumeric=numeric(next.subclass_effects);
 for(const [kind,field] of Object.entries({hp:'hp_max',speed:'speed',initiative:'initiative_bonus'})){
   const delta=(newNumeric[kind]||0)-(oldNumeric[kind]||0);
   if(delta)next[field]=Number(next[field]||0)+delta;
 }
 if((newNumeric.hp||0)!==(oldNumeric.hp||0))next.hp_current=Math.min(next.hp_max,Math.max(0,Number(next.hp_current)||0));
 next.subclasses[className]=effect.source.subclass;
 if(next.character_class===className)next.subclass=effect.source.subclass;
 recalculateSlots(next,input);
 return next;
}
function revision(c){const value=clone(c);delete value.subclass_change_pending;delete value.updated_at;return hash(value);}
function proposal(c,body,actor){
 authorize(actor,c.user_id);
 const className=body.class_name,subclass=body.subclass,current=subclasses(c)[className]||'';
 const configure=body.mode==='choices';
 if(configure){if(!current||current!==subclass)throw error('Choices must belong to the current subclass');}
 else {if((Number(c.subclass_change_grants)||0)<1)throw error('Ask your DM to grant a subclass change',403);if(current===subclass)throw error('Choose a different subclass');}
 const choices=body.choices&&typeof body.choices==='object'&&!Array.isArray(body.choices)?body.choices:{};
 let effect;try{effect=benefits({...c,class_levels:classLevels(c)},className,subclass,choices);}catch(e){throw error(e.message);}
 if(Object.keys(choices).some(key=>!effect.requirements.some(r=>r.id===key)))throw error('Unknown subclass choice');
 // Completing pending progression choices cannot replace already completed,
 // permanent selections without a grant. Rest-change options are handled below.
 if(configure){const prior=c.subclass_effects?.[className];for(const req of prior?.requirements||[]){const saved=prior.choices?.[req.id]||[],now=effect.choices[req.id]||[];if(!req.label.includes('change after')&&saved.some(v=>!now.includes(v)))throw error('Keep existing subclass choices while completing new choices');}}
 let validation='';try{validateChoices(effect);}catch(e){validation=e.message;}
 const before=c.subclass_effects?.[className]||null;
 const previousFeatures=before?.features||(current&&catalog.classes[className]?.[current]?benefits({...c,class_levels:classLevels(c)},className,current,{}).features:[]);
 const after=replaceEffects(c,className,effect);
 const removedSpells=(c.known_spells||[]).filter(name=>!after.known_spells.includes(name));
 const warnings=[];
 if(!before&&current)warnings.push('Legacy migration: only calculated old subclass rule cards are replaced. Untagged spells, traits, resources, proficiencies, bonuses and saved choices are preserved because their ownership is uncertain. Review these entries with your DM.');
 const retainedSpells=(before?.spells||[]).filter(s=>after.known_spells.includes(s.name)&&!effect.spells.some(x=>x.name===s.name)).map(s=>s.name);
 if(retainedSpells.length)warnings.push('Spells retained from another or uncertain source: '+retainedSpells.join(', '));
 const result={class_name:className,class_level:effect.level,previous_subclass:current,new_subclass:subclass,mode:configure?'choices':'change',requirements:effect.requirements,choices:effect.choices,valid:!validation,validation,warnings,removed:{features:previousFeatures,resources:before?.resources||[],spells:removedSpells,proficiencies:before?.proficiencies||[],bonuses:before?.bonuses||[],choices:before?.choices||{}},added:effect};
 result.review_token=hash({revision:revision(c),review:result});
 return result;
}
function commitChange(c,body,actor,at=Date.now()){
 const review=proposal(c,body,actor);
 if(!review.valid)throw error(review.validation);
 if(body.review_token!==review.review_token)throw error('The character or choices changed. Review the change again before confirming.',409);
 const next=replaceEffects(c,review.class_name,review.added);
 let grant=null;
 if(review.mode==='change'){
   grant=next.subclass_grant_ledger.find(g=>!g.spent_at);
   if(!grant)throw error('No unused subclass change remains',403);
   grant.spent_at=at;grant.spent_by=actor.id;
   next.subclass_change_grants=next.subclass_grant_ledger.filter(g=>!g.spent_at).length;
 }
 next.subclass_change_history=[...(c.subclass_change_history||[]),{class_name:review.class_name,class_level:review.class_level,from:review.previous_subclass,to:review.new_subclass,choices:review.choices,at,spent_by:actor.id,grant:grant?clone(grant):null,mode:review.mode,migration_warnings:review.warnings}];
 delete next.subclass_change_pending;
 next.updated_at=at;
 return next;
}
async function persistCharacter(db,previous,next,save){
 const index=db.characters.indexOf(previous);if(index<0)throw error('Character not found',404);
 // Save the complete candidate database once. Neither the caller's character nor
 // its grant is edited until durable persistence succeeds.
 const candidate={...db,characters:db.characters.map((c,i)=>i===index?next:c)};
 await save(candidate);db.characters[index]=next;return next;
}
function protectIdentity(previous,next){
 const before=subclasses(previous),after=subclasses(next);
 for(const [name,value] of Object.entries(before))if(value&&after[name]!==value)throw error('Use the reviewed, DM-granted subclass-change workflow',403);
 for(const [name,value] of Object.entries(after))if(value&&(!catalog.classes[name]?.[value]||Number(classLevels(next)[name])<3))throw error('Invalid subclass or class level');
}
function maintainEffects(next,previous,levelChoices){
 let result=migrate(next);
 result.subclass_effects=clone(previous?.subclass_effects||{});
 result.spell_sources=clone(previous?.spell_sources||{});
 const oldSpells=new Set(previous?.known_spells||[]);
 for(const name of result.known_spells||[])if(!result.spell_sources[name])result.spell_sources[name]=[oldSpells.has(name)?'legacy-or-manual':'manual'];
 for(const [name,owners] of Object.entries(result.spell_sources)){
   // Flat-list removal relinquishes only manual ownership, never subclass/feat.
   if(!result.known_spells.includes(name))result.spell_sources[name]=owners.filter(v=>v.startsWith('subclass:')||v.startsWith('feat:'));
 }
 for(const [name,value] of Object.entries(result.feat_spells||{}))result.spell_sources[name]=[...new Set([...(result.spell_sources[name]||[]),'feat:'+value.feat])];
 result.known_spells=Object.entries(result.spell_sources).filter(([,v])=>v.length).map(([n])=>n);
 for(const [name,subclass] of Object.entries(subclasses(result))){
   if(!subclass||!catalog.classes[name]?.[subclass])continue;
   const old=previous?.subclass_effects?.[name];
   const isNew=!subclasses(previous||{})[name];
   // Leave legacy sheets unchanged until a deliberate change or choices review.
   if(!old&&!isNew&&levelChoices?.class_name!==name)continue;
   const choices=clone(old?.choices||{});
   if(levelChoices?.class_name===name){
     if(Number(classLevels(result)[name])<=Number(classLevels(previous||{})[name]||0))throw error('Subclass spell gains require a class level increase');
     for(const key of ['cantrips','prepared'])choices[key]=[...new Set([...(choices[key]||[]),...(Array.isArray(levelChoices[key])?levelChoices[key]:[])])];
   }
   const effect=benefits(result,name,subclass,choices);
   if(levelChoices?.class_name===name){
     if(old||isNew)validateChoices(effect);
     else for(const req of effect.requirements){const values=effect.choices[req.id];if(values.length>req.count||values.some(v=>!req.options.includes(v)))throw error('Invalid subclass spell gain');}
   }
   result=replaceEffects(result,name,effect);
 }
 return result;
}
function castSubclassSpell(character,body,actor){
 authorize(actor,character.user_id);
 const spell=character.subclass_effects?.[body.class_name]?.spells.find(s=>s.name===body.spell);
 if(!spell)throw error('This spell is not granted by that subclass');
 const next=clone(character),definition=require('./assets/spells.json').find(s=>s.name===spell.name);
 if(!definition)throw error('This spell needs a spell-catalogue entry before casting');
 if(definition.level>0){
   if(spell.mode==='ritual-only'){
     // Rituals expend neither spell slots nor limited-use counters.
   }else if(spell.cost){const r=next.resources?.[spell.cost.resource];if(!r||r.current<spell.cost.amount)throw error('Not enough '+spell.cost.resource);r.current-=spell.cost.amount;
   }else if(body.use_free){const r=next.resources?.[spell.free_resource];if(!r||r.current<1)throw error('No free casting remains');r.current--;
   }else{const slot=next.spell_slots?.[String(body.slot_level||definition.level)];if(Number(body.slot_level||definition.level)<definition.level||!slot||slot.remaining<1)throw error('No eligible spell slot remains');slot.remaining--;}
 }
 const attack_bonus=2+Math.floor(Math.max(0,Number(next.level)-1)/4)+Math.floor((Number(next.abilities?.[spell.ability]??10)-10)/2);
 return {character:next,cast:{attack_bonus,save_dc:8+attack_bonus,ability:spell.ability}};
}
module.exports={authorize,grantChange,proposal,commitChange,persistCharacter,protectIdentity,maintainEffects,replaceEffects,migrate,slotsFor,classLevels,subclasses,castSubclassSpell};
