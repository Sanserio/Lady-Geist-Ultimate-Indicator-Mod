"""Generates the Geist Ult Aura sprites (RGBA PNG, power-of-two sizes) and a preview composite.

usage: make_textures.py <out_dir> [preview.png]
env GA_INTENSITY (default 1.0): >1 makes every sprite more opaque and brighter (the "Intense" version)
"""
import os, sys
import numpy as np
from PIL import Image

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)
INTENSITY = float(os.environ.get("GA_INTENSITY", "1.0"))

DEEP = np.array([8, 120, 45], float)
MID = np.array([40, 230, 100], float)
MINT = np.array([190, 255, 210], float)
if INTENSITY > 1.0:                      # vivid, saturated palette for the Intense version
    DEEP = np.array([0, 150, 40], float)
    MID = np.array([20, 255, 80], float)
    MINT = np.array([150, 255, 175], float)


def value_noise(h, w, cells_y, cells_x, seed):
    r = np.random.default_rng(seed)
    g = r.random((cells_y + 2, cells_x + 2))
    y = np.linspace(0, cells_y, h, endpoint=False)
    x = np.linspace(0, cells_x, w, endpoint=False)
    yi, xi = np.floor(y).astype(int), np.floor(x).astype(int)
    fy, fx = y - yi, x - xi
    fy = fy * fy * (3 - 2 * fy); fx = fx * fx * (3 - 2 * fx)
    a = g[yi][:, xi]; b = g[yi][:, xi + 1]; c = g[yi + 1][:, xi]; d = g[yi + 1][:, xi + 1]
    top = a + (b - a) * fx[None, :]; bot = c + (d - c) * fx[None, :]
    return top + (bot - top) * fy[:, None]


def fbm(h, w, cy, cx, seed, octaves=4):
    s, amp, tot = 0, 1.0, 0
    for o in range(octaves):
        s = s + amp * value_noise(h, w, cy * 2 ** o, cx * 2 ** o, seed + o * 13)
        tot += amp; amp *= 0.5
    return s / tot


def colorize(t, alpha):
    """t in 0..1 -> deep green .. mint; returns uint8 RGBA (straight alpha)."""
    t = np.clip(t + (INTENSITY - 1.0) * 0.12, 0, 1)[..., None]    # a little brighter
    alpha = np.asarray(alpha) * INTENSITY
    c = np.where(t < 0.5, DEEP + (MID - DEEP) * (t / 0.5), MID + (MINT - MID) * ((t - 0.5) / 0.5))
    rgba = np.concatenate([c, (np.clip(alpha, 0, 1) * 255)[..., None]], axis=-1)
    return Image.fromarray(rgba.astype(np.uint8), "RGBA")


def body_width(v):
    """half-width of a stylised body silhouette at height v (0 = top of head, 1 = feet), in u units."""
    pts = [(0.00, 0.06), (0.03, 0.14), (0.08, 0.17), (0.13, 0.16), (0.17, 0.24), (0.22, 0.33), (0.32, 0.35),
           (0.45, 0.30), (0.58, 0.34), (0.75, 0.40), (0.92, 0.43), (1.00, 0.40)]
    vs, ws = zip(*pts)
    return np.interp(v, vs, ws)


def silhouette_field(H, W, seed, wobble=0.07, flame=0.16):
    v = np.linspace(-0.30, 1.05, H)[:, None]
    u = np.linspace(-1, 1, W)[None, :]
    n = fbm(H, W, 6, 4, seed) - 0.5
    streak = fbm(H, W, 3, 10, seed + 99) - 0.5            # vertical streaks -> flame tongues
    hw = body_width(np.clip(v, 0, 1))
    d = np.abs(u) - hw + n * wobble
    # flames lick upward: stretch the outside region upward with streak noise, stronger near the top
    d = d - np.clip(streak, 0, None) * flame * (1.2 - v)
    # round off above the head / below the feet
    d = np.maximum(d, np.hypot(np.clip(-v, 0, None) * 1.4, np.clip(np.abs(u) - 0.0, 0, None) * 0.0) - 0.02)
    d = np.maximum(d, (v - 1.0) * 2.5)
    return u, v, d, n, streak


