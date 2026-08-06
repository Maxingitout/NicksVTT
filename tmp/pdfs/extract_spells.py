import json
import multiprocessing as mp
import os
import re
import sys
from pathlib import Path

PDF_PATH = sys.argv[1]
OUTPUT_PATH = Path(sys.argv[2])
PAGE_DIR = OUTPUT_PATH.parent / 'handbook_spell_pages'
os.environ['OMP_NUM_THREADS'] = '1'
os.environ['OMP_WAIT_POLICY'] = 'PASSIVE'
_OCR = None
_PDF = None


def ocr_page(page_number):
    global _OCR, _PDF
    page_path = PAGE_DIR / f'{page_number}.json'
    if page_path.exists():
        return json.loads(page_path.read_text(encoding='utf-8'))
    import numpy as np
    import pypdfium2 as pdfium
    from rapidocr_onnxruntime import RapidOCR
    if _PDF is None:
        _PDF = pdfium.PdfDocument(PDF_PATH)
    if _OCR is None:
        _OCR = RapidOCR()
    image = _PDF[page_number - 1].render(scale=1.55).to_pil().convert('RGB')
    detected, _ = _OCR(np.asarray(image))
    width = image.width
    columns = [[], []]
    for box, text, score in detected or []:
        cx = sum(point[0] for point in box) / 4
        cy = sum(point[1] for point in box) / 4
        columns[0 if cx < width / 2 else 1].append((cy, text))
    lines = []
    for column in columns:
        lines.extend(text for _, text in sorted(column))
    result = {'page': page_number, 'lines': lines}
    PAGE_DIR.mkdir(parents=True, exist_ok=True)
    page_path.write_text(json.dumps(result, ensure_ascii=True), encoding='utf-8')
    return result


def clean(value):
    return re.sub(r'\s+', ' ', value).strip()


def parse_pages(pages):
    flattened = []
    for page in sorted(pages, key=lambda item: item['page']):
        flattened.extend((page['page'], clean(line)) for line in page['lines'])
    level_pattern = re.compile(r'^(?:Level\s*([1-9])\s*([A-Za-z]+)|([A-Za-z]+)\s*Cantrip)', re.I)
    headers = []
    for index, (page, line) in enumerate(flattened):
        match = level_pattern.match(line)
        if not match or index == 0:
            continue
        name = re.sub(r'[^A-Za-z0-9/\' -]', '', flattened[index - 1][1]).strip()
        if not name or len(name) > 45 or name.lower().startswith(('chapter', 'using a higher')):
            continue
        level = int(match.group(1)) if match.group(1) else 0
        school = (match.group(2) or match.group(3) or '').title()
        classes_match = re.search(r'\(([^)]+)\)', line)
        classes = [clean(item) for item in (classes_match.group(1).split(',') if classes_match else [])]
        headers.append({'index': index - 1, 'page': page, 'name': name.title(), 'level': level, 'school': school, 'classes': classes})
    spells = []
    for position, header in enumerate(headers):
        start = header['index'] + 2
        end = headers[position + 1]['index'] if position + 1 < len(headers) else len(flattened)
        block = [line for _, line in flattened[start:end]]
        def field(label):
            found = next((line for line in block[:12] if line.lower().replace(' ', '').startswith(label.lower().replace(' ', ''))), '')
            return clean(found.split(':', 1)[1]) if ':' in found else ''
        description_lines = [line for line in block if not re.match(r'^(Casting\s*Time|Range|Components?|Duration)\s*:', line, re.I)]
        description = clean(' '.join(description_lines))
        damage = sorted(set(re.findall(r'\b\d+d(?:4|6|8|10|12|20|100)\b', description, re.I)))
        spells.append({
            'name': header['name'], 'level': header['level'], 'school': header['school'], 'classes': header['classes'],
            'castingTime': field('Casting Time'), 'range': field('Range'), 'components': field('Components'), 'duration': field('Duration'),
            'attackType': 'spell attack' if re.search(r'spell\s*attack', description, re.I) else ('saving throw' if re.search(r'saving\s*throw', description, re.I) else ''),
            'damageDice': damage, 'description': description, 'sourcePage': header['page'],
        })
    unique = {}
    for spell in spells:
        key = re.sub(r'[^a-z]', '', spell['name'].lower())
        if key and key not in unique:
            unique[key] = spell
    return sorted(unique.values(), key=lambda spell: spell['name'])


if __name__ == '__main__':
    mp.freeze_support()
    with mp.Pool(processes=4) as pool:
        pages = list(pool.imap_unordered(ocr_page, range(238, 344)))
    spells = parse_pages(pages)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps({'spells': spells, 'rawPages': pages}, ensure_ascii=True, indent=2), encoding='utf-8')
    print(json.dumps({'pages': len(pages), 'spells': len(spells), 'first': spells[:3], 'last': spells[-3:]}, ensure_ascii=True))
