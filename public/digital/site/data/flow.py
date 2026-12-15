"""Flow past a cylinder, computed for the sample study shown on the result page, the data slide and the film.
Lattice Boltzmann (D2Q9, single relaxation time), half-way bounce-back on the cylinder, periodic top/bottom,
uniform inlet, constant-pressure outlet (non-equilibrium extrapolation). Real numbers: whatever the pages print about Re, St or the onset comes from out/flow.json.
Usage: python flow.py run <Re> <D> | python flow.py fit      (needs numba; results go to $FLOW_OUT)"""
import json, os, sys, time
import numpy as np
from numba import njit

OUT = os.environ.get('FLOW_OUT', 'flow')
CX = np.array([0, 1, 0, -1, 0, 1, -1, -1, 1]); CY = np.array([0, 0, 1, 0, -1, 1, 1, -1, -1])
W = np.array([4/9] + [1/9]*4 + [1/36]*4); OPP = np.array([0, 3, 4, 1, 2, 7, 8, 5, 6])


@njit(fastmath=True, cache=True)
def step(f, g, solid, nx, ny, wp, wm, u0, cx, cy, w, opp):
    """One collide-and-stream. Returns the force on the cylinder (momentum exchange)."""
    fx = fy = 0.0
    feq = np.empty(9)
    for y in range(ny):
        for x in range(nx):
            if solid[x, y]:
                continue
            r = ux = uy = 0.0
            for i in range(9):
                v = f[i, x, y]; r += v; ux += v * cx[i]; uy += v * cy[i]
            ux /= r; uy /= r
            uu = 1.5 * (ux * ux + uy * uy)
            for i in range(9):
                cu = 3.0 * (cx[i] * ux + cy[i] * uy)
                feq[i] = w[i] * r * (1 + cu + 0.5 * cu * cu - uu)
            for i in range(9):
                j = opp[i]
                fp = 0.5 * (f[i, x, y] + f[j, x, y]); fm = 0.5 * (f[i, x, y] - f[j, x, y])
                ep = 0.5 * (feq[i] + feq[j]); em = 0.5 * (feq[i] - feq[j])
                v = f[i, x, y] - wp * (fp - ep) - wm * (fm - em)
                xn = x + cx[i]; yn = (y + cy[i]) % ny
                if xn < 0 or xn >= nx:
                    continue
                if solid[xn, yn]:
                    g[j, x, y] = v
                    fx += 2 * v * cx[i]; fy += 2 * v * cy[i]
                else:
                    g[i, xn, yn] = v
    for y in range(ny):                         # both ends: equilibrium + the neighbour's non-equilibrium part (Guo)
        for x, xn in ((0, 1), (nx - 1, nx - 2)):
            r = ux = uy = 0.0
            for i in range(9):
                v = g[i, xn, y]; r += v; ux += v * cx[i]; uy += v * cy[i]
            ux /= r; uy /= r
            rb, ub, vb = (r, u0, 0.0) if x == 0 else (1.0, ux, uy)      # inlet: velocity fixed; outlet: pressure fixed
            un = 1.5 * (ux * ux + uy * uy); ut = 1.5 * (ub * ub + vb * vb)
            for i in range(9):
                cn = 3.0 * (cx[i] * ux + cy[i] * uy); ct = 3.0 * (cx[i] * ub + cy[i] * vb)
                g[i, x, y] = w[i] * rb * (1 + ct + 0.5 * ct * ct - ut) + g[i, xn, y] - w[i] * r * (1 + cn + 0.5 * cn * cn - un)
    return fx, fy


