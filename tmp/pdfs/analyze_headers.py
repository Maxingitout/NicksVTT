import json,re
data=json.load(open('tmp/pdfs/handbook_spells_raw.json',encoding='utf-8'))
flat=[]
for p in sorted(data['rawPages'],key=lambda x:x['page']):
  flat += [(p['page'],x) for x in p['lines']]
candidates=[]
for i,(page,line) in enumerate(flat[:-1]):
  nxt=flat[i+1][1]
  if re.fullmatch(r"[A-Z0-9'’ -]{2,45}",line) and ('Level' in nxt or 'Cantrip' in nxt):
    candidates.append((page,line,nxt))
print('candidates',len(candidates))
pattern=re.compile(r'^(?:Level\s*([1-9])\s*([A-Za-z]+)|([A-Za-z]+)\s*Cantrip)',re.I)
for item in candidates:
  if not pattern.match(item[2]): print(*(str(x).encode('ascii','replace').decode() for x in item))
