---
name: realistic-tree-billboards
description: Quy trình thêm/đổi cây chân thực cho rừng trong game Throw Axe - lấy model cây Poly Haven (CC0) qua Blender MCP, render thành ảnh billboard nền trong suốt, chuyển WebP, khai báo trong src/forest.js và trồng trong src/assets.js. Dùng skill này mỗi khi người dùng muốn thêm loài cây, đổi cây, làm rừng chân thực hơn, thêm cây Poly Haven, tạo model cây/bụi/cây con cho game, hoặc nói những câu như "thêm cây", "cây thật hơn", "rừng nguyên sinh", "đổi loại cây", "tạo model cây bằng Blender/Meshy" - kể cả khi họ không nhắc tới billboard.
---

# Cây chân thực cho rừng Throw Axe (billboard từ Poly Haven)

## Vì sao làm theo cách này

Người dùng muốn **độ chân thực, không phải low-poly**. Họ đã từ chối cây low-poly dựng bằng code. Model cây thật của Poly Haven nặng 0,5–7 triệu tam giác mỗi cây và không có bản LOD nhẹ, còn rừng có khoảng 440 cây và game chạy cả trên Android. Vì thế mỗi loài cây được **render trong Blender thành một ảnh nền trong suốt**. Trong game, ảnh đó là một tấm phẳng (billboard) xoay quanh trục đứng về phía camera:

- Cả rừng chỉ tốn khoảng 7 draw call và 2 tam giác mỗi cây.
- Ở pass đổ bóng, tấm ảnh xoay về phía mặt trời nên bóng có đúng hình tán lá.

Đừng thay billboard bằng model 3D đầy đủ, cũng đừng quay lại low-poly, trừ khi người dùng yêu cầu.

Meshy (`generate_3d`) chỉ dùng khi người dùng có credit. Lần trước tài khoản báo "Insufficient funds". Ngoài ra Meshy cũng trả về model nặng, nên vẫn phải đi qua bước render billboard này.

## Các file liên quan

- `src/forest.js`: mảng `TREE_BILLBOARDS` (kích thước khung ảnh của từng loài) và `createTreeBillboardMesh`, gồm vật liệu billboard, gió và bóng.
- `src/assets.js`: đoạn "Rừng nguyên sinh chân thực". Mảng `SPECIES` lấy từ `TREE_BILLBOARDS`, chứa chiều cao trong game (`h`) và tỉ lệ xuất hiện (`w`). Đoạn này còn xử lý rải cây, giữ khoảng trống quanh đường ném và vùng bia, và tạo hộp va chạm.
- `src/scene.js`: `terrainShaderUniforms.uTreeTint`, độ sáng nhân vào ảnh cây theo ngày/đêm và thời tiết.
- `assets/trees/*.webp`: ảnh billboard. Chỉ giữ WebP trong repo.
- `scripts/blender_render_billboard.py` (trong thư mục skill này): cài scene render và hàm `render_tree`.
- `scripts/png_to_webp.py` (trong thư mục skill này): chuyển ảnh PNG sang WebP và in sẵn các dòng cho `TREE_BILLBOARDS`.

## Quy trình

### 1. Kiểm tra Blender MCP

Gọi `mcp__blender__get_addon_status`.

- **Không kết nối được:** nhờ người dùng mở Blender, nhấn N trong 3D Viewport, chọn tab MCP for Blender, rồi bấm Start MCP Server.
- **`polyhaven: off`:** thư viện miễn phí, không cần tài khoản, nên có thể tự bật:
  `bpy.context.preferences.addons['addon'].preferences.use_polyhaven = True`
- **Lần gọi đầu báo `WinError 10053`:** gọi lại một lần, thường là do kết nối cũ đã bị ngắt.
- **Addon cũ** (protocol thấp hơn mức server mong đợi): xem mục "Cập nhật addon" ở cuối file.

### 2. Chọn cây trên Poly Haven

Gọi `mcp__blender__search_assets` với `source="polyhaven"`, `asset_type="models"`, `previews=6`. Các cây đã dùng:

- `fir_tree_01`: 3 biến thể a/b/c
- `pine_tree_01`: 3 biến thể a/b/c
- `jacaranda_tree`: cây lá rộng

