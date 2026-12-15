"""Thêm vết rìu bổ (bia đã dùng nhiều lần) vào ảnh bake mặt bia, rồi xuất WebP cho game.

Dùng:  python add_axe_marks.py "<repo>/assets/target" [--marks 70] [--seed 7] [--delete-png]

Đọc face_color.png, face_normal.png, back_color.png (bake từ Blender, 1024x1024, tâm bia ở giữa ảnh,
mép bia = mép ảnh). Ghi face_color.webp, face_normal.webp, back_color.webp.
Vết bổ: khe mảnh gần thẳng đứng (lưỡi rìu dựng đứng khi ném qua vai), dày ở giữa bia, kèm viền dăm gỗ sáng;
normal map được khắc rãnh tương ứng để ánh sáng bắt vào vết bổ.
"""
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter


def arg(name, default):
    if name in sys.argv:
        return type(default)(sys.argv[sys.argv.index(name) + 1])
    return default


def main():
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    d = sys.argv[1]
    n_marks = arg('--marks', 40)
    rnd = random.Random(arg('--seed', 7))

    col = Image.open(os.path.join(d, 'face_color.png')).convert('RGB')
    nor = Image.open(os.path.join(d, 'face_normal.png')).convert('RGB')
    W, H = col.size
    cx, cy = W / 2, H / 2

    dark = Image.new('L', col.size, 0)      # khe bổ
    light = Image.new('L', col.size, 0)     # dăm gỗ sáng hai bên khe
    groove = Image.new('L', col.size, 128)  # độ cao: 128 = phẳng
    dd, dl, dg = ImageDraw.Draw(dark), ImageDraw.Draw(light), ImageDraw.Draw(groove)

    for _ in range(n_marks):
        # rơi nhiều quanh tâm (người chơi nhắm vào hồng tâm), thưa dần ra mép
        r = abs(rnd.gauss(0, W * 0.17))
        if r > W * 0.46:
            continue
        a = rnd.uniform(0, 2 * math.pi)
        x, y = cx + r * math.cos(a), cy + r * math.sin(a)
        L = rnd.uniform(0.03, 0.065) * W
        tilt = math.radians(rnd.gauss(0, 14))
        dx, dy = math.sin(tilt) * L / 2, math.cos(tilt) * L / 2
        w = rnd.uniform(1.5, 3.5)
        p0, p1 = (x - dx, y - dy), (x + dx, y + dy)
        nx, ny = math.cos(tilt), -math.sin(tilt)   # pháp tuyến ngang của khe
        for s in (-1, 1):
            off = (w + 1.5) * s
            dl.line([(p0[0] + nx * off, p0[1] + ny * off), (p1[0] + nx * off, p1[1] + ny * off)],
                    fill=int(rnd.uniform(70, 140)), width=max(1, int(w * 0.8)))
        dd.line([p0, p1], fill=int(rnd.uniform(170, 235)), width=int(w))
        dg.line([p0, p1], fill=40, width=int(w + 1))

    dark = dark.filter(ImageFilter.GaussianBlur(0.8))
    light = light.filter(ImageFilter.GaussianBlur(1.2))
    col = Image.composite(Image.new('RGB', col.size, (225, 196, 150)), col, light)
    col = Image.composite(Image.new('RGB', col.size, (38, 22, 10)), col, dark)

    # khắc rãnh vào normal map từ ảnh độ cao (đạo hàm Sobel thô)
    g = groove.filter(ImageFilter.GaussianBlur(1.5)).load()
    npx = nor.load()
    k = 2.5
    for yy in range(1, H - 1):
        for xx in range(1, W - 1):
            gx = g[xx + 1, yy] - g[xx - 1, yy]
            gy = g[xx, yy + 1] - g[xx, yy - 1]
            if gx == 0 and gy == 0:
                continue
            r_, g_, b_ = npx[xx, yy]
            nx_ = (r_ / 255 * 2 - 1) - gx / 255 * k
            ny_ = (g_ / 255 * 2 - 1) + gy / 255 * k   # ảnh lật trục Y so với UV
            nz_ = max(0.2, b_ / 255 * 2 - 1)
            ln = math.sqrt(nx_ * nx_ + ny_ * ny_ + nz_ * nz_)
            npx[xx, yy] = (int((nx_ / ln * 0.5 + 0.5) * 255), int((ny_ / ln * 0.5 + 0.5) * 255), int((nz_ / ln * 0.5 + 0.5) * 255))

    col.save(os.path.join(d, 'face_color.webp'), 'WEBP', quality=88, method=4)
    nor.save(os.path.join(d, 'face_normal.webp'), 'WEBP', quality=80, method=4)
    back = Image.open(os.path.join(d, 'back_color.png')).convert('RGB')
    back.save(os.path.join(d, 'back_color.webp'), 'WEBP', quality=88, method=4)
    for f in ('face_color', 'face_normal', 'back_color'):
        print(f, os.path.getsize(os.path.join(d, f + '.webp')) // 1024, 'KB')
    if '--delete-png' in sys.argv:
        for f in ('face_color', 'face_normal', 'back_color'):
            os.remove(os.path.join(d, f + '.png'))
        print('Đã xoá PNG.')


if __name__ == '__main__':
    main()
