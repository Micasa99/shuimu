# Provenance · 水木研智 · 图版年表 · 空间、活动与周边 (lane vi-plate-space)

## Historical plates (from the kit, unchanged)

Taken from `../../vi-plate-core/kit/graphics/plates/`; author, licence and source of every plate are in its `sequence.json`.

| Plate | Item | Author / holder | Licence | Shown in |
|---|---|---|---|---|
| I–VII | 苏颂, Vesalius, Galileo, 宋应星, Hooke, Merian, Agassiz | see `sequence.json` | Public domain | sign-in wall, lobby screen; V alone on the tote |
| VIII | The system of elements, 1869 | Dmitri Mendeleev | Public domain | corridor, sign-in wall, screen |
| IX | Hand mit Ringen, 1895 | Wilhelm Röntgen | Public domain | corridor, sign-in wall, screen |
| X | The 1919 eclipse plate | F. W. Dyson, A. S. Eddington & C. Davidson / ESO | CC BY 4.0 | corridor (credit on the sheet), sign-in wall and screen (credit line) |
| XI | Earthrise, 1968 | NASA / Bill Anders | Public domain | corridor, wall, screen, mug |
| XII | Bootprint, 1969 | NASA / Buzz Aldrin | Public domain | corridor, wall, screen, mug |
| XIII | M87*, 2019 | EHT Collaboration | CC BY 4.0 | corridor (credit on the sheet), wall, screen, mug (credit lines) |
| XIV–XVII | half-cut proofs, marked 示意 | made for this identity by vi-plate-core | — | lobby screen |

## The Moon plate (图版 XVIII, 示意)

Line work computed in `moon.py`. Tone: `lroc_color_poles_4k.tif` (Lunar Reconnaissance Orbiter Camera); relief: `ldem_16_uint.tif`
(Lunar Orbiter Laser Altimeter). CGI Moon Kit, NASA's Scientific Visualization Studio, visualizer Ernie Wright, scientist Noah Petro,
https://svs.gsfc.nasa.gov/4720/ (NASA material, public domain; credit "NASA's Scientific Visualization Studio"). Fetched with curl on 2026-12-15.
No image model drew any part of it. It illustrates how a plate is cut; it is not a result of the challenge.

## Scenes (Codex image generation; every surface generated blank)

| Job | a | b |
|---|---|---|
| j1 | notice board | lamp-post banners |
| j2 | auditorium stage | sign-in wall |
| j3 | corridor with seven frames | lecture-hall entrance |
| j4 | table cards | lobby screen |
| j5 | copper plaque in its box | tote and T-shirt |
| j6 | mug and pins | lightbox at dusk |
| j7 | hands hanging a frame | closed cloth box |

Prompts are in `prompts/`. j1–j6 were generated in the first run of this lane and reviewed by the lead; j7 was added in this run.
No reference picture was given to Codex. The people in j2, j4 and j7 are generated and depict nobody. No landmark building appears.

## Code

Artboards `art.py` (HTML, Chromium), composites `compose.py`, loop `loop.py`, this page `page.py`, border check `check.py`.
Surface corners (`quads.json`) were fitted to the edges in each scene. Engraving, foil, enamel, glaze, weave and the light of the
screen and the lightbox are computed from the flat artwork and the scene's own light.

## Names and marks

水木研智 marks, tokens, captions and the empty plate come from the kit. 清华大学 is the official name image in the kit, unaltered
(white on dark), and appears only on challenge material: posters, lightbox, stage, sign-in wall, lobby screen. In running text on the
award plate the event's formal name is set in type. No emblem is used. People and teams (张三、李四、王五、队伍一) are placeholders.

## Fonts

Noto Serif SC, Noto Sans SC, Cormorant Garamond, Google Sans Code: SIL OFL 1.1, subset for the page in `../fonts/`.