def warped(H, W, cy, cx, seed, warp=0.6):
    """domain-warped fbm: organic, smoky, not grid-like"""
    wx = fbm(H, W, 3, 3, seed + 1) - 0.5
    wy = fbm(H, W, 3, 3, seed + 2) - 0.5
    big = fbm(H * 2, W * 2, cy, cx, seed + 3)
    yy = np.clip((np.arange(H)[:, None] + wy * warp * H * 0.25).astype(int) * 2, 0, H * 2 - 1)
    xx = np.clip((np.arange(W)[None, :] + wx * warp * W * 0.25).astype(int) * 2, 0, W * 2 - 1)
    return big[yy, xx]


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def field_coords(H, W):
    # same vertical mapping as the CSS: head top at v=0 (90px of 405), feet at v=1
    v = np.linspace(-0.30, 1.05, H)[:, None]
    u = np.linspace(-1, 1, W)[None, :]
    return u, v


def envelope(u, v, spread):
    """wide, loose column of energy: widest around the body, tapering into flames above the head"""
    sig = spread * (0.55 + 0.45 * smooth(-0.3, 0.6, v))
    horiz = np.exp(-(u / sig) ** 2)
    vert = smooth(-0.32, 0.05, v) * (1 - smooth(0.85, 1.05, v))
    hollow = 0.18 + 0.82 * smooth(0.12, 0.50, np.abs(u))      # keep her face/body readable
    return horiz * vert * hollow


def aura_body(H=512, W=512):
    """abstract soul-energy field (no body outline)"""
    u, v = field_coords(H, W)
    n = warped(H, W, 3, 4, 11)
    m = warped(H, W, 6, 5, 23)
    env = envelope(u, v, 0.62)
    a = env * (0.25 + 1.1 * n ** 2) * (0.7 + 0.6 * m)
    t = 0.3 + 0.7 * np.clip(n * m * 1.6, 0, 1)
    return colorize(t, np.clip(a * 0.55, 0, 0.7))


def flames(seed, H=512, W=512):
    """loose flame tongues rising through the whole field, no fixed shape"""
    u, v = field_coords(H, W)
    ridge = 1 - np.abs(2 * warped(H, W, 2, 7, seed, warp=0.9) - 1)
    tongues = ridge ** 3.2 * (0.55 + 0.45 * warped(H, W, 3, 2, seed + 17))
    lift = smooth(-0.30, 0.5, v + 0.25 * (fbm(H, W, 1, 6, seed + 9) - 0.5))   # uneven flame heights
    env = envelope(u, v, 0.70) * lift
    a = np.clip(tongues * env * 1.8, 0, 0.9)
    t = 0.4 + 0.6 * tongues
    return colorize(t, a)

def wisp(H=128, W=64):
    y = np.linspace(0, 1, H)[:, None]; x = np.linspace(-1, 1, W)[None, :]
    n = fbm(H, W, 6, 3, 31) - 0.5
    width = 0.15 + 0.55 * np.sin(np.clip(y, 0, 1) * np.pi) ** 0.8 * (0.4 + 0.6 * y)
    d = np.abs(x + n * 0.35 * (1 - y)) / np.maximum(width, 0.05)
    a = np.exp(-d ** 2 * 2.2) * np.sin(np.clip(y, 0, 1) * np.pi) ** 1.2
    a *= 0.75 + n * 0.8
    t = 0.45 + 0.55 * np.exp(-d ** 2 * 6) * y
    return colorize(t, np.clip(a, 0, 1))


def spark(S=32):
    y, x = np.mgrid[-1:1:S * 1j, -1:1:S * 1j]
    r = np.sqrt(x * x + y * y)
    core = np.exp(-(r / 0.16) ** 2)
    glint = np.exp(-(np.abs(x) / 0.05) ** 2) * np.exp(-(np.abs(y) / 0.7) ** 2) + \
            np.exp(-(np.abs(y) / 0.05) ** 2) * np.exp(-(np.abs(x) / 0.7) ** 2)
    halo = np.exp(-(r / 0.5) ** 2) * 0.45
    a = np.clip(core + glint * 0.8 + halo, 0, 1)
    return colorize(0.55 + 0.45 * np.clip(core + glint, 0, 1), a)


