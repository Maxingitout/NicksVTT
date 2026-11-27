import { CLASSES, ClassName, SUBCLASSES, SUBCLASS_MILESTONES, featureDescription, featuresFor, subclassFeatures } from './levelUpRules';

export interface TraitFeature {id:string;name:string;className:ClassName;level:number;subclass?:string;description:string;aliases?:string[]}
const EXPANDED:Record<string,string>={
  '3rd-level spells':'Your class spellcasting progression now gives access to level 3 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '4th-level spells':'Your class spellcasting progression now gives access to level 4 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '5th-level spells':'Your class spellcasting progression now gives access to level 5 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '6th-level spells':'Your class spellcasting progression now gives access to level 6 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '7th-level spells':'Your class spellcasting progression now gives access to level 7 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '8th-level spells':'Your class spellcasting progression now gives access to level 8 spells when you have an appropriate spell slot and the spell is prepared or known.',
  '9th-level spells':'Your class spellcasting progression now gives access to level 9 spells when you have an appropriate spell slot and the spell is prepared or known.',
  'Action Surge (2)':'You can use Action Surge twice before a Short or Long Rest, but no more than once on a turn. Each use grants one additional action on your turn.',
  'Arcane Apotheosis':'While Innate Sorcery is active, you can apply one Metamagic option to each spell you cast without spending Sorcery Points. You cannot use the same Metamagic option more than once on a spell.',
  'Archdruid':'When Initiative is rolled and you have no Wild Shape uses, regain one use. You can also convert Wild Shape uses into spell slots and extend your longevity through primal magic.',
  'Aura of Courage':'You and allies in your Aura of Protection are immune to the Frightened condition while you are conscious. A frightened ally entering the aura has that condition suppressed there.',
  'Beast Spells':'While using Wild Shape, you can cast spells in Beast form except spells with a consumed or costly Material component, and you can provide their components in that form.',
  'Blindsense':'This legacy feature is represented by the 2024 Rogue feature Devious Strikes and later Slippery Mind improvements. If your campaign retains Blindsense, you detect hidden or invisible creatures at close range unless they successfully hide.',
  'Brutal Critical (1 die)':'This legacy feature is replaced in the 2024 Barbarian by Brutal Strike: forgo Reckless Attack Advantage on one Strength attack to deal extra damage and apply a tactical effect.',
  'Brutal Critical (2 dice)':'Your 2024 Brutal Strike improves, increasing its extra damage and expanding the tactical options available when you trade away Reckless Attack Advantage.',
  'Brutal Critical (3 dice)':'Your 2024 Brutal Strike reaches its strongest form, increasing the extra damage applied with your chosen Brutal Strike effect.',
  'Contact Patron':'You can cast Contact Other Plane to contact your patron without expending a spell slot and automatically succeed on the spell’s saving throw. Recharge on a Long Rest.',
  'Countercharm':'When you or a creature within 30 feet fails a save against Charmed or Frightened, use your Reaction to cause a reroll with Advantage; the new roll must be used.',
  'Danger Sense':'You have Advantage on Dexterity saving throws unless you have the Incapacitated condition.',
  'Deflect Missiles':'When an attack dealing Bludgeoning, Piercing, or Slashing damage hits you, use your Reaction to reduce its total damage by 1d10 plus Dexterity modifier and Monk level. If reduced to 0, spend 1 Focus Point to redirect the force; the new target makes a Dexterity save against two Martial Arts dice plus Dexterity modifier damage, taking half on success.',
  'Destroy Undead':'When an Undead fails its save against Turn Undead, it takes Radiant damage based on your Cleric level in addition to being Frightened and Incapacitated by the turning effect.',
  'Diamond Soul':'Known as Disciplined Survivor in 2024: you gain proficiency in every saving throw, and after failing a save you can spend 1 Focus Point to reroll it and use the new result.',
  'Divine Intervention':'As a Magic action, choose a Cleric spell of level 5 or lower that does not require a Reaction and ask your deity to produce its effect without a spell slot or Material components. Recharge on a Long Rest.',
  'Divine Intervention improvement':'Greater Divine Intervention lets you request Wish through Divine Intervention. After using it, you cannot use it again until finishing 2d4 Long Rests.',
  'Divine Strike/Potent Spellcasting':'Choose Blessed Strikes: once per turn, a weapon hit or cantrip damage roll deals an extra 1d8 Radiant or Necrotic damage. The option improves at higher Cleric level.',
  'Druidic':'You know Druidic and always have Speak with Animals prepared. Druidic can be used to leave hidden messages understood by creatures that know the language.',
  'Eldritch Master':'When you use Magical Cunning, regain all expended Pact Magic spell slots rather than only half of them.',
  'Elusive':'No attack roll can have Advantage against you while you are not Incapacitated.',
  'Empty Body':'Known as Superior Defense in 2024: as a Bonus Action, spend 3 Focus Points to gain resistance to all damage except Force for 1 minute or until Incapacitated.',
  'Extra Attack (2)':'When you take the Attack action, you can attack three times instead of once.',
  'Extra Attack (3)':'When you take the Attack action, you can attack four times instead of once.',
  'Fast Movement':'Your Speed increases while you are not wearing Heavy armor. The 2024 Barbarian folds improved movement into later class features and Instinctive Pounce.',
  'Feral Instinct':'You have Advantage on Initiative rolls. In 2024, Instinctive Pounce also lets you move up to half your Speed when entering Rage.',
  'Font of Inspiration':'You regain all expended Bardic Inspiration uses after a Short or Long Rest, and you can expend a spell slot to restore one use.',
  'Font of Magic':'You gain Sorcery Points, which return on a Long Rest. Spend them on Metamagic or convert them to spell slots; spell slots can also be converted into Sorcery Points.',
  'Indomitable':'After failing a saving throw, reroll it with a bonus equal to your Fighter level. You must use the new result. Uses return on a Long Rest.',
  'Indomitable (2)':'You can use Indomitable twice per Long Rest, rerolling a failed save with a bonus equal to your Fighter level.',
  'Indomitable (3)':'You can use Indomitable three times per Long Rest, rerolling a failed save with a bonus equal to your Fighter level.',
  'Indomitable Might':'If a Strength check or saving throw total is lower than your Strength score, use the score as the total instead.',
  'Innate Sorcery':'As a Bonus Action, unleash magic for 1 minute: your Sorcerer spell save DC increases by 1 and your Sorcerer spell attack rolls have Advantage. Uses return on a Long Rest.',
  'Ki':'Called Focus Points in 2024. Spend points on Monk abilities such as Flurry of Blows, Patient Defense, and Step of the Wind; all points return after a Short or Long Rest.',
  'Ki-Empowered Strikes':'Known as Empowered Strikes in 2024: your Unarmed Strikes can deal Force damage instead of their normal damage type.',
  'Magical Cunning':'Once per Long Rest, perform a one-minute rite to regain expended Pact Magic spell slots, up to half your maximum rounded up.',
  'Magical Secrets':'Whenever your number of prepared Bard spells increases, you may choose the new spell from the Bard, Cleric, Druid, or Wizard list; it counts as a Bard spell for you.',
  'Martial Arts':'While unarmored and without a Shield, use Dexterity for attacks and damage with Unarmed Strikes and Monk weapons, use your Martial Arts die for their damage, and make an Unarmed Strike as a Bonus Action after attacking.',
  'Memorize Spell':'After a Short Rest, replace one prepared Wizard spell with another eligible spell from your spellbook.',
  'Mystic Arcanum (level 6 spell)':'Choose one level 6 Warlock spell as an arcanum. Cast it once without a spell slot, regaining the use on a Long Rest.',
  'Mystic Arcanum (level 7 spell)':'Choose one level 7 Warlock spell as an arcanum. Cast it once without a spell slot, regaining the use on a Long Rest.',
  'Mystic Arcanum (level 8 spell)':'Choose one level 8 Warlock spell as an arcanum. Cast it once without a spell slot, regaining the use on a Long Rest.',
  'Mystic Arcanum (level 9 spell)':'Choose one level 9 Warlock spell as an arcanum. Cast it once without a spell slot, regaining the use on a Long Rest.',
  'Pact Magic':'Your Warlock spell slots share one level and return after a Short or Long Rest. You cast prepared Warlock spells by expending one of these slots at its current slot level.',
  'Perfect Self':'Known as Body and Mind in 2024: increase Dexterity and Wisdom by 4, to a maximum of 25.',
  'Persistent Rage':'Once per Long Rest, when reduced to 0 Hit Points while raging but not killed outright, you can drop to a number of Hit Points equal to twice your Barbarian level instead.',
  'Primal Champion':'Known as Primal Champion in legacy rules and replaced by the 2024 Epic Boon progression; legacy campaigns increase Strength and Constitution by 4 to a maximum of 24.',
  'Primal Path':'Choose a Barbarian subclass at level 3. Its features are listed separately under the selected Path in this reference.',
  'Purity of Body':'Known as Self-Restoration and later Disciplined Survivor in 2024: end Charmed, Frightened, or Poisoned on yourself at the end of your turn, with stronger resilience at later levels.',
  'Reckless Attack':'When making your first Strength-based attack on your turn, choose to gain Advantage on Strength attacks until your next turn; attacks against you also have Advantage during that time.',
  'Relentless Rage':'While raging, when damage would reduce you to 0 Hit Points, make a Constitution save to remain at 1 Hit Point. The DC rises after each success and resets after a rest.',
  'Reliable Talent':'Whenever a proficient skill or tool check rolls 9 or lower on the d20, treat the roll as 10.',
  'Ritual Adept':'You can cast any Ritual-tagged Wizard spell in your spellbook as a ritual without preparing it.',
  'Scholar':'Choose Arcana, History, Investigation, Medicine, Nature, or Religion in which you are proficient; you gain Expertise in that skill.',
  'Signature Spells':'Choose two level 3 Wizard spells in your spellbook. They are always prepared and each can be cast once at level 3 without a slot per Short or Long Rest.',
  'Slippery Mind':'Gain proficiency in Wisdom and Charisma saving throws.',
  'Slow Fall':'When you fall, use your Reaction to reduce the falling damage by five times your Monk level.',
  'Song of Rest':'Legacy Bard feature: during a Short Rest, allies spending Hit Dice regain extra Hit Points. The 2024 Bard replaces this progression with expanded Expertise and Magical Secrets.',
  'Song of Rest improvement':'The legacy Song of Rest healing die increases. This feature is not part of the 2024 Bard progression.',
  'Sorcerous Restoration':'After a Short Rest, recover Sorcery Points equal to half your Sorcerer level, rounded down. This can be used once per Long Rest.',
  'Sorcery Incarnate':'While Innate Sorcery is active, you can apply up to two different Metamagic options to each spell, and you can activate Innate Sorcery by spending Sorcery Points if no uses remain.',
  'Spell Mastery':'Choose one level 1 and one level 2 Wizard spell in your spellbook with a one-action casting time. They are always prepared and can be cast at their lowest level without slots.',
  'Stillness of Mind':'Known as Self-Restoration in 2024: at the end of your turn, automatically end Charmed, Frightened, or Poisoned on yourself.',
  'Stroke of Luck':'When you fail a d20 Test, turn the roll into a 20. Recharge on a Short or Long Rest.',
  'Superior Inspiration':'Known as Superior Inspiration in legacy rules; when Initiative is rolled with no Bardic Inspiration uses, regain one. In 2024 this recovery arrives through later Bardic Inspiration improvements.',
  'Thieves’ Cant':'You know Thieves’ Cant and one additional language. The cant conveys hidden messages through coded speech, signs, and symbols.',
  'Timeless Body':'Legacy Monk/Druid longevity feature. In 2024, comparable benefits appear in class-specific high-level features rather than using this shared name.',
  'Tongue of Sun and Moon':'Legacy Monk feature: understand all spoken languages and be understood by creatures that know a language. It is not part of the 2024 Monk progression.',
  'Unarmored Movement':'While not wearing armor or wielding a Shield, your Speed increases by the amount shown in the Monk table.',
  'Unarmored Movement improvement':'Your unarmored movement improves; in 2024, Acrobatic Movement also lets you move along vertical surfaces and across liquids during your turn without falling.',
  'Uncanny Dodge':'When an attacker you can see hits you, use your Reaction to halve the attack’s damage against you.',
  'Wild Shape improvement':'Your Wild Shape gains more uses and stronger forms according to Druid level; 2024 Wild Resurgence also lets you exchange spell slots and Wild Shape uses.',
  '—':'No new named class feature is granted at this level beyond normal progression such as spell slots or proficiency bonus.'
};
const handbookDescription=(name:string,className:ClassName,level:number)=>EXPANDED[name]
  ||(/^Cantrips \((\d+)\)$/.test(name)?`You know ${name.match(/\d+/)?.[0]} cantrips from the ${className} spell list. Cantrips use your ${className} spellcasting ability and do not expend spell slots.`:'')
  ||(/^Spellbook Spells Gained \((\d+)\)$/.test(name)?`Add ${name.match(/\d+/)?.[0]} Wizard spells to your spellbook without cost when you gain this level; each must be a spell level you can prepare.`:'')
  ||(/^Eldritch Invocations \((\d+)\)$/.test(name)?`You know ${name.match(/\d+/)?.[0]} Eldritch Invocations. When gaining a Warlock level, you may replace eligible choices as allowed by the invocation rules.`:'')
  ||(/^Pact Magic \((\d+) level (\d+) slots?\)$/.test(name)?`You have ${name.match(/\d+/)?.[0]} Pact Magic slot or slots, each cast at level ${name.match(/\d+/g)?.[1]}. All expended Pact Magic slots return after a Short or Long Rest.`:'')
  ||featureDescription(name,className,level);

const baseFeatures=CLASSES.flatMap(className=>
  Array.from({length:20},(_,index)=>index+1).flatMap(level=>
      featuresFor(className,level).map(name=>({id:`${className}-${level}-${name}`,name:name==='Deflect Missiles'?'Deflect Attacks':name,className,level,description:handbookDescription(name,className,level),aliases:name==='Deflect Missiles'||name==='Deflect Attacks'?['Deflect Missiles']:[]}))
  )
);
const subclassEntries=CLASSES.flatMap(className=>
  SUBCLASSES[className].flatMap(subclass=>
    SUBCLASS_MILESTONES[className].flatMap(level=>
      subclassFeatures(className,subclass,level).map(feature=>({id:`${className}-${subclass}-${level}-${feature.name}`,name:feature.name,className,subclass,level,description:feature.description}))
    )
  )
);

export const TRAIT_FEATURES:TraitFeature[]=[...baseFeatures,...subclassEntries].filter((feature,index,all)=>all.findIndex(item=>item.id===feature.id)===index);
