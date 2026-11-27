const spells=require('./assets/spells.json');
function magicList(name){const match=/^Magic Initiate(?:\s*\(?\s*(Druid|Cleric|Wizard)\s*\)?)?$/i.exec(name);return match ? (match[1] || '') : null}
const pb=level=>2+Math.floor(Math.max(0,Number(level)-1)/4);
function applyFeats(next,previous){
 const feats=next.feats||[],old=previous?.feat_bonuses||{};
 const bonuses={hp:feats.includes('Tough')?2*Number(next.level||1):0,initiative:feats.includes('Alert')?pb(next.level):0,speed:feats.includes('Mobile')?10:0};
 next.hp_max=Math.max(1,Number(next.hp_max||0)+bonuses.hp-Number(old.hp||0));
 next.hp_current=Math.min(next.hp_max,Math.max(0,Number(next.hp_current||0)+bonuses.hp-Number(old.hp||0)));
 next.initiative_bonus=Number(next.initiative_bonus||0)+bonuses.initiative-Number(old.initiative||0);
 next.speed=Number(next.speed||30)+bonuses.speed-Number(old.speed||0);
 next.feat_bonuses=bonuses;
 next.feat_choices=previous?.feat_choices||{};
 next.feat_spells=Object.fromEntries(Object.entries(previous?.feat_spells||{}).filter(([,value])=>feats.includes(value.feat)));
 next.known_spells=[...new Set([...(next.known_spells||[]),...Object.keys(next.feat_spells)])];
 next.resources={...next.resources};
 if(feats.includes('Lucky'))next.resources.feat_lucky={max:pb(next.level),current:Math.min(pb(next.level),next.resources.feat_lucky?.current??pb(next.level)),label:'Luck points',recovery:'Long Rest'};
 return next;
}
function configureMagic(character,feat,choice){
 if(!(character.feats||[]).includes(feat))throw Error('This character does not have that feat');
 const fixed=magicList(feat);if(fixed===null)throw Error('This feat has no Magic Initiate spell choices');
 const list=fixed||choice.list;
 if(!['Druid','Cleric','Wizard'].includes(list)||!['int','wis','cha'].includes(choice.ability))throw Error('Choose a valid spell list and casting ability');
 const cantrips=Array.isArray(choice.cantrips)?[...new Set(choice.cantrips)]:[];
 if(cantrips.length!==2)throw Error('Choose two different cantrips');
 const chosen=[...cantrips,choice.spell];
 chosen.forEach((name,index)=>{if(!spells.some(spell=>spell.name===name&&spell.level===(index<2?0:1)&&spell.classes.includes(list)))throw Error('Spell is not eligible for this feat: '+name)});
 const old=character.feat_choices?.[feat];
 if(old)throw Error('Spell choices are already configured. Replacement at level-up is not yet supported.');
 if(Object.values(character.feat_choices||{}).some(value=>value.list===list))throw Error('Magic Initiate must use a different spell list for each selection');
 character.feat_choices={...character.feat_choices,[feat]:{list,ability:choice.ability,cantrips,spell:choice.spell}};
 character.feat_spells={...character.feat_spells};
 for(const name of chosen)character.feat_spells[name]={feat,ability:choice.ability,level:name===choice.spell?1:0};
 character.known_spells=[...new Set([...(character.known_spells||[]),...chosen])];
 character.resources={...character.resources,[`magic_initiate_${list.toLowerCase()}`]:{current:1,max:1,label:`Magic Initiate (${list}): ${choice.spell}`,recovery:'Long Rest'}};
 return character;
}
function castFeatSpell(character,name,useSlot=false){
 const grant=character.feat_spells?.[name];if(!grant || !(character.feats||[]).includes(grant.feat))throw Error('This spell is not granted by an active feat');
 const choice=character.feat_choices[grant.feat];
 if(grant.level>0){
  if(useSlot){const slot=character.spell_slots?.['1'];if(!slot||slot.remaining<1)throw Error('No level 1 spell slots remain');slot.remaining--;}
  else{const resource=character.resources?.[`magic_initiate_${choice.list.toLowerCase()}`];if(!resource||resource.current<1)throw Error('Finish a Long Rest before using this free casting again');resource.current--;}
 }
 const modifier=Math.floor((Number(character.abilities?.[grant.ability]||10)-10)/2);
 return {attack_bonus:pb(character.level)+modifier,save_dc:8+pb(character.level)+modifier,ability:grant.ability};
}
module.exports={applyFeats,configureMagic,castFeatSpell,magicList};
