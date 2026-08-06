import csv, json, re
from pathlib import Path

rows=list(csv.DictReader(open('tmp/pdfs/all_spells_data_finale.csv',encoding='utf-8-sig',newline='')))
spells=[]
for row in rows:
    description=row['description'].replace('\\n','\n').strip()
    dice=[]
    for die in re.findall(r'\b\d+d(?:4|6|8|10|12|20|100)(?:\s*[+-]\s*\d+)?\b',description,re.I):
        normalized=re.sub(r'\s+','',die.lower())
        if normalized not in dice: dice.append(normalized)
    lower=description.lower()
    attack='spell attack' if 'spell attack' in lower else ('saving throw' if 'saving throw' in lower else '')
    spells.append({'name':row['spell_name'].strip(),'level':int(row['level']),'school':row['school'].title(),'classes':[x.strip() for x in row['classes'].split(',') if x.strip()],'castingTime':row['casting_time'].strip(),'range':row['range'].strip(),'components':row['components'].strip(),'duration':row['duration'].strip(),'attackType':attack,'damageDice':dice,'description':description,'sourcePage':0})
assert len(spells)==391 and len({s['name'].lower() for s in spells})==391
Path('client/src/data/spells.json').write_text(json.dumps(sorted(spells,key=lambda x:x['name']),ensure_ascii=False,indent=2),encoding='utf-8')
print(f'wrote {len(spells)} unique spells')