def ring(H=64, W=256):
    y, x = np.mgrid[-1:1:H * 1j, -1:1:W * 1j]
    r = np.sqrt(x * x + y * y)                            # ellipse because of the aspect
    line = np.exp(-((r - 0.82) / 0.05) ** 2)
    glow = np.exp(-((r - 0.82) / 0.18) ** 2) * 0.5
    a = np.clip(line + glow, 0, 1)
    return colorize(0.5 + 0.5 * line, a)


def glow(S=128):
    y, x = np.mgrid[-1:1:S * 1j, -1:1:S * 1j]
    r = np.sqrt(x * x + y * y)
    a = np.exp(-(r / 0.45) ** 2) * (r < 1)
    return colorize(0.4 + 0.6 * np.exp(-(r / 0.2) ** 2), a)


def mask(H=256, W=128):
    """opacity mask for the world-panel box: solid in the middle, soft fade at the sides, top and bottom"""
    y = np.linspace(0, 1, H)[:, None]; x = np.linspace(0, 1, W)[None, :]
    def ramp(v, a, b): return np.clip((v - a) / (b - a), 0, 1)
    a = ramp(y, 0.0, 0.06) * (1 - ramp(y, 0.84, 0.99)) * ramp(x, 0.0, 0.08) * (1 - ramp(x, 0.92, 1.0))
    a = a * a * (3 - 2 * a)
    rgba = np.zeros((H, W, 4), np.uint8); rgba[..., :3] = 255; rgba[..., 3] = (a * 255).astype(np.uint8)
    return Image.fromarray(rgba)

tex = {
    "aura_body": aura_body(),
    "aura_flames_a": flames(21),
    "aura_flames_b": flames(47),
    "aura_wisp": wisp(),
    "aura_spark": spark(),
    "aura_ring": ring(),
    "aura_glow": glow(),
    "aura_mask": mask(),
}
for k, img in tex.items():
    # keep one pixel at alpha 254 so the compiler doesn't treat any as opaque (they all have transparency anyway)
    img.save(os.path.join(out, k + ".png"))
print("wrote", ", ".join(tex))

if len(sys.argv) > 2:
    # rough preview: dark backdrop with a grey "Geist" silhouette and the layers composited
    W, H = 420, 620
    bg = Image.new("RGBA", (W, H), (40, 30, 30, 255))
    body = np.zeros((H, W)); vv = np.linspace(-0.30, 1.05, 560)
    sil = Image.new("RGBA", (W, H), (0, 0, 0, 0)); sa = np.zeros((H, W, 4), np.uint8)
    for i, vvv in enumerate(vv):
        if 0 <= vvv <= 1:
            hw = body_width(vvv) * 210 * 0.85
            row = int(40 + i); sa[row, int(210 - hw):int(210 + hw)] = (150, 140, 135, 255)
    bg.alpha_composite(Image.fromarray(sa, "RGBA"))
    def put(img, w, h, x, y, alpha=1.0):
        im = img.resize((w, h), Image.LANCZOS)
        if alpha < 1:
            arr = np.array(im); arr[..., 3] = (arr[..., 3] * alpha).astype(np.uint8); im = Image.fromarray(arr, "RGBA")
        bg.alpha_composite(im, (int(x), int(y)))
    put(tex["aura_body"], 560, 560, -70, 40, 0.9)
    put(tex["aura_flames_a"], 560, 560, -70, 30, 0.9)
    put(tex["aura_flames_b"], 560, 560, -70, 20, 0.6)
    for i in range(8):
        put(tex["aura_wisp"], 44, 88, 90 + i * 32, 120 + (i * 53) % 330, 0.8)
    for i in range(10):
        put(tex["aura_spark"], 22, 22, 70 + (i * 71) % 280, 80 + (i * 97) % 460)
    put(tex["aura_ring"], 360, 90, 30, 545, 0.9)
    bg.save(sys.argv[2])
    print("preview", sys.argv[2])
