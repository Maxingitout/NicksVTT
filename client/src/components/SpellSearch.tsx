import React, { useMemo, useState } from 'react';
import { CharacterData } from './CharacterPanel';
import { parseDice, SPELLS, Spell, spellEligibility } from '../spellCatalog';
interface Props { character: CharacterData | null; onLearn: (spell: Spell) => void; onRoll: (label: string, sides: number, modifier: number, count?: number) => void; onCast: (spell: Spell, rollAttack?: boolean) => void; }
const SpellSearch: React.FC<Props> = ({ character, onLearn, onRoll, onCast }) => {
  const [query, setQuery] = useState(''); const [selected, setSelected] = useState<Spell | null>(null);
  const filtered = useMemo(() => { const needle = query.toLowerCase().replace(/[^a-z0-9]/g, ''); return needle.length < 2 ? [] : SPELLS.filter(spell => `${spell.name} ${spell.level} ${spell.school} ${spell.classes.join(' ')}`.toLowerCase().replace(/[^a-z0-9]/g, '').includes(needle)).slice(0, 20); }, [query]);
  const eligibility = selected && character ? spellEligibility(selected, character.class_level) : { allowed: false, reason: 'Load a character first.' };
  const damage = selected?.damageDice?.[0] ? parseDice(selected.damageDice[0]) : null;
  const learned = Boolean(selected && character?.known_spells.includes(selected.name));
  return <section className="folio" style={{ height: '100%', padding: '0.75rem', boxSizing: 'border-box', overflowY: 'auto' }}>
    <h3 style={{ margin: '0 0 0.5rem' }}>Quick Spell Search</h3><input value={query} onChange={e => { setQuery(e.target.value); setSelected(null); }} placeholder="Search all 391 spells..." style={{ width: '100%', boxSizing: 'border-box', padding: '0.45rem' }} />
    {!query.trim() && <small style={{ display: 'block', color: '#aaa', marginTop: 8 }}>Type at least two letters. Results stay hidden until you search.</small>}
    {!selected && filtered.map(spell => <button key={spell.name} onClick={() => setSelected(spell)} style={{ display: 'block', width: '100%', textAlign: 'left', background: '#252a35', color: '#fff', border: 0, borderBottom: '1px solid #3c4352', padding: '0.45rem 0.3rem' }}><strong>{spell.name}</strong><br /><small>{spell.level === 0 ? 'Cantrip' : `Level ${spell.level}`} | {spell.school}</small></button>)}
    {selected && <article className="spell-folio"><button onClick={() => setSelected(null)}>Back to results</button><h3 className="spell-folio__name">{selected.name}</h3><p className="spell-folio__meta">{selected.level === 0 ? `${selected.school} cantrip` : `Level ${selected.level} ${selected.school}`} · {selected.classes.join(', ')}</p><div className="spell-folio__facts"><span><strong>Casting Time</strong><br/>{selected.castingTime}</span><span><strong>Range</strong><br/>{selected.range}</span><span><strong>Components</strong><br/>{selected.components}</span><span><strong>Duration</strong><br/>{selected.duration}</span></div><p className="spell-folio__description">{selected.description}</p>
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>{character && <button disabled={selected.level > 0 && (character.spell_slots[String(selected.level)]?.remaining || 0) < 1} onClick={() => onCast(selected, selected.attackType === 'spell attack')}>{selected.attackType === 'spell attack' ? `Cast / Hit d20 ${character.spell_attack_bonus >= 0 ? '+' : ''}${character.spell_attack_bonus}` : selected.level === 0 ? 'Cast Cantrip' : `Cast (use level ${selected.level} slot)`}</button>}{damage && <button onClick={() => onRoll(`${selected.name} damage`, damage.sides, damage.modifier, damage.count)}>Damage {selected.damageDice[0]}</button>}<button disabled={!eligibility.allowed || learned} title={eligibility.reason} onClick={() => onLearn(selected)}>{learned ? 'Already learned' : 'Add to character'}</button></div>
      {!eligibility.allowed && <small style={{ display: 'block', marginTop: 5, color: '#ef9a9a' }}>{eligibility.reason}</small>}
    </article>}
  </section>;
};
export default SpellSearch;
