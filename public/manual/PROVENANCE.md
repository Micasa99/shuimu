# Provenance · 水木研智 图版年表 (vi-plate-core)

Every picture in the kit and the book: where it came from, its licence, what was done to it. Nothing from the web was fed to
Codex as an input image.

## Historical plates (kit/graphics/plates, I–XIII)

Originals from Wikimedia Commons, fetched with curl on 2026-12-15 (file itself, no scaled copies).

| Plate | Item | Author / holder | Licence | Source | What was done |
|---|---|---|---|---|---|
| I | 苏颂《新仪象法要》(1092), 水运仪象台 | Su Song | Public domain | https://commons.wikimedia.org/wiki/File:Clock_Tower_from_Su_Song%27s_Book_desmear.JPG | upper square; flattened, one ink on one paper |
| II | De humani corporis fabrica (1543), p. 174 | Andreas Vesalius | Public domain | https://commons.wikimedia.org/wiki/File:Vesalius_Fabrica_p174.jpg | upper part; flattened, one ink on one paper |
| III | Sketches of the Moon (1609–1610) | Galileo Galilei | Public domain | https://commons.wikimedia.org/wiki/File:Galileo%27s_sketches_of_the_moon.png | one of five phases, whole disc; one ink on one paper |
| IV | 《天工开物》(1637), 斩竹漂塘, in the Edo-period reprint edited by 江田益英 (named on p. 28 of the scan) | Song Yingxing; scan National Diet Library, Japan | Public domain | https://commons.wikimedia.org/wiki/File:NDL2556160_天工開物3卷.(6).pdf (p. 25) | lower part of the leaf; blue channel (drops the show-through), one ink on one paper |
| V | Micrographia (1665), Schem. XXXIV | Robert Hooke | Public domain | https://commons.wikimedia.org/wiki/File:Micrographia_Scheme_34.png | whole figure; one ink on one paper |
| VI | Metamorphosis insectorum Surinamensium (1705), pl. 20 | Maria Sibylla Merian; scan Koninklijke Bibliotheek (KW 1792 A 19) | Public domain | https://commons.wikimedia.org/wiki/File:Metamorphosis_insectorum_Surinamensium_-_KW_1792_A_19_-_020-plaat20.jpg | upper part; sheet colour brought to #F4F1EA |
| VII | Recherches sur les poissons fossiles, Tab. 10, fig. 1 | Louis Agassiz; signed "Mr Mouvert del." and "C. Weber in lap."; scan Biodiversity Heritage Library | Public domain | https://commons.wikimedia.org/wiki/File:Recherches_sur_les_poissons_fossiles_(Tab._10)_BHL32033308.jpg | one slab, masked from its sheet; sheet colour brought to #F4F1EA |
| VIII | Опыт системы элементов (1869) | Dmitri Mendeleev | Public domain | https://commons.wikimedia.org/wiki/File:Mendeleev%27s_1869_periodic_table.png | table without heading and signature; enlarged, one ink on one paper |
| IX | Hand mit Ringen, 22 Dec 1895 | Wilhelm Röntgen | Public domain | https://commons.wikimedia.org/wiki/File:First_medical_X-ray_by_Wilhelm_R%C3%B6ntgen_of_his_wife_Anna_Bertha_Ludwig%27s_hand_-_18951222.jpg | the hand without its mount; white point to our paper |
| X | Solar eclipse of 29 May 1919, Heidelberg copy of the plate | F. W. Dyson, A. S. Eddington & C. Davidson / ESO | **CC BY 4.0** | https://commons.wikimedia.org/wiki/File:Original_image_of_the_1919_solar_eclipse_(Sonnenfinsternis-CC).jpg | cropped; greys set between Night and Paper. The book also uses a wider crop (assets/book/wide-10.jpg) |
| XI | Earthrise, Apollo 8, 24 Dec 1968 | NASA / Bill Anders | Public domain | https://commons.wikimedia.org/wiki/File:NASA-Apollo8-Dec24-Earthrise.jpg | cropped. Wider crop in the book (assets/book/wide-11.jpg), sky set to Night |
| XII | Boot print, Apollo 11, July 1969 | NASA / Buzz Aldrin | Public domain | https://commons.wikimedia.org/wiki/File:Apollo_11_bootprint.jpg | greys warmed |
| XIII | M87*, released 10 April 2019 | EHT Collaboration | **CC BY 4.0** | https://commons.wikimedia.org/wiki/File:Black_hole_-_Messier_87_(cropped).jpg | cropped only |

Changed against the base lane: IV comes from a period print instead of a 357 px modern redrawing (a copy of the same page with
a library watermark was looked at and not used); X is the 1919 plate (the Pale Blue Dot is out); VII comes from the larger BHL scan, and its
credit now follows the signatures on the plate (the earlier "Joseph Dinkel" was wrong for this one).

## Generated with Codex (image_generation)

| File | Job | What |
|---|---|---|
| plates XIV–XVII | base lane l5-timeline, j1 j2 | four half-cut proofs: a kind of problem each, not a result |
| plate XVIII, shots/empty-plate.jpg | base lane, j3 a | an empty platemark |
| shots/copper.jpg | base lane, j3 b | a half-engraved copper plate |
| scene for shots/wall.jpg, shots/book.jpg | this lane, j1 | a bare wall with a visitor; a closed and an open blank book |
| scene for shots/proof.jpg, shots/drawer.jpg | this lane, j2 | a blank sheet held up at the press; a drawer with six blank sheets |

Prompts are in `prompts/`. The scenes carry no writing; every mark, word and plate in the finished pictures is our own file,
warped onto the measured surface and multiplied by its light (`compose.py`).

## Drawn in code

The mark and lockups (`logo.py`, geometry unchanged from the base lane), the eight vector proofs and their states (`proofs.py`:
streaklines of a shed vortex row, a shaded sphere, a transit light curve, a radial tree, the Lorenz system, a lattice with one
vacancy, contours of a pressure field, two-slit rings), frames, captions, numerals, the empty plate, the chronology
(`graphics.py`), every measured drawing in the book (`diagrams.py`). The light curve's scatter and the tree are made up to
illustrate; they are not data.

The name 清华大学 is the official image supplied by the lead, enlarged six times with its shape unchanged, placed as it is.

## Fonts

Noto Serif SC, Noto Sans SC, Cormorant Garamond, Google Sans Code: SIL OFL 1.1, subset for the book.

## Facts in the text

谢混《游西池》 for 水木; 《说文·石部》 「研，䃺也」; gallium (1875) as the first of Mendeleev's question marks to be filled; eight
telescopes for the 2019 image; the eclipse of 29 May 1919; Su Song's tower, wooden and water-driven, described in 1092.
Challenge facts come from the draft plan and are marked 示意.
