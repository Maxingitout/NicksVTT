import rawSpells from './data/spells.json';
export interface Spell { name: string; level: number; school: string; classes: string[]; castingTime: string; range: string; components: string; duration: string; attackType: string; damageDice: string[]; description: string; sourcePage: number; }
export const SPELLS = rawSpells as Spell[];
export const parseDice = (expression: string) => { const match = String(expression || '').match(/(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?/i); return match ? { count: Number(match[1]), sides: Number(match[2]), modifier: match[4] ? Number(match[4]) * (match[3] === '-' ? -1 : 1) : 0 } : null; };
export const characterClassAndLevel = (classLevel: string) => { const text = String(classLevel || '').trim(); const level = Number((text.match(/\d+/) || ['0'])[0]); const known = ['bard','cleric','druid','paladin','ranger','sorcerer','warlock','wizard']; const characterClass = known.find(name => text.toLowerCase().includes(name)) || ''; return { characterClass, level }; };
export const maximumSpellLevel = (characterClass: string, level: number) => { if (level < 1) return 0; if (characterClass === 'paladin' || characterClass === 'ranger') return Math.min(5, Math.ceil(level / 4)); if (characterClass === 'warlock') return Math.min(5, Math.ceil(level / 2)); return Math.min(9, Math.ceil(level / 2)); };
export const spellEligibility = (spell: Spell, classLevel: string) => { const info = characterClassAndLevel(classLevel); if (!info.characterClass || !info.level) return { allowed: false, reason: 'Set character class and level first.' }; const classAllowed = spell.classes.some(item => item.toLowerCase().replace(/[^a-z]/g, '').includes(info.characterClass)); if (!classAllowed) return { allowed: false, reason: `Not on the ${info.characterClass} spell list.` }; const maxLevel = maximumSpellLevel(info.characterClass, info.level); if (spell.level > maxLevel) return { allowed: false, reason: `Requires access to level ${spell.level} spells; current maximum is ${maxLevel}.` }; return { allowed: true, reason: '' }; };
export interface SpellSlot { max: number; remaining: number; }
export type SpellSlots = Record<string, SpellSlot>;
const FULL_CASTER_SLOTS: number[][] = [
  [], [2], [3], [4,2], [4,3], [4,3,2], [4,3,3], [4,3,3,1], [4,3,3,2], [4,3,3,3,1], [4,3,3,3,2],
  [4,3,3,3,2,1], [4,3,3,3,2,1], [4,3,3,3,2,1,1], [4,3,3,3,2,1,1], [4,3,3,3,2,1,1,1],
  [4,3,3,3,2,1,1,1], [4,3,3,3,2,1,1,1,1], [4,3,3,3,3,1,1,1,1], [4,3,3,3,3,2,1,1,1], [4,3,3,3,3,2,2,1,1]
];
export const defaultSpellSlots = (classLevel: string): SpellSlots => {
  const { characterClass, level } = characterClassAndLevel(classLevel); let row: number[] = [];
  if (['bard','cleric','druid','sorcerer','wizard'].includes(characterClass)) row = FULL_CASTER_SLOTS[Math.min(20, level)] || [];
  else if (['paladin','ranger'].includes(characterClass)) row = FULL_CASTER_SLOTS[Math.ceil(Math.min(20, level) / 2)] || [];
  else if (characterClass === 'warlock') { const pactLevel = Math.min(5, Math.ceil(level / 2)); row = Array(pactLevel).fill(0); row[pactLevel - 1] = level >= 17 ? 4 : level >= 11 ? 3 : level >= 2 ? 2 : 1; }
  return Object.fromEntries(Array.from({ length: 9 }, (_, index) => { const max = row[index] || 0; return [String(index + 1), { max, remaining: max }]; }));
};
