"""Surface, illumination and registration for a 1920 × 720 flow plate."""

from pathlib import Path
import ctypes as C
import numpy as np
import cv2
from PIL import Image, ImageFont, ImageDraw
import os
import sys

here = Path(__file__).absolute().parent
paper_source = here.parents[1] / "public/submit/assets/paper.jpg"
font_source = Path(os.environ["FONTS"]) / "GoogleSansCode-400.ttf"
W, H = 1920, 720
S = W / 234
CX = 55 * S
R = 10 * S
U = np.memmap(sys.argv[1], dtype="f", mode="r").reshape(-1, 160, 384, 2)
assert U.shape[0] == 192
sim = C.CDLL(str(here.parents[1] / ".dev/wake/tracers.dylib"))
sim.init.argtypes = [C.c_void_p]
sim.render.argtypes = [C.c_int, C.c_void_p, C.c_int, C.c_int]
sim.init.restype = sim.render.restype = None
sim.init(U.ctypes.data)
cv2.setNumThreads(3)
x, y = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
r = np.hypot(x - CX, y - H / 2)
rng = np.random.default_rng(2026)


def noise(s=1):
    field = rng.standard_normal((H // s, W // s), dtype=np.float32)
    return field if s == 1 else cv2.resize(field, (W, H), interpolation=cv2.INTER_CUBIC)


def gray(m):
    return m[..., None]


def mask(n):
    return np.clip(n, 0, 1)


def rgb(r, g, b):
    return np.array([r, g, b], np.float32)


def registration():
    k = 3
    im = Image.new("L", (W * k, H * k))
    d = ImageDraw.Draw(im)

    def line(p, q, bright=150, width=1):
        d.line(
            (tuple(t * k for t in p), tuple(t * k for t in q)), fill=bright, width=round(k * width)
        )

    def txt(x, y, text, pt=14, level=200):
        f = ImageFont.truetype(str(font_source), k * pt)
        d.text((x * k, y * k), text, fill=level, font=f, anchor="mm")

    for b in [0, H]:
        s = 1 if b == 0 else -1
        for i in range(-20, 81):
            a = CX + i * 2 * S
            height = 12 if i % 10 == 0 else 7 if i % 5 == 0 else 3
            line((a, b + s * 55), (a, b + s * (55 - height)), 168 if i % 10 == 0 else 100, 0.9)
            if i % 10 == 0 and b == 0:
                txt(a, 31, str(i // 10), 13, 170)
        line((CX - 40 * S, b + s * 55), (CX + 160 * S, b + s * 55), 88, 0.75)
    for i in range(-2, 9):
        a = CX + 20 * S * i
        for j in range(-1, 2):
            if i == 0 and j == 0:
                continue
            b = H / 2 + 20 * S * j
            line((a - 5, b), (a + 5, b), 126, 0.8)
            line((a, b - 5), (a, b + 5), 126, 0.8)
    # finely dashed vertical centre, axial marks
    for j in range(66, 655, 8):
        if abs(j - H / 2) > R + 21:
            line((CX, j), (CX, j + 3), 90, 0.75)
    for z in (79, 1841):
        for b in (55, 665):
            line((z - 7, b), (z + 7, b), 190, 1)
            line((z, b - 7), (z, b + 7), 190, 1)
    txt(CX, 687, "Re = 140", 14)
    txt(CX + 160 * S, 687, "x / D", 14)
    return np.asarray(im.resize((W, H), Image.Resampling.LANCZOS)).astype("f") / 255


marks = registration()


def disk():
    # Shallow bevel, fine concentric machining rings and brushed highlights.
    angle = np.arctan2((y - H / 2), (x - CX))
    polar = np.cos(4 * angle + 0.6) * 0.5 + 0.5
    radial = rng.normal(0, 0.15, 960).astype("f")[np.clip(np.int32(r * 2.25), 0, 959)]
    patina = noise(11) * 0.02 + noise(2) * 0.03 + noise() * 0.03
    bands = 0.26 + 0.29 * polar**7 + 0.11 * polar
    edge = (0.5 + 0.5 * np.cos(angle + 2.14)) ** 2
    thread = 0.61 + 0.30 * np.cos(angle + 2.2) + 0.17 * np.sin(angle * 2)
    intensity = bands * (0.85 + radial + patina) + edge * 0.12
    copper = rgb(201, 156, 123) * gray(intensity) + rgb(38, 22, 19)
    copper += rgb(35, 68, 87) * gray(mask(intensity - 0.58) * 2)
    ring = r / R
    for at, tone in (
        (0.885, 0.3),
        (0.908, 0.74),
        (0.92, 0.27),
        (0.94, 1.05),
        (0.958, 1.55),
        (0.989, 0.16),
        (0.996, 0.63),
    ):
        m = gray(mask((ring - at) * R + 0.45))
        col = rgb(249, 211, 175) * gray(thread * tone + 0.08) + rgb(8, 7, 6)
        copper = copper * (1 - m) + m * col
    return copper


metal = disk()
ring = gray(mask(R - r + 3.0))
shadow = gray(mask((r - R - 1) * 0.17) * 0.6 + 0.4)
expose = gray(np.exp(-(((y - H / 2) / (H * 0.325)) ** 6)))
bright = gray(np.exp(-((x - W * 0.41) ** 2 / 630**2 + (y - H / 2) ** 2 / 400**2)))
t = gray(noise(4) * 0.014 + noise(14) * 0.013 + noise(59) * 0.017 + noise(1) * 0.083)
vignette = gray(
    np.clip(
        1.04 - 0.2 * ((x - W / 2) / (W / 2)) ** 2 - 0.31 * ((y - H / 2) / (H / 2)) ** 2, 0.48, 1
    )
)
dust = noise()
dust = gray(noise(1) * 1.8 + noise(2) * 0.71 + mask((dust - 2.65) * 0.45) * 92 + noise(8) * 0.9)
cloud = gray((noise(43) + noise(119) * 0.8) * 0.63)
dark_bg = rgb(23, 22, 25) + bright * rgb(12, 9, 8) + dust + cloud
dark_bg += gray(marks) * rgb(165, 156, 140)
paper = cv2.imread(str(paper_source))
paper = cv2.resize(
    cv2.rotate(paper, cv2.ROTATE_90_CLOCKWISE).astype("f"),
    (W, int(W * paper.shape[1] / paper.shape[0])),
    interpolation=cv2.INTER_CUBIC,
)[300 : 300 + H, :, ::-1]
paper = paper + gray(noise(1) * 1.2) + (vignette - 1) * 27
paper = paper * (1 - gray(marks) * 0.66)


def paint(i, light=False):
    buf = np.zeros((H, W, 4), "f")
    sim.render(i, buf.ctypes.data, W, H)
    a = cv2.GaussianBlur(buf, (5, 5), 0.58)
    b = cv2.GaussianBlur(buf, (13, 13), 2.4)
    c1, c2, c3, sp = cv2.split(a + 0.42 * b)
    alpha = sp * 0.19
    if light:
        mats = [rgb(0.46, 0.47, 0.48), rgb(0.56, 0.77, 0.92), rgb(0.88, 0.65, 0.55)]
    else:
        mats = [rgb(0.53, 0.52, 0.53), rgb(0.93, 0.71, 0.48), rgb(0.47, 0.72, 0.81)]
    layer = np.empty((H, W, 3), "f")
    for j in range(3):
        layer[:, :, j] = c1 * mats[0][j] + c2 * mats[1][j] + c3 * mats[2][j] + alpha
    layer *= expose * (t * 1.45 + 1)
    if light:
        color = paper * (0.10 + 0.90 * np.exp(-layer * 3.3))
    else:
        halo = cv2.resize(
            cv2.GaussianBlur(
                cv2.resize(layer, (W // 8, H // 8), interpolation=cv2.INTER_AREA), (17, 17), 3.2
            ),
            (W, H),
        )
        color = dark_bg + rgb(209, 211, 208) * (1 - np.exp(-layer * 3.3)) + 30 * halo
        color = color * vignette * shadow
    color = color * (1 - ring) + ring * metal
    return np.clip(color[:, :, ::-1], 0, 255).astype("uint8")


if __name__ == "__main__":
    if "movie" in sys.argv:
        for n in range(192):
            sys.stdout.buffer.write(paint((n + 9) % 192, "paper" in sys.argv).tobytes())
    else:
        for light in (False, True):
            i = 9
            cv2.imwrite(
                "study-%s.jpg" % ("paper" if light else "dark"),
                paint(i, light),
                [cv2.IMWRITE_JPEG_QUALITY, 95],
            )