Một số ứng viên hợp với rừng: `fir_sapling_medium` và `pine_sapling_medium` (cây con tầng dưới), `tree_small_02`. Tránh `island_tree_*`, vì model có kèm một bãi cát dưới gốc.

### 3. Nhập từng bộ cây, render, rồi xoá

Cây Poly Haven rất nặng (nhập fir_tree_01 bản 1k ra 3 object, tổng khoảng 7 triệu tam giác). Vì vậy làm **từng bộ một**:

1. `mcp__blender__import_asset(source="polyhaven", id=..., asset_type="models", resolution="1k")`. Bản 1k là đủ, vì ảnh render chỉ cao 1024 px.
2. **Lần đầu trong phiên Blender:** chạy script cài đặt bằng `execute_blender_code`:
   ```python
   exec(open(r"<repo>\.claude\skills\realistic-tree-billboards\scripts\blender_render_billboard.py", encoding="utf-8").read())
   ```
   Script này cài sẵn:
   - Cycles, nền trong suốt, view transform Standard
   - Ánh sáng trời mềm và camera ortho tên `BB_Cam`
   - Hàm `render_tree`, đăng ký vào `bpy.app.driver_namespace`

   Trước khi chạy, sửa biến `OUT` trong script nếu repo nằm ở chỗ khác.
3. **Render mỗi cây bằng một lệnh riêng**, vì lệnh MCP bị ngắt sau khoảng 180 giây. Một cây nặng mất 30–150 giây với 24 sample:
   ```python
   import bpy; print(bpy.app.driver_namespace['render_tree'](bpy.data.objects['pine_tree_01_a_LOD0'], 'pine_a'))
   ```
   - Tên object có dạng `<id>_<biến thể>_LOD0`. Liệt kê các object mesh trong scene để lấy đúng tên.
   - **Nếu lệnh bị timeout:** Blender vẫn tiếp tục render. Đừng gửi lại lệnh ngay. Hãy kiểm tra file PNG và `_meta.json` trong `assets/trees/` trước.
   - Muốn có thêm biến thể từ cùng một cây, render lại với `rot_z=math.radians(90)` để lấy góc nhìn từ bên hông.
4. Xem nhanh một ảnh PNG bằng Read để chắc rằng cây nằm trọn trong khung và nền trong suốt.
5. Xoá bộ cây vừa render rồi dọn dữ liệu thừa trước khi nhập bộ tiếp theo, để Blender không hết RAM:
   ```python
   for o in [o for o in bpy.data.objects if o.name.startswith('pine_tree_01')]: bpy.data.objects.remove(o, do_unlink=True)
   bpy.ops.outliner.orphans_purge(do_recursive=True)
   ```

### 4. Chuyển sang WebP

```powershell
python ".claude/skills/realistic-tree-billboards/scripts/png_to_webp.py" "assets/trees" --delete-png
```

- Mỗi ảnh còn khoảng 100–360 KB.
- Chạy lệnh này ở chế độ nền, hoặc đặt timeout dài, nếu có nhiều ảnh lớn.
- Script in sẵn các dòng `{ file, w, h, base, cx }` để dán vào bước tiếp theo.
- Nhớ giữ cờ `--delete-png`. `scripts/prepare-web.mjs` chép toàn bộ `assets/` vào bản build Android, nên PNG trung gian sẽ làm APK nặng vô ích.

### 5. Khai báo và trồng cây trong game

1. Dán các dòng vừa in vào `TREE_BILLBOARDS` trong `src/forest.js`.
2. Chỉnh `SPECIES` trong `src/assets.js` nếu loài mới cần chiều cao (`h`, tính bằng mét) hoặc tỉ lệ xuất hiện (`w`) khác. Mức hiện tại:
   - Cây kim (fir, pine): cao 22–38 m.
   - Cây tán rộng (jacaranda): cao 16–24 m, tỉ lệ 0.7.
   - Cây con (sapling): khoảng 6–12 m.
3. Giữ nguyên các ràng buộc rải cây sẵn có:
   - Thân cây cách tâm đường tối thiểu 6,2 m.
   - Tán cây không chìa vào vùng `|x| <= 3`, là nơi bia Arcade xuất hiện.
   - Chừa khoảng trống sau lưng người chơi.
   - Giữ khoảng cách tối thiểu giữa các cây và giữa cây với đá.

