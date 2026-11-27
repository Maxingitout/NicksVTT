const FEAT_CATALOG = [
  ...['Druid', 'Cleric', 'Wizard'].map(list => ({ id: `magic-initiate-${list.toLowerCase()}`, name: `Magic Initiate (${list})`, category: 'Magic', description: `Learn two ${list} cantrips and one level 1 ${list} spell. The level 1 spell has one free casting per Long Rest.`, playerChoices: 'magic-initiate', effects: { spellcasting: true } })),
  { id:'actor', name:'Actor', category:'General', description:'Increase Charisma by 1; gain Advantage on Deception or Performance checks made while impersonating, plus mimicry.', abilityChoices:['cha'], effects:{ skillAdvantage:['Deception (impersonation)','Performance (impersonation)'], mimicry:true } },
  { id:'athlete', name:'Athlete', category:'General', description:'Increase Strength or Dexterity by 1; standing, climbing and jumping are improved.', abilityChoices:['str','dex'], effects:{ athleteMovement:true } },
  { id:'durable', name:'Durable', category:'General', description:'Increase Constitution by 1; improve the minimum healing from Hit Dice.', abilityChoices:['con'], effects:{ durableHitDice:true } },
  { id:'heavily-armored', name:'Heavily Armored', category:'General', description:'Increase Strength by 1 and gain heavy armor training.', abilityChoices:['str'], effects:{ armorTraining:['Heavy'] } },
  { id:'keen-mind', name:'Keen Mind', category:'General', description:'Increase Intelligence by 1 and gain exceptional recall and mental precision.', abilityChoices:['int'], effects:{ keenRecall:true } },
  { id:'lightly-armored', name:'Lightly Armored', category:'General', description:'Increase Strength or Dexterity by 1 and gain light armor and shield training.', abilityChoices:['str','dex'], effects:{ armorTraining:['Light','Shield'] } },
  { id:'observant', name:'Observant', category:'General', description:'Increase Intelligence or Wisdom by 1; improve passive awareness and lip reading.', abilityChoices:['int','wis'], effects:{ passiveAwarenessBonus:5, lipReading:true } },
  { id:'resilient', name:'Resilient', category:'General', description:'Increase one ability by 1 and gain proficiency in saving throws using it.', abilityChoices:['str','dex','con','int','wis','cha'], effects:{ resilientSave:true } },
  { id:'tavern-brawler', name:'Tavern Brawler', category:'Combat', description:'Increase Strength or Constitution by 1; improve unarmed strikes, improvised weapons and grappling.', abilityChoices:['str','con'], effects:{ tavernBrawler:true } },
  { id:'weapon-master', name:'Weapon Master', category:'Combat', description:'Increase Strength or Dexterity by 1 and gain additional weapon training.', abilityChoices:['str','dex'], effects:{ weaponTraining:true } },
  { id:'alert', name:'Alert', category:'Combat', description:'Add your proficiency bonus to initiative and allow initiative swapping with an ally.', effects:{ initiativeProficiency:true } },
  { id:'lucky', name:'Lucky', category:'General', description:'Gain Luck Points equal to your proficiency bonus, restored on a Long Rest.', effects:{ luckPoints:true } },
  { id:'mobile', name:'Mobile', category:'Combat', description:'Increase speed by 10 feet and move through melee more safely.', effects:{ speedBonus:10 } },
  { id:'sentinel', name:'Sentinel', category:'Combat', description:'Enhanced opportunity attacks can stop enemies and punish attacks against nearby allies.', effects:{ sentinelReactions:true } },
  { id:'tough', name:'Tough', category:'General', description:'Gain 2 maximum Hit Points per character level.', effects:{ hpPerLevel:2 } },
  { id:'war-caster', name:'War Caster', category:'Magic', description:'Gain improved concentration and the ability to cast a spell as an opportunity attack.', effects:{ concentrationAdvantage:true, reactionSpell:true } },
];

function publicCatalog() { return FEAT_CATALOG.map(feat => ({ ...feat })); }
function findFeat(value) {
  const needle = String(value || '').trim().toLowerCase();
  return FEAT_CATALOG.find(feat => feat.id === needle || feat.name.toLowerCase() === needle);
}

function applyCatalogEffects(character, feat, ability = null) {
  if (ability) character.abilities = { ...(character.abilities || {}), [ability]: Math.min(20, Number(character.abilities?.[ability] || 10) + 1) };
  character.feat_effects = { ...(character.feat_effects || {}), [feat.name]: feat.effects || {} };
  if (feat.effects?.armorTraining) character.armor_training = [...new Set([...(character.armor_training || []), ...feat.effects.armorTraining])];
  if (feat.effects?.resilientSave && ability) character.saving_throw_proficiencies = [...new Set([...(character.saving_throw_proficiencies || []), ability])];
}

function grantCatalogFeat(character, value) {
  const feat = findFeat(value);
  if (!feat) throw Error('Choose a feat from the VTT feat catalogue');
  const feats = Array.isArray(character.feats) ? character.feats.map(String) : [];
  if (feats.some(existing => existing.toLowerCase() === feat.name.toLowerCase())) throw Error(`${feat.name} is already on this character`);
  if (feats.length >= 20) throw Error('This character has reached the feat limit');
  character.feats = [...feats, feat.name];
  const pending = Boolean(feat.abilityChoices?.length || feat.playerChoices);
  character.feat_grants = { ...(character.feat_grants || {}), [feat.name]: { id:feat.id, status:pending?'pending':'complete', granted_at:Date.now() } };
  if (!pending) applyCatalogEffects(character, feat);
  return { character, feat };
}

function completeCatalogFeatChoice(character, value, choices = {}) {
  const feat = findFeat(value);
  if (!feat || !(character.feats || []).includes(feat.name)) throw Error('This character does not have that catalogue feat');
  const grant = character.feat_grants?.[feat.name];
  if (!grant || grant.status === 'complete') throw Error('This feat choice is not pending');
  if (feat.playerChoices === 'magic-initiate') return feat;
  const ability = String(choices.ability || '').toLowerCase();
  if (!feat.abilityChoices?.includes(ability)) throw Error(`Choose a valid ability for ${feat.name}`);
  applyCatalogEffects(character, feat, ability);
  character.feat_grants[feat.name] = { ...grant, ability, status:'complete', completed_at:Date.now() };
  return feat;
}

module.exports = { FEAT_CATALOG, publicCatalog, findFeat, grantCatalogFeat, completeCatalogFeatChoice };
