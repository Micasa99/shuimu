"""Subset the portal and editor's variable fonts. Source files and OFL in README.md."""
import os
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

public = Path(__file__).resolve().parents[1] / "public"
source = Path(os.environ["FONTS"])
files = [public / "index.html"]
for component in ("campus", "submit"):
    for path in (public / component).glob("*"):
        if path.suffix in (".html", ".js", ".css"):
            files.append(path)
text = "".join(path.read_text(encoding="utf-8") for path in files if path.is_file())
for family, filename, low in (
    ("serif", "NotoSerifSC[wght].ttf", 300),
    ("sans", "NotoSansSC-variable.ttf", 400),
):
    font = TTFont(source / filename, recalcTimestamp=False)
    options = subset.Options()
    options.layout_features = ["*"]
    options.notdef_outline = True
    cutter = subset.Subsetter(options)
    cutter.populate(text=text, unicodes=range(32, 127))
    cutter.subset(font)
    instantiateVariableFont(font, {"wght": (low, 500)}, inplace=True)
    font.flavor = "woff2"
    font.save(public / "fonts" / f"ui-{family}.woff2")
