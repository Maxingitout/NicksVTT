// Mechanical additions complement the descriptive 2024 catalogue. Selections
// made when using an ability (targets, Wild Shape, etc.) remain on its rule card.
const catalog = require('./assets/subclass-catalog.json');
const spells = require('./assets/spells.json');
const skills = ['Acrobatics','Animal Handling','Arcana','Athletics','Deception','History','Insight','Intimidation','Investigation','Medicine','Nature','Perception','Performance','Persuasion','Religion','Sleight of Hand','Stealth','Survival'];
const tools = ['Alchemist’s Supplies','Brewer’s Supplies','Calligrapher’s Supplies','Carpenter’s Tools','Cartographer’s Tools','Cobbler’s Tools','Cook’s Utensils','Glassblower’s Tools','Jeweler’s Tools','Leatherworker’s Tools','Mason’s Tools','Painter’s Supplies','Potter’s Tools','Smith’s Tools','Tinker’s Tools','Weaver’s Tools','Woodcarver’s Tools'];
const maneuvers = ['Ambush','Bait and Switch','Commander’s Strike','Commanding Presence','Disarming Attack','Distracting Strike','Evasive Footwork','Feinting Attack','Goading Attack','Lunging Attack','Maneuvering Attack','Menacing Attack','Parry','Precision Attack','Pushing Attack','Rally','Riposte','Sweeping Attack','Tactical Assessment','Trip Attack'];
const damage = ['Acid','Bludgeoning','Cold','Fire','Lightning','Necrotic','Piercing','Poison','Psychic','Radiant','Slashing','Thunder'];
const tables = {
 'Life Domain':{3:['Aid','Bless','Cure Wounds','Lesser Restoration'],5:['Mass Healing Word','Revivify'],7:['Aura of Life','Death Ward'],9:['Greater Restoration','Mass Cure Wounds']},
 'Light Domain':{3:['Burning Hands','Faerie Fire','Scorching Ray','See Invisibility'],5:['Daylight','Fireball'],7:['Arcane Eye','Wall of Fire'],9:['Flame Strike','Scrying']},
 'Trickery Domain':{3:['Charm Person','Disguise Self','Invisibility','Pass without Trace'],5:['Hypnotic Pattern','Nondetection'],7:['Confusion','Dimension Door'],9:['Dominate Person','Modify Memory']},
 'War Domain':{3:['Guiding Bolt','Magic Weapon','Shield of Faith','Spiritual Weapon'],5:['Crusader’s Mantle','Spirit Guardians'],7:['Fire Shield','Freedom of Movement'],9:['Hold Monster','Steel Wind Strike']},
 'Circle of the Moon':{3:['Cure Wounds','Moonbeam','Starry Wisp'],5:['Conjure Animals'],7:['Fount of Moonlight'],9:['Mass Cure Wounds']},
 'Circle of the Sea':{3:['Fog Cloud','Gust of Wind','Ray of Frost','Shatter','Thunderwave'],5:['Lightning Bolt','Water Breathing'],7:['Control Water','Ice Storm'],9:['Conjure Elemental','Hold Monster']},
 'Land: Arid':{3:['Blur','Burning Hands','Fire Bolt'],5:['Fireball'],7:['Blight'],9:['Wall of Stone']},
 'Land: Polar':{3:['Fog Cloud','Hold Person','Ray of Frost'],5:['Sleet Storm'],7:['Ice Storm'],9:['Cone of Cold']},
 'Land: Temperate':{3:['Misty Step','Shocking Grasp','Sleep'],5:['Lightning Bolt'],7:['Freedom of Movement'],9:['Tree Stride']},
 'Land: Tropical':{3:['Acid Splash','Ray of Sickness','Web'],5:['Stinking Cloud'],7:['Polymorph'],9:['Insect Plague']},
 'Oath of the Ancients':{3:['Ensnaring Strike','Speak with Animals'],5:['Misty Step','Moonbeam'],9:['Plant Growth','Protection from Energy'],13:['Ice Storm','Stoneskin'],17:['Commune with Nature','Tree Stride']},
 'Oath of Devotion':{3:['Protection from Evil and Good','Shield of Faith'],5:['Aid','Zone of Truth'],9:['Beacon of Hope','Dispel Magic'],13:['Freedom of Movement','Guardian of Faith'],17:['Commune','Flame Strike']},
 'Oath of Glory':{3:['Guiding Bolt','Heroism'],5:['Enhance Ability','Magic Weapon'],9:['Haste','Protection from Energy'],13:['Compulsion','Freedom of Movement'],17:['Legend Lore','Yolande’s Regal Presence']},
 'Oath of Vengeance':{3:['Bane','Hunter’s Mark'],5:['Hold Person','Misty Step'],9:['Haste','Protection from Energy'],13:['Banishment','Dimension Door'],17:['Hold Monster','Scrying']},
 'Fey Wanderer':{3:['Charm Person'],5:['Misty Step'],9:['Summon Fey'],13:['Dimension Door'],17:['Mislead']},
 'Gloom Stalker':{3:['Disguise Self'],5:['Rope Trick'],9:['Fear'],13:['Greater Invisibility'],17:['Seeming']},
 'Aberrant Sorcery':{3:['Arms of Hadar','Calm Emotions','Detect Thoughts','Dissonant Whispers','Mind Sliver'],5:['Hunger of Hadar','Sending'],7:['Evard’s Black Tentacles','Summon Aberration'],9:['Rary’s Telepathic Bond','Telekinesis']},
 'Clockwork Sorcery':{3:['Aid','Alarm','Lesser Restoration','Protection from Evil and Good'],5:['Dispel Magic','Protection from Energy'],7:['Freedom of Movement','Summon Construct'],9:['Greater Restoration','Wall of Force']},
 'Draconic Sorcery':{3:['Alter Self','Chromatic Orb','Command','Dragon’s Breath'],5:['Fear','Fly'],7:['Arcane Eye','Charm Monster'],9:['Legend Lore','Summon Dragon']},
 'Archfey Patron':{3:['Calm Emotions','Faerie Fire','Misty Step','Phantasmal Force','Sleep'],5:['Blink','Plant Growth'],7:['Dominate Beast','Greater Invisibility'],9:['Dominate Person','Seeming']},
 'Celestial Patron':{3:['Aid','Cure Wounds','Guiding Bolt','Lesser Restoration','Light','Sacred Flame'],5:['Daylight','Revivify'],7:['Guardian of Faith','Wall of Fire'],9:['Greater Restoration','Summon Celestial']},
 'Fiend Patron':{3:['Burning Hands','Command','Scorching Ray','Suggestion'],5:['Fireball','Stinking Cloud'],7:['Fire Shield','Wall of Fire'],9:['Geas','Insect Plague']},
 'Great Old One Patron':{3:['Detect Thoughts','Dissonant Whispers','Phantasmal Force','Tasha’s Hideous Laughter'],5:['Clairvoyance','Hunger of Hadar'],7:['Confusion','Summon Aberration'],9:['Modify Memory','Telekinesis'],10:['Hex']},
 'Path of the Wild Heart':{3:['Beast Sense','Speak with Animals'],10:['Commune with Nature']},
 'College of Glamour':{3:['Charm Person','Mirror Image'],6:['Command']},
 'Circle of the Stars':{3:['Guidance','Guiding Bolt']},
 'Warrior of Shadow':{3:['Darkness','Minor Illusion']},
 'Warrior of the Elements':{3:['Elementalism']},
 Abjurer:{10:['Counterspell','Dispel Magic']},
 Diviner:{10:['See Invisibility']},
 Illusionist:{3:['Minor Illusion'],6:['Summon Beast','Summon Fey']},
 'Arcane Trickster':{3:['Mage Hand']},
};
const canonical = name => spells.find(s=>s.name.replace(/[’']/g,"'").toLowerCase()===name.replace(/[’']/g,"'").toLowerCase())?.name || name;
const skillKey = name => name.toLowerCase().replaceAll(' ','_');
function benefits(character, className, subclass, choices={}) {
 const level = Number(character.class_levels?.[className] ?? (character.character_class===className?character.level:0));
 if(!catalog.classes[className]?.[subclass] || !Number.isInteger(level) || level<3 || level>20) throw Error('Choose a valid class and subclass at class level 3 or higher');
 const source={kind:'subclass',version:1,class_name:className,subclass};
 const features=Object.entries(catalog.classes[className][subclass]).filter(([n])=>Number(n)<=level).flatMap(([n,items])=>items.map((item,index)=>({...item,level:Number(n),id:`${n}:${index}`,source})));
 const out={source,level,features,spells:[],resources:[],proficiencies:[],bonuses:[],choices:{},requirements:[],notes:[]};
 const mod=ability=>Math.floor((Number(character.abilities?.[ability]??10)-10)/2);
 const uses=ability=>Math.max(1,mod(ability));
 const ability={Barbarian:'wis',Bard:'cha',Cleric:'wis',Druid:'wis',Fighter:'int',Monk:'wis',Paladin:'cha',Ranger:'wis',Rogue:'int',Sorcerer:'cha',Warlock:'cha',Wizard:'int'}[className];
 const addSpells=(names,feature='Subclass spells',mode='always-prepared')=>names.forEach(name=>{const value=canonical(name);if(!out.spells.some(s=>s.name===value))out.spells.push({name:value,feature,mode,ability,source});});
 const res=(id,label,max,die='',recovery='Long Rest')=>out.resources.push({key:`subclass:${className}:${id}`,label,max:Math.max(1,max),current:Math.max(1,max),die,recovery,source});
 const bonus=(kind,value,condition='')=>out.bonuses.push({kind,value,condition,source});
 const prof=(kind,name)=>out.proficiencies.push({kind,name,source});
 const choose=(id,label,count,options,kind='option')=>{
   const req={id,label,count,options:[...new Set(options)],kind};out.requirements.push(req);
   const values=Array.isArray(choices[id])?choices[id]:[];
   out.choices[id]=values;
   if(kind==='spell')addSpells(values.filter(v=>req.options.includes(v)),label,'selected');
   if(kind==='skill'||kind==='tool')values.filter(v=>req.options.includes(v)).forEach(v=>prof(kind,v));
   return values[0];
 };
 const spellOptions=(classes,min,max,school)=>spells.filter(s=>classes.some(c=>s.classes.includes(c))&&s.level>=min&&s.level<=max&&(!school||s.school.toLowerCase()===school.toLowerCase())).map(s=>s.name);
 const maxSpell=Math.min(9,Math.ceil(level/2));
 const table=t=>Object.entries(t||{}).filter(([n])=>Number(n)<=level).forEach(([,names])=>addSpells(names));
 table(tables[subclass]);
 switch(subclass){
 case 'Path of the Berserker':if(level>=14)res('presence','Intimidating Presence',1);break;
 case 'Path of the Wild Heart':if(level>=6){const aspect=choose('aspect','Aspect of the Wilds (change after a Long Rest)',1,['Owl','Panther','Salmon']);if(aspect)bonus({Owl:'darkvision',Panther:'climb_speed',Salmon:'swim_speed'}[aspect],aspect==='Owl'?60:'Speed');}break;
 case 'Path of the Zealot':res('healing','Warrior of the Gods',level>=17?7:level>=12?6:level>=6?5:4,'d12');if(level>=10)res('presence','Zealous Presence',1);if(level>=14)res('gods','Rage of the Gods',1);break;
 case 'College of Glamour':res('beguiling','Beguiling Magic',1);if(level>=6)res('majesty','Mantle of Majesty',1);if(level>=14)res('unbreakable','Unbreakable Majesty',1,'','Short or Long Rest');break;
 case 'College of Lore':choose('skills','Bonus Proficiencies',3,skills,'skill');if(level>=6)choose('discoveries','Magical Discoveries',2,spellOptions(['Cleric','Druid','Wizard'],0,maxSpell),'spell');break;
 case 'College of Valor':['Medium Armor','Shields','Martial Weapons'].forEach(v=>prof('training',v));break;
 case 'College of Dance':bonus('ac_formula','10 + Dexterity modifier + Charisma modifier','Unarmored, no Shield');break;
 case 'Light Domain':res('flare','Warding Flare',uses('wis'),'',level>=6?'Short or Long Rest':'Long Rest');if(level>=17)res('corona','Corona of Light',uses('wis'));break;
 case 'War Domain':res('priest','War Priest',uses('wis'),'','Short or Long Rest');if(level>=17)bonus('resistance',['Bludgeoning','Piercing','Slashing']);break;
 case 'Circle of the Land':{const land=choose('land','Circle land (change after a Long Rest)',1,['Arid','Polar','Temperate','Tropical']);table(tables['Land: '+land]);if(level>=6){res('free_spell','Natural Recovery: free Circle spell',1);res('recovery','Natural Recovery: slot recovery',1);}if(level>=10){bonus('immunity',['Poisoned']);bonus('resistance',[{Arid:'Fire',Polar:'Cold',Temperate:'Lightning',Tropical:'Poison'}[land]].filter(Boolean));}break;}
 case 'Circle of the Moon':if(level>=10)res('step','Moonlight Step',uses('wis'));break;
 case 'Circle of the Sea':if(level>=6)bonus('swim_speed','Speed');break;
 case 'Circle of the Stars':choose('map','Star Map form',1,['Constellation scroll','Perforated stone tablet','Tooled owlbear hide','Maps in an ebony cover','Engraved crystal','Etched glass disk']);res('guiding','Star Map: Guiding Bolt',uses('wis'));if(level>=6)res('omen','Cosmic Omen',uses('wis'),'d6');break;
 case 'Battle Master':choose('maneuvers','Maneuvers',level>=15?9:level>=10?7:level>=7?5:3,maneuvers);choose('tool','Student of War: Artisan’s Tool',1,tools,'tool');choose('skill','Student of War: skill',1,['Acrobatics','Animal Handling','Athletics','History','Insight','Intimidation','Perception','Persuasion','Survival'],'skill');res('superiority','Superiority Dice',level>=15?6:level>=7?5:4,'d'+(level>=18?12:level>=10?10:8),'Short or Long Rest');if(level>=7)res('enemy','Know Your Enemy',1);break;
 case 'Champion':if(level>=7)choose('style','Additional Fighting Style',1,['Archery','Blind Fighting','Defense','Dueling','Great Weapon Fighting','Interception','Protection','Thrown Weapon Fighting','Two-Weapon Fighting','Unarmed Fighting'].filter(v=>!(character.class_choices?.fighting_styles||[]).some(x=>x.endsWith(': '+v))));bonus('initiative_advantage',true);bonus('athletics_advantage',true);bonus('critical_range',level>=15?18:19);break;
 case 'Eldritch Knight':case 'Arcane Trickster':{const row=catalog.thirdCaster[level];choose('cantrips','Wizard cantrips',row.cantrips,spellOptions(['Wizard'],0,0).filter(s=>subclass!=='Arcane Trickster'||s!=='Mage Hand'),'spell');choose('prepared','Prepared Wizard spells',row.prepared,spellOptions(['Wizard'],1,row.slots.length),'spell');bonus('spellcasting_ability','int');if(subclass==='Arcane Trickster'&&level>=17)res('thief','Spell Thief',1);break;}
 case 'Psi Warrior':case 'Soulknife':res('psionic','Psionic Energy Dice',level>=17?12:level>=13?10:level>=9?8:level>=5?6:4,'d'+(level>=17?12:level>=11?10:level>=5?8:6),'One on Short Rest; all on Long Rest');if(subclass==='Psi Warrior'){res('movement','Telekinetic Movement',1,'','Short or Long Rest');if(level>=7)res('leap','Psi-Powered Leap',1,'','Short or Long Rest');if(level>=15)res('bulwark','Bulwark of Force',1);if(level>=18){addSpells(['Telekinesis'],'Telekinetic Master','feature-only');res('master','Telekinetic Master',1);}}else{res('whispers','Psychic Whispers: free use',1);if(level>=13)res('veil','Psychic Veil',1);if(level>=17)res('rend','Rend Mind',1);}break;
 case 'Warrior of Mercy':prof('skill','Insight');prof('skill','Medicine');prof('tool','Herbalism Kit');if(level>=11)res('flurry','Flurry of Healing and Harm',uses('wis'));if(level>=17)res('life','Hand of Ultimate Mercy',1);break;
 case 'Warrior of the Open Hand':if(level>=6)res('wholeness','Wholeness of Body',uses('wis'));break;
 case 'Oath of the Ancients':if(level>=7)bonus('resistance',['Necrotic','Psychic','Radiant'],'Within Aura of Protection');if(level>=15)res('sentinel','Undying Sentinel',1);if(level>=20)res('champion','Elder Champion',1);break;
 case 'Oath of Devotion':if(level>=20)res('nimbus','Holy Nimbus',1);break;
 case 'Oath of Glory':if(level>=7)bonus('speed',10);if(level>=15)res('defense','Glorious Defense',uses('cha'));if(level>=20)res('legend','Living Legend',1);break;
 case 'Oath of Vengeance':if(level>=20)res('angel','Avenging Angel',1);break;
 case 'Beast Master':{const beast=choose('companion','Primal Companion (change after a Long Rest)',1,['Beast of the Land','Beast of the Sea','Beast of the Sky']);choose('appearance','Animal appearance appropriate to the companion (change after a Long Rest)',1,[],'text');if(beast!=='Beast of the Sky')choose('beast_damage','Beast’s Strike damage (change after a Long Rest)',1,beast==='Beast of the Sea'?['Bludgeoning','Piercing']:['Bludgeoning','Piercing','Slashing']);bonus('companion',{form:beast,hp:beast==='Beast of the Sky'?4+4*level:5+5*level,ac:13+mod('wis'),attack:2+Math.floor(Math.max(0,Number(character.level)-1)/4)+mod('wis')});break;}
 case 'Fey Wanderer':choose('gift','Feywild Gift',1,['Illusory butterflies','Flowers in your hair','Comforting spice scent','Dancing shadow','Horns or antlers','Changing skin and hair colors']);choose('skill','Otherworldly Glamour: skill',1,['Deception','Performance','Persuasion'],'skill');bonus('charisma_checks',Math.max(1,mod('wis')));if(level>=11)res('summon','Fey Reinforcements: Summon Fey',1);if(level>=15)res('step','Misty Wanderer',uses('wis'));break;
 case 'Gloom Stalker':res('strike','Dread Ambusher: Dreadful Strike',uses('wis'));bonus('initiative',mod('wis'));bonus('darkvision',60);if(level>=7){const hasWis=Array.isArray(character.saving_throw_proficiencies)?character.saving_throw_proficiencies.includes('wis'):!!character.saving_throw_proficiencies?.wis;if(hasWis){const ability=choose('iron_mind','Iron Mind saving throw proficiency',1,['Intelligence','Charisma']);if(ability)prof('saving_throw',ability);}else prof('saving_throw','Wisdom');}break;
 case 'Hunter':choose('prey','Hunter’s Prey (change after a Short or Long Rest)',1,['Colossus Slayer','Horde Breaker']);if(level>=7)choose('tactics','Defensive Tactics (change after a Short or Long Rest)',1,['Escape the Horde','Multiattack Defense']);break;
 case 'Assassin':prof('tool','Disguise Kit');prof('tool','Poisoner’s Kit');bonus('equipment',['Disguise Kit','Poisoner’s Kit']);bonus('initiative_advantage',true);break;
 case 'Thief':bonus('climb_speed','Speed');if(level>=13)bonus('attunement_limit',4);break;
 case 'Aberrant Sorcery':if(level>=6)bonus('resistance',['Psychic']);if(level>=18)res('implosion','Warping Implosion',1);break;
 case 'Clockwork Sorcery':choose('manifestation','Manifestation of Order',1,['Spectral cogwheels','Clock hands in eyes','Brassy skin','Floating equations','Clockwork focus','Audible ticking']);res('balance','Restore Balance',uses('cha'));if(level>=14)res('order','Trance of Order',1);if(level>=18)res('cavalcade','Clockwork Cavalcade',1);break;
 case 'Draconic Sorcery':bonus('hp',level);bonus('ac_formula','10 + Dexterity modifier + Charisma modifier','Unarmored');if(level>=6){const type=choose('affinity','Elemental Affinity',1,['Acid','Cold','Fire','Lightning','Poison']);if(type)bonus('resistance',[type]);}if(level>=14)res('wings','Dragon Wings',1);if(level>=18)res('companion','Dragon Companion: Summon Dragon',1);break;
 case 'Wild Magic Sorcery':res('chaos','Tides of Chaos',1);if(level>=18)res('tamed','Tamed Surge',1);break;
 case 'Archfey Patron':res('steps','Steps of the Fey: Misty Step',uses('cha'));if(level>=10)res('defenses','Beguiling Defenses',1);break;
 case 'Celestial Patron':res('healing','Healing Light',level+1,'d6');if(level>=6)bonus('resistance',['Radiant']);if(level>=14)res('vengeance','Searing Vengeance',1);break;
 case 'Fiend Patron':if(level>=6)res('luck','Dark One’s Own Luck',uses('cha'),'d10');if(level>=10){const type=choose('resilience','Fiendish Resilience (change after a Short or Long Rest)',1,damage);if(type)bonus('resistance',[type]);}if(level>=14)res('hell','Hurl Through Hell',1);break;
 case 'Great Old One Patron':if(level>=6)res('combatant','Clairvoyant Combatant',1,'','Short or Long Rest');if(level>=10)bonus('resistance',['Psychic']);break;
 case 'Abjurer':res('ward','Arcane Ward Hit Points',2*level+mod('int'),'','Long Rest; restore through Abjuration');break;
 case 'Diviner':res('portent','Portent dice',level>=14?3:2,'d20');if(level>=10){res('eye','The Third Eye',1,'','Short or Long Rest');out.spells=out.spells.filter(s=>s.name!=='See Invisibility');}break;
 case 'Evoker':if(level>=14)res('overchannel','Overchannel: safe use',1);break;
 case 'Illusionist':{const owners=character.spell_sources?.['Minor Illusion'];const prior=character.subclass_effects?.Wizard;const extra=prior?.source.subclass==='Illusionist'?prior.requirements.some(r=>r.id==='replacement_cantrip'):(owners?owners.some(id=>id!=='subclass:Wizard:Illusionist'):(character.known_spells||[]).includes('Minor Illusion'));if(extra)choose('replacement_cantrip','Improved Illusions: replacement Wizard cantrip',1,spellOptions(['Wizard'],0,0).filter(n=>n!=='Minor Illusion'),'spell');if(level>=6){res('beast','Phantasmal Creatures: Summon Beast',1);res('fey','Phantasmal Creatures: Summon Fey',1);}if(level>=10)res('self','Illusory Self',1,'','Short or Long Rest');break;}
 }
 if(className==='Wizard'){
   const school={Abjurer:'Abjuration',Diviner:'Divination',Evoker:'Evocation',Illusionist:'Illusion'}[subclass];
   choose('savant_initial',school+' Savant: two level 1–2 spells',2,spellOptions(['Wizard'],1,2,school),'spell');
   for(let n=3;n<=maxSpell;n++)choose('savant_'+n,school+' Savant: spell gained at spell-slot level '+n,1,spellOptions(['Wizard'],1,n,school),'spell');
   out.spells.filter(s=>s.mode==='selected'&&s.feature.includes('Savant')).forEach(s=>s.mode='spellbook');
 }
 const free={
   'College of Glamour':{Command:'majesty'},'Circle of the Stars':{'Guiding Bolt':'guiding'},
   'Fey Wanderer':{'Summon Fey':'summon','Misty Step':'step'},'Archfey Patron':{'Misty Step':'steps'},
   'Draconic Sorcery':{'Summon Dragon':'companion'},Diviner:{'See Invisibility':'eye'},
   Illusionist:{'Summon Beast':'beast','Summon Fey':'fey'},'Psi Warrior':{Telekinesis:'master'}
 }[subclass]||{};
 for(const spell of out.spells){
   const key=`subclass:${className}:${free[spell.name]}`;
   if(out.resources.some(r=>r.key===key))spell.free_resource=key;
   if(subclass==='Path of the Wild Heart')spell.mode='ritual-only';
   if(subclass==='Warrior of Shadow'&&spell.name==='Darkness'){spell.mode='feature-only';spell.cost={resource:'focus_points',amount:1};}
 }
 return out;
}
function validateChoices(effect){
 const usedSpells=new Set();
 for(const req of effect.requirements){const values=effect.choices[req.id];if(!Array.isArray(values)||values.length!==req.count||new Set(values).size!==values.length||values.some(v=>req.kind==='text'?typeof v!=='string'||!v.trim()||v.length>120:!req.options.includes(v)))throw Error(`Complete ${req.label}: choose ${req.count} different eligible option(s)`);if(req.kind==='spell')for(const v of values){if(usedSpells.has(v))throw Error('A spell cannot fill two subclass choices: '+v);usedSpells.add(v);}}
}
module.exports={benefits,validateChoices,catalog,tables,canonical,skillKey};