### 6. Kiểm tra trong trình duyệt

1. Dev server chạy ở `http://localhost:8765` (`node server.js`, cấu hình `axe-throwing` trong `.claude/launch.json`). Nếu cổng đã bận vì có phiên khác đang chạy server, chỉ cần `navigate` tới địa chỉ đó.
2. Vào Practice và chọn Level 1. Dùng `find` để lấy ref của nút, vì kích thước khung trình duyệt có thể thay đổi giữa các lần chạy.
3. Chụp màn hình và đọc console. Cần thấy:
   - Cây đứng đúng trên mặt đất, không lơ lửng, không bị cắt.
   - Không chắn vùng bia.
   - **Bóng lá lốm đốm đổ lên mặt đường.**

## Những lỗi đã gặp (đọc trước khi sửa code billboard)

- **Mất bóng cây:** three.js r128 *không truyền `viewMatrix`* cho `MeshDepthMaterial` (vật liệu dùng ở pass đổ bóng), nên tấm ảnh bị co về một điểm. Shader billboard trong `forest.js` vì thế dùng `modelViewMatrix`. Cách này chỉ đúng vì InstancedMesh đặt tại gốc toạ độ, với `matrixWorld` là ma trận đơn vị. Đừng di chuyển mesh và đừng đổi lại thành `viewMatrix`.
- **Ảnh cây bị tối:** renderer dùng mã hoá màu tuyến tính (không đặt `outputEncoding`), nên **không** đặt `texture.encoding = sRGBEncoding` cho ảnh cây.
- **Màu nhạt hoặc lệch:** render trong Blender phải dùng view transform `Standard`, không dùng AgX hay Filmic. Lệnh đặt `look = 'None'` sẽ báo lỗi enum trên Blender 5.3, cứ bỏ qua dòng đó.
- **Ánh sáng ngày/đêm:** ảnh đã chứa sẵn sáng tối, nên game chỉ nhân thêm `uTreeTint` (tính từ `hemi` và `sun` mỗi frame trong `scene.js`). Không dùng vật liệu có tính ánh sáng (Lambert, Toon) cho billboard.
- **Line ending:** các file trong `src/` dùng CRLF (`core.autocrlf=true`). Nếu sửa file bằng Python hoặc `sed`, hãy kiểm tra lại bằng `file src/assets.js` và chuyển về CRLF, kẻo diff phình to cả file.
- **Cảnh hơi lệch tông:** cỏ, đá và mặt đường vẫn theo phong cách toon, nên cạnh cây thật sẽ hơi lệch. Hãy nói rõ điều này với người dùng thay vì tự đổi phong cách mặt đất.

## Cập nhật addon MCP for Blender (khi status báo addon cũ)

1. Gọi `get_addon_status(update=True)` để cập nhật server.
2. Nếu addon báo "Not installed", lý do là Blender được cài từ **Microsoft Store**. Thư mục addon thật nằm trong vùng ảo hoá của Store:
   `%LOCALAPPDATA%\Packages\BlenderFoundation.Blender_<id>\LocalCache\Roaming\Blender Foundation\Blender\<ver>\scripts\addons`.
   Tìm file `addon.py` trong đó, rồi chạy:
   ```powershell
   $env:UV_LINK_MODE='copy'; $env:BLENDERMCP_ADDONS_DIR='<thư mục trên>'; uvx --no-cache mcp-for-blender install-addon
   ```
   `UV_LINK_MODE=copy` cùng `--no-cache` giúp tránh lỗi khoá file `pywin32` (os error 32).
3. Nhờ người dùng tắt rồi bật lại addon (hoặc khởi động lại Blender), bấm Start MCP Server, sau đó khởi động lại app Claude. Chỉ bật một mục "MCP for Blender".
4. Ở addon 2.7, API key (ví dụ của Meshy) nằm trong **Preferences → Add-ons → MCP for Blender**, không còn ở panel N. **Không tự điền key**, kể cả khi người dùng dán key vào chat. Hãy để người dùng tự nhập, và khuyên họ thu hồi key nếu đã dán vào chat.
