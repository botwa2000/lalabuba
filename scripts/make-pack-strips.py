"""Text strips for the weekly parent pack PDF (lib/pdf-pack.js): the name line and the
R7 print footer (QR + one line), one pair of grey PNGs per language.

    python scripts/make-pack-strips.py

Texts come from lib/printables.js and lib/print-footer.js; layout, fonts and QR code are
those of scripts/make-printable-pack.py. Run again when those texts change.
"""
import importlib.util
import json
import os
import subprocess

import fitz
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("pack", os.path.join(ROOT, "scripts", "make-printable-pack.py"))
pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack)

NODE = """
const p = require('./lib/printables'), pf = require('./lib/print-footer');
console.log(JSON.stringify(Object.fromEntries(pf.LANGS.map((l) => [l,
  { name: p.strings(l).pdfName, qr: pf.qrUrl(l, 'parent-pack'), qrText: pf.text(l) }]))));
"""
W, HEAD_H, FOOT_H, DPI = 595 - 80, 24, 60, 220
OUT = os.path.join(ROOT, "public", "img", "pack")


def save(page, name):
    pix = page.get_pixmap(dpi=DPI, colorspace=fitz.csGRAY)
    im = Image.frombytes("L", (pix.width, pix.height), pix.samples)
    im.quantize(16, dither=Image.Dither.NONE).save(os.path.join(OUT, name), optimize=True)


os.makedirs(OUT, exist_ok=True)
arch = fitz.Archive(pack.FONTS)
data = json.loads(subprocess.check_output(["node", "-e", NODE], cwd=ROOT))
for lang, d in data.items():
    doc = fitz.open()
    head = doc.new_page(width=W, height=HEAD_H)
    pack.box(head, fitz.Rect(0, 0, 320, HEAD_H), f'<p class="name">{pack.esc(d["name"])} ____________________</p>', arch)
    save(head, f"head-{lang}.png")
    foot = doc.new_page(width=W, height=FOOT_H)
    r = fitz.Rect(W - pack.QR, 3, W, 3 + pack.QR)
    foot.show_pdf_page(r, pack.qr_pdf(d["qr"]), 0)
    pack.box(foot, fitz.Rect(0, 22, W - pack.QR - 8, 44), f'<p class="qrt">{pack.esc(d["qrText"])}</p>', arch)
    save(foot, f"foot-{lang}.png")
print(len(data), "languages")
