"""Measure loop seam quality after H.264 decoding, not just before encoding."""

from pathlib import Path
import cv2
import numpy as np
import sys

here = Path(__file__).absolute().parent
files = [Path(f) for f in sys.argv[1:]] or [
    here.parents[1] / "public/campus/img" / f"{f}.mp4" for f in ("wake", "wake-dark")
]
for fn in files:
    reader = cv2.VideoCapture(str(fn))
    assert reader.isOpened() and reader.get(cv2.CAP_PROP_FPS) == 24
    first = last = None
    samples = []
    for n in range(193):
        ok, frame = reader.read()
        if n == 192:
            assert not ok
            frame = first
        else:
            assert ok and frame.shape == (720, 1920, 3)
        # Mean absolute 8-bit luma change across the animated (non-margin) region.
        current = cv2.cvtColor(frame[90:-90, 500:], cv2.COLOR_BGR2GRAY)
        if n:
            samples.append(float(np.mean(cv2.absdiff(current, last))))
        else:
            first = frame
        last = current
    reader.release()
    median = np.median(samples[:-1])
    v = samples[-1] / median
    print(
        fn.name,
        "frames=192 fps=24 mean absolute change %4.2f (range %4.2f–%4.2f), loop %4.2f, ratio %.3f"
        % (median, min(samples[:-1]), max(samples[:-1]), samples[-1], v),
    )
    assert min(samples) > 1.0 and 0.7 < v < 1.4
    print(
        "max adjacent frame change ratio %.3f"
        % max(np.maximum(np.roll(samples, 1) / samples, samples / np.roll(samples, 1)))
    )
    cover = cv2.imread(str(fn.with_suffix(".webp")))
    assert cover is not None and cover.shape == first.shape
    error = np.mean(cv2.absdiff(first, cover))
    print("poster mean absolute RGB difference %.3f" % error)
    assert error < 4.0
