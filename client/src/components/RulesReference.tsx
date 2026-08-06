import React, { useMemo, useState } from 'react';

interface Props {
  onBack: () => void;
}

interface RuleEntry {
  title: string;
  category: string;
  summary: string;
}

const RULES: RuleEntry[] = [
  { title: 'Ability Check', category: 'Core', summary: 'Roll 1d20, add the relevant ability modifier and proficiency bonus when applicable, then compare the total with the DC.' },
  { title: 'Advantage and Disadvantage', category: 'Core', summary: 'Roll two d20s. Use the higher roll for advantage or the lower roll for disadvantage. If both apply, roll normally.' },
  { title: 'Saving Throw', category: 'Core', summary: 'Roll 1d20 and add the relevant ability modifier. Add proficiency when the creature is proficient in that saving throw.' },
  { title: 'Attack Roll', category: 'Combat', summary: 'Roll 1d20 plus the attack modifier. The attack hits when the total equals or exceeds the target AC.' },
  { title: 'Critical Hit', category: 'Combat', summary: 'On a natural 20, roll the attack’s damage dice twice and add modifiers once.' },
  { title: 'Movement', category: 'Combat', summary: 'A creature can move up to its Speed on its turn and may split that movement around actions.' },
  { title: 'Difficult Terrain', category: 'Combat', summary: 'Each foot moved through difficult terrain costs one additional foot of movement.' },
  { title: 'Cover', category: 'Combat', summary: 'Half cover grants +2 AC and Dexterity saves; three-quarters cover grants +5; total cover prevents direct targeting.' },
  { title: 'Opportunity Attack', category: 'Reactions', summary: 'Use a Reaction to make one melee attack when a creature you can see leaves your reach using its action, bonus action, reaction, or movement.' },
  { title: 'Dash', category: 'Actions', summary: 'Gain extra movement for the current turn equal to your Speed after modifiers.' },
  { title: 'Disengage', category: 'Actions', summary: 'Your movement does not provoke opportunity attacks for the rest of the current turn.' },
  { title: 'Dodge', category: 'Actions', summary: 'Until your next turn, attacks from creatures you can see have disadvantage and you make Dexterity saves with advantage, provided you are not incapacitated and your Speed is above 0.' },
  { title: 'Help', category: 'Actions', summary: 'Assist an ally’s ability check or distract an enemy to help an ally’s next attack, subject to the action’s range and timing.' },
  { title: 'Hide', category: 'Actions', summary: 'Make a Dexterity (Stealth) check while sufficiently obscured or covered; success gives you the Invisible condition while hidden.' },
  { title: 'Ready', category: 'Actions', summary: 'Choose a perceivable trigger and an action. When the trigger occurs before your next turn, use your Reaction to perform the readied action.' },
  { title: 'Blinded', category: 'Conditions', summary: 'You cannot see. Attacks you make are disadvantaged, while attacks against you are advantaged.' },
  { title: 'Grappled', category: 'Conditions', summary: 'Your Speed is 0, and attacks against targets other than the grappler are disadvantaged. The condition ends if the grappler is incapacitated or you leave its reach.' },
  { title: 'Incapacitated', category: 'Conditions', summary: 'You cannot take actions, bonus actions, or reactions; concentration ends and you cannot speak.' },
  { title: 'Poisoned', category: 'Conditions', summary: 'You have disadvantage on attack rolls and ability checks.' },
  { title: 'Prone', category: 'Conditions', summary: 'Your movement is limited to crawling unless you spend movement to stand. Nearby attacks gain advantage; attacks from farther away have disadvantage.' },
  { title: 'Restrained', category: 'Conditions', summary: 'Your Speed is 0. Attacks against you have advantage, your attacks have disadvantage, and your Dexterity saves have disadvantage.' },
  { title: 'Stunned', category: 'Conditions', summary: 'You are incapacitated, automatically fail Strength and Dexterity saves, and attacks against you have advantage.' },
  { title: 'Concentration', category: 'Spellcasting', summary: 'You can concentrate on only one effect at a time. Damage can force a Constitution save; becoming incapacitated or dying ends concentration.' },
  { title: 'Long Rest', category: 'Resting', summary: 'An extended rest restores expended Hit Point Dice and resources as specified by their rules, and restores all lost Hit Points at its end.' },
];

const RulesReference: React.FC<Props> = ({ onBack }) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const categories = ['All', ...Array.from(new Set(RULES.map(rule => rule.category)))];
  const filtered = useMemo(() => RULES.filter(rule => {
    const matchesCategory = category === 'All' || rule.category === category;
    const search = query.trim().toLowerCase();
    return matchesCategory && (!search || `${rule.title} ${rule.category} ${rule.summary}`.toLowerCase().includes(search));
  }), [query, category]);

  return (
    <div style={{ minHeight: '100vh', background: '#15171c', color: '#f5f5f5', padding: '1rem 1.5rem' }}>
      <header style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <button onClick={onBack}>Back</button>
        <h2 style={{ margin: 0 }}>5E Rules Quick Reference</h2>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search rules…" autoFocus style={{ flex: '1 1 260px', padding: '0.55rem' }} />
        <select value={category} onChange={e => setCategory(e.target.value)} style={{ padding: '0.55rem' }}>
          {categories.map(item => <option key={item}>{item}</option>)}
        </select>
      </header>
      <main style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: '0.75rem' }}>
        {filtered.map(rule => (
          <article key={rule.title} style={{ background: '#252933', border: '1px solid #3c4352', borderRadius: 8, padding: '0.85rem' }}>
            <small style={{ color: '#90caf9', textTransform: 'uppercase' }}>{rule.category}</small>
            <h3 style={{ margin: '0.25rem 0 0.5rem' }}>{rule.title}</h3>
            <p style={{ margin: 0, lineHeight: 1.45 }}>{rule.summary}</p>
          </article>
        ))}
      </main>
      {!filtered.length && <p>No matching rules found.</p>}
      <footer style={{ marginTop: '1.25rem', color: '#aaa', fontSize: '0.8rem' }}>
        This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under CC-BY-4.0.
      </footer>
    </div>
  );
};

export default RulesReference;