def run(re, D=16, u0=0.08, turns=150):
    nx, ny = int(30 * D), int(24 * D)
    x0, y0 = 8 * D, ny / 2 - 0.5
    nu = u0 * D / re
    tp = 3 * nu + 0.5
    wp = wm = 1 / tp                         # single relaxation time: a second, slow one fed an odd-even mode at the inlet
    X, Y = np.meshgrid(np.arange(nx), np.arange(ny), indexing='ij')
    solid = (X - x0) ** 2 + (Y - y0) ** 2 <= (D / 2) ** 2
    ux = np.full((nx, ny), u0); uy = np.zeros((nx, ny))
    uy += 0.02 * u0 * np.sin(2 * np.pi * X / (6 * D)) * np.exp(-((Y - y0) / D) ** 2) * (X > x0)   # one small push
    uu = 1.5 * (ux ** 2 + uy ** 2)
    f = np.stack([W[i] * (1 + 3 * (CX[i] * ux + CY[i] * uy) + 4.5 * (CX[i] * ux + CY[i] * uy) ** 2 - uu) for i in range(9)])
    g = f.copy()
    n = int(turns * D / u0); t0 = time.time()
    lift = np.empty(n); drag = np.empty(n)
    for k in range(n):
        fx, fy = step(f, g, solid, nx, ny, wp, wm, u0, CX, CY, W, OPP)
        f, g = g, f
        drag[k], lift[k] = fx, fy
    c = 0.5 * u0 * u0 * D
    cl, cd = lift / c, drag / c
    rho = f.sum(0); vx = (f * CX[:, None, None]).sum(0) / rho; vy = (f * CY[:, None, None]).sum(0) / rho
    np.savez_compressed(f'{OUT}/re{re:g}-D{D}.npz', cl=cl[::20].astype('f4'), cd=cd[::20].astype('f4'),
                        vx=vx.astype('f4'), vy=vy.astype('f4'), solid=solid, meta=np.array([re, D, u0, nx, ny, x0, y0, n]))
    tail = cl[int(n * .75):]; tail = tail - tail.mean()
    amp = float((tail.max() - tail.min()) / 2)
    st = None
    if amp > 1e-3:                              # frequency from up-crossings of the lift
        z = np.where((tail[:-1] < 0) & (tail[1:] >= 0))[0]
        st = float(D / u0 * (len(z) - 1) / (z[-1] - z[0])) if len(z) > 2 else None
    r = dict(re=re, D=D, amp=amp, st=st, cd=float(cd[int(n * .75):].mean()), secs=round(time.time() - t0, 1))
    json.dump(r, open(f'{OUT}/re{re:g}-D{D}.json', 'w')); print(r, flush=True)


# where the small oscillation is still a clean exponential: after the first transient, before it saturates (time in D/U)
WINDOW = {42.0: (80, 250), 44.0: (100, 300), 46.0: (140, 285), 48.0: (60, 200), 50.0: (60, 140)}


def growth(re):
    """Rate at which the lift's oscillation grows (+) or dies away (-), per D/U: slope of log(peak height)."""
    from scipy.signal import find_peaks
    d = np.load(f'{OUT}/re{re:g}-D16.npz'); D, u0 = d['meta'][1:3]
    cl = d['cl'].astype(float); t = np.arange(len(cl)) * 20 * u0 / D
    cl = cl - np.convolve(np.pad(cl, 200, mode='edge'), np.ones(401) / 401, 'valid')
    p, _ = find_peaks(np.abs(cl), distance=40); t, a = t[p], np.abs(cl[p]); lo, hi = WINDOW[re]; m = (t > lo) & (t < hi)
    return float(np.polyfit(t[m], np.log(a[m]), 1)[0])


def fit():
    """The onset is where the growth rate crosses zero. (Amplitudes mislead here: close to the onset a run takes hundreds of D/U to settle.)"""
    import glob
    runs = sorted((json.load(open(f)) for f in glob.glob(f'{OUT}/re*-D16.json')), key=lambda r: r['re'])
    for r in runs:
        if r['amp'] < .01: r['st'] = None       # a dying oscillation has no beat worth quoting
    g = [(re, growth(re)) for re in sorted(WINDOW) if os.path.exists(f'{OUT}/re{re:g}-D16.npz')]
    k, c = np.polyfit(*zip(*g), 1)
    at = {r['re']: r for r in runs}
    squeeze = 1 / (1 - 1 / 24)                  # mean speed between the cylinder and its neighbours, inlet speed = 1
    d = dict(onset=round(-c / k, 2), slope=float(k), growth=[[re, round(v, 5)] for re, v in g], st100=round(at[100.0]['st'], 4), cd100=round(at[100.0]['cd'], 3),
             squeeze=round(squeeze, 4), onset_gap=round(-c / k * squeeze, 1), st100_gap=round(at[100.0]['st'] / squeeze, 4),
             domain='30 D x 24 D, periodic sides, D = 16 cells, u0 = 0.08', runs=[{q: r[q] for q in ('re', 'amp', 'st', 'cd')} for r in runs])
    json.dump(d, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'flow.json'), 'w'), indent=1)
    print({q: d[q] for q in d if q != 'runs'})


if __name__ == '__main__':
    if sys.argv[1] == 'run':
        run(float(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 16, turns=float(sys.argv[4]) if len(sys.argv) > 4 else 150)
    elif sys.argv[1] == 'fit':
        fit()
