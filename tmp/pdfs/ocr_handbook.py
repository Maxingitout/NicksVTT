import json
import sys
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium
from rapidocr_onnxruntime import RapidOCR

pdf = pdfium.PdfDocument(sys.argv[1])
ocr = RapidOCR()
pages = [int(value) for value in sys.argv[2].split(',')]
results = []
for page_number in pages:
    page = pdf[page_number - 1]
    image = page.render(scale=1.6).to_pil().convert('RGB')
    detected, _ = ocr(np.asarray(image))
    text = '\n'.join(item[1] for item in (detected or []))
    results.append({'page': page_number, 'text': text})
print(json.dumps(results, ensure_ascii=True, indent=2))
