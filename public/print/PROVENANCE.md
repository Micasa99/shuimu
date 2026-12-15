# Provenance · 水木研智 · 图版年表 · 印刷物料 (vi-plate-print)

Composited against kit v1.4 (`../../vi-plate-core/kit`): marks, colours, plates I–XVIII, vector proofs, sequence.json.

## Historical plates printed here
Originals and cropping: `../../vi-plate-core/kit/graphics/plates/sequence.json` (credit, licence and URL of each). Credits are printed on every piece that carries a plate.

| Plate | Credit as printed | Licence | Used on |
|---|---|---|---|
| I 1092 | 苏颂《新仪象法要》 | Public domain | plate card, box, leaflet |
| II 1543 | Andreas Vesalius | Public domain | plate card, leaflet |
| III 1610 | Galileo Galilei | Public domain | plate card, leaflet, stickers |
| IV 1637 | 宋应星《天工开物》 | Public domain | staff badge, plate card, leaflet |
| V 1665 | Robert Hooke, Micrographia | Public domain | postcard, reviewer badge, stickers, plate card, leaflet |
| VI 1705 | Maria Sibylla Merian · scan Koninklijke Bibliotheek | Public domain | postcard (own landscape crop of the 8690 px scan, sheet brought to our paper: `plates/plate-06-landscape.jpg`), plate card, leaflet |
| VII 1835 | Louis Agassiz · scan Biodiversity Heritage Library | Public domain | postcard, plate card, leaflet |
| VIII 1869 | Dmitri Mendeleev | Public domain | invitation (the copper frame is drawn over it, the table itself is untouched), sticker "?=70", plate card, leaflet |
| IX 1895 | Wilhelm Röntgen | Public domain | plate card, leaflet |
| X 1919 | F. W. Dyson, A. S. Eddington & C. Davidson / ESO | CC BY 4.0 | invitation, sticker, plate card, leaflet (cropped) |
| XI 1968 | NASA / Bill Anders | Public domain | plate card, leaflet |
| XII 1969 | NASA / Buzz Aldrin | Public domain | sticker, plate card, leaflet |
| XIII 2019 | EHT Collaboration | CC BY 4.0 | plate card, sticker, leaflet (cropped) |

XIV–XVII and the problem cards XVIII–XXII are illustrations of a kind of problem (示意), made for this identity; they are not results.

## Generated images (Codex, image_generation; prompts in `prompts/`)
| File in `scenes/` | Prompt | What |
|---|---|---|
| j1-a … j6-b (12) | j1–j6.txt | blank scenes: stationery, laptop, notebook, frame, holder, tent cards, badges, folder and C4, booklet, postcards, plate cards, accordion |
| g2-a | g2.txt | a hand holding a blank card in a corridor |
| g3-a | g3.txt | three blank sheets on a drying line, etching press behind |
| g4-a | g4.txt | open box with blank cards, plain lid |
| g1-plate-16-finished-raw | g1.txt, with our own plate XVI as input | the finished (fifth) state of plate XVI |
| l5-empty-plate | base lane `l5-timeline`, j3 | a blank platemark on deckle-edged paper |

No web image was given to the generator. Everything written or drawn on a surface in the photographs is our artwork, placed by code (`compose.py`).

## Code
`art.py` lays out every piece in millimetres and writes the flats (`../assets`); `compose.py` fits the surfaces and prints the artwork on the scenes (`../shots`); `gallery.py` builds the page, the thumbnails and `card.json`.
Order: `python3 art.py prep` (fonts and plates; only needed when the copy or the kit changes, reads the font and scan originals from the round's scratch folder) → `python3 art.py` → `python3 compose.py` → `python3 gallery.py`.

## Fonts
Noto Serif SC, Noto Sans SC, Cormorant Garamond, Google Sans Code; Long Cang for the handwriting in the notebook photograph. All SIL OFL 1.1, subset in `../fonts`.

## Placeholders
张三, 李四, 王五, 队伍一, the phone and mail fields, all problem titles and all dates are placeholders, marked 示意 or 样张 on the pieces. The Tsinghua name is the official image inside the kit's lockup-tsinghua, used on challenge papers only.
