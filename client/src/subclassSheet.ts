import type {CharacterData} from './components/CharacterPanel';
export const subclassSkillRank=(character:CharacterData,key:string)=>Object.values(character.subclass_effects||{}).some(effect=>effect.proficiencies?.some((p:any)=>p.kind==='skill'&&p.name.toLowerCase().replaceAll(' ','_')===key))?1:0;
export const subclassCheckBonus=(character:CharacterData,ability:string)=>ability==='cha'?Object.values(character.subclass_effects||{}).flatMap(e=>e.bonuses||[]).filter(b=>b.kind==='charisma_checks').reduce((sum,b)=>sum+Number(b.value),0):0;
export const subclassSpellSources=(character:CharacterData,name:string)=>Object.entries(character.subclass_effects||{}).flatMap(([className,effect])=>(effect.spells||[]).filter((s:any)=>s.name===name).map((s:any)=>({...s,className,subclass:effect.source.subclass})));
export const subclassSpellBonus=(character:CharacterData,ability:string)=>(character.proficiency_bonus||2)+Math.floor((Number(character.abilities[ability]??10)-10)/2);
