"""Make the static QR codes printed on every sheet (growth plan R7).

    pip install segno
    python scripts/make-print-qr.py

Links come from lib/print-footer.js (qrUrl). Writes public/img/qr/print-<lang>.svg:
black on white, a 4-module quiet zone, no fixed size (viewBox only), so the same
file prints sharp at any size. Re-run only when a link in lib/print-footer.js changes.
"""
import json
import os
import subprocess

import segno

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "img", "qr")

NODE = "const f=require('./lib/print-footer');const o={};for(const l of f.LANGS)o[l]=f.qrUrl(l);process.stdout.write(JSON.stringify(o));"


def main():
    urls = json.loads(subprocess.check_output(["node", "-e", NODE], cwd=ROOT))
    os.makedirs(OUT, exist_ok=True)
    for lang, url in urls.items():
        qr = segno.make(url, error="m", micro=False)
        path = os.path.join(OUT, f"print-{lang}.svg")
        qr.save(path, kind="svg", border=4, xmldecl=False, omitsize=True, nl=False, title=url)
        print(f"{lang}: version {qr.version}, {os.path.getsize(path)} B  {url}")


if __name__ == "__main__":
    main()
