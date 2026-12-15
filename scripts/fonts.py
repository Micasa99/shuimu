"""Cut the display fonts down to the characters the site's own pages use -> public/fonts/*.woff2 (and dist/fonts/ when dist exists).
Run after `node build.mjs`, then build again (or run `npm run fonts`, which does both).
  FONTS=<folder with the source fonts> python3 scripts/fonts.py
Source files (all SIL Open Font License 1.1, from github.com/google/fonts): NotoSerifSC[wght].ttf, CormorantGaramond[wght].ttf,
GoogleSansCode-400.ttf (a static instance of GoogleSansCode[wght].ttf). Needs fontTools and brotli (pip install fonttools brotli)."""
import glob, os, re, shutil, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get('FONTS') or sys.exit('set FONTS to the folder that holds the source fonts')
DIST, PUB = os.path.join(ROOT, 'dist'), os.path.join(ROOT, 'public', 'fonts')
if not os.path.isdir(DIST):
    sys.exit('build first: node build.mjs')

text = ''
for f in glob.glob(os.path.join(DIST, '**', '*.html'), recursive=True) + glob.glob(os.path.join(DIST, '**', '*.txt'), recursive=True):
    if os.path.exists(os.path.join(ROOT, 'public', os.path.relpath(f, DIST))):
        continue   # pages copied from public/ (the manual, the galleries) bring their own fonts
    s = open(f, encoding='utf-8').read()
    s = re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', s, flags=re.S)
    text += re.sub(r'<[^>]+>', ' ', s) + ' '.join(re.findall(r'(?:alt|aria-label|placeholder|title|content)="([^"]*)"', s))
latin = ''.join(chr(c) for c in range(0x20, 0x7F)) + '·—–‘’“”…→↗×→←↑↓'
chars = ''.join(sorted(set(text) | set(latin) | set('，。、：；！？（）《》「」〔〕')))

def cut(src, out, chars, axes=None):
    f = TTFont(os.path.join(SRC, src))
    if axes and 'fvar' in f:
        f = instantiateVariableFont(f, axes)
    o = subset.Options(); o.flavor = 'woff2'; o.layout_features = ['*']; o.name_IDs = ['*']; o.notdef_outline = True
    s = subset.Subsetter(o); s.populate(text=chars); s.subset(f)
    os.makedirs(PUB, exist_ok=True); p = os.path.join(PUB, out); f.flavor = 'woff2'; f.save(p)
    print(f'{out:18s} {os.path.getsize(p) // 1024:5d} KB')

cut('NotoSerifSC[wght].ttf', 'serif-300.woff2', chars, {'wght': 300})
cut('NotoSerifSC[wght].ttf', 'serif-400.woff2', chars, {'wght': 400})
cut('CormorantGaramond[wght].ttf', 'latin-600.woff2', latin, {'wght': 600})
cut('GoogleSansCode-400.ttf', 'code-400.woff2', latin)
for lic in ('OFL-notoserifsc.txt', 'OFL-cormorantgaramond.txt', 'OFL-googlesanscode.txt'):   # the licences of the three fonts shipped
    if os.path.exists(os.path.join(SRC, lic)):
        shutil.copy(os.path.join(SRC, lic), PUB)
os.makedirs(os.path.join(DIST, 'fonts'), exist_ok=True)
for f in glob.glob(os.path.join(PUB, '*')):
    shutil.copy(f, os.path.join(DIST, 'fonts'))
print(f'{len(chars)} characters')
