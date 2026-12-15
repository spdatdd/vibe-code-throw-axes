"""Tạo texture rìu chân thực cho game Throw Axe.

Dùng:  python make_axe_textures.py <out_dir> <oak_diffuse.png> <oak_displacement.png>

- steel_color / steel_normal : thép rèn (vảy rèn sẫm, vết búa lõm, xước dọc lưỡi), tự sinh bằng nhiễu, lặp liền mạch
- wood_color / wood_normal   : gỗ cán rìu từ ảnh vân gỗ thật oak_veneer_03 (Poly Haven, CC0)
Ghi WebP 512x512.
"""
import os
import sys

import numpy as np
from PIL import Image

rng = np.random.default_rng(11)
N = 512


def tile_noise(scale, octaves=4, persistence=0.55):
    """Nhiễu giá trị lặp liền mạch (tileable) bằng cách nội suy lưới ngẫu nhiên có bọc biên."""
    out = np.zeros((N, N))
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        g = scale * (2 ** o)
        grid = rng.random((g, g))
        ys = np.linspace(0, g, N, endpoint=False)
        y0 = np.floor(ys).astype(int); fy = ys - y0
        fy = fy * fy * (3 - 2 * fy)
        a = grid[y0 % g][:, y0 % g]; b = grid[y0 % g][:, (y0 + 1) % g]
        c = grid[(y0 + 1) % g][:, y0 % g]; d = grid[(y0 + 1) % g][:, (y0 + 1) % g]
        fx = fy[None, :]; fyy = fy[:, None]
        out += amp * ((a * (1 - fx) + b * fx) * (1 - fyy) + (c * (1 - fx) + d * fx) * fyy)
        tot += amp; amp *= persistence
    return out / tot


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)   # quy ước OpenGL (+Y lên) như three.js
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8))


def save(img, out, name, q=86):
    img.save(os.path.join(out, name + '.webp'), 'WEBP', quality=q, method=4)
    print(name, os.path.getsize(os.path.join(out, name + '.webp')) // 1024, 'KB')


def steel(out):
    base = tile_noise(4, 5)
    scale_ = tile_noise(6, 4)
    # vết búa: nhiều lõm tròn nông
    hammer = np.zeros((N, N))
    yy, xx = np.mgrid[0:N, 0:N]
    for _ in range(220):
        cx, cy, r = rng.integers(0, N), rng.integers(0, N), rng.uniform(10, 26)
        dxw = np.minimum(abs(xx - cx), N - abs(xx - cx)); dyw = np.minimum(abs(yy - cy), N - abs(yy - cy))
        d2 = (dxw ** 2 + dyw ** 2) / (r * r)
        hammer -= np.where(d2 < 1, (1 - d2) ** 2, 0) * rng.uniform(0.4, 1.0)
    # xước mảnh gần ngang
    scr = np.zeros((N, N))
    for _ in range(160):
        y = rng.integers(0, N); x0 = rng.integers(0, N); ln = rng.integers(20, 140); sl = rng.uniform(-0.15, 0.15)
        xs = (x0 + np.arange(ln)) % N; ys = (y + (np.arange(ln) * sl).astype(int)) % N
        scr[ys, xs] = rng.uniform(0.4, 1.0)
    lum = 0.42 + 0.10 * (base - 0.5) - 0.20 * np.clip((scale_ - 0.55) * 4, 0, 1) + 0.12 * scr
    col = np.stack([lum * 0.97, lum * 0.99, lum * 1.03], -1)
    save(Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)), out, 'steel_color')
    save(normal_from_height(hammer * 0.6 + base * 0.8 - scr * 0.3, 1.3), out, 'steel_normal', 80)


def wood(out, diff_png, disp_png):
    d = Image.open(diff_png).convert('RGB').resize((N, N), Image.LANCZOS)
    save(d, out, 'wood_color')
    h = np.asarray(Image.open(disp_png).convert("L").resize((N, N), Image.LANCZOS), dtype=np.float64)
    h = (h - h.mean()) / max(h.std(), 1e-6) * 0.04   # ảnh độ cao gốc rất phẳng: chuẩn hoá biên độ
    save(normal_from_height(h, 6.0), out, 'wood_normal', 80)


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    o = sys.argv[1]
    os.makedirs(o, exist_ok=True)
    steel(o)
    wood(o, sys.argv[2], sys.argv[3])
