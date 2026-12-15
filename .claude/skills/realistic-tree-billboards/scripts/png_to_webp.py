"""Chuyển ảnh billboard PNG (render từ Blender) sang WebP và in sẵn các dòng cho TREE_BILLBOARDS.

Dùng:  python png_to_webp.py "<thư mục assets/trees>" [--delete-png]

- Đọc <dir>/_meta.json do blender_render_billboard.py ghi.
- Ghi <name>.webp cạnh mỗi <name>.png (chất lượng 88, giữ kênh alpha).
- In các dòng JS dán vào mảng TREE_BILLBOARDS trong src/forest.js.
- --delete-png: xoá PNG và _meta.json sau khi chuyển xong (scripts/prepare-web.mjs chép
  toàn bộ assets/ vào bản build Android, nên file trung gian làm APK nặng thêm vô ích).
"""
import json
import os
import sys

from PIL import Image


def main():
    # Console Windows mặc định cp1252 không in được tiếng Việt
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    d = sys.argv[1]
    delete_png = '--delete-png' in sys.argv[2:]
    meta_path = os.path.join(d, '_meta.json')
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}

    for name in sorted(meta) or sorted(f[:-4] for f in os.listdir(d) if f.endswith('.png')):
        png = os.path.join(d, name + '.png')
        if not os.path.exists(png):
            print(f'skip {name}: no PNG')
            continue
        im = Image.open(png).convert('RGBA')
        out = os.path.join(d, name + '.webp')
        # method=4: nhanh hơn method=6 nhiều lần, dung lượng gần như bằng
        im.save(out, 'WEBP', quality=88, method=4)
        print(f'{name}: {os.path.getsize(png) // 1024} KB PNG -> {os.path.getsize(out) // 1024} KB WebP {im.size}')

    if meta:
        print('\n// Dán vào TREE_BILLBOARDS trong src/forest.js:')
        for name in sorted(meta):
            m = meta[name]
            print(f"  {{ file: '{name}', w: {m['w']}, h: {m['h']}, base: {m['base']}, cx: {m['cx']} }},")

    if delete_png:
        for name in sorted(meta) or []:
            p = os.path.join(d, name + '.png')
            if os.path.exists(p) and os.path.exists(os.path.join(d, name + '.webp')):
                os.remove(p)
        if os.path.exists(meta_path):
            os.remove(meta_path)
        print('\nĐã xoá PNG và _meta.json.')


if __name__ == '__main__':
    main()
