# Kế hoạch cập nhật tiếp theo (next-update)

## So sánh với game cùng thể loại

Thể loại của game: **Physics-based throwing / target hitting** (ném vật thể vật lý vào bia),
cụ thể là nhóm **ném rìu / ném dao**.

### Đối thủ cùng thể loại

| Nhóm | Game tiêu biểu | Cơ chế cốt lõi |
| --- | --- | --- |
| Ném dao | Knife Hit / Knife Hit 2 (Ketchapp), Knife Master, Blade Bound | Ném dao cắm vào khúc gỗ xoay, tránh trúng dao đã cắm |
| Ném rìu | Axe Throw, Axe Throwing Master, Axe Throwing Simulator (VR), Stickman Axe | Ném rìu cắm vào bia |
| Ném đồ vật / flip | Bottle Flip 3D, Throwy, Will It Flip | Ném/lật vật thể vào đích |
| Bắn/chém vật lý | Fruit Ninja, iSlash, Angry Birds | Vật lý vui nhộn, cơ chế khác |

### Bảng so sánh chi tiết

| Tiêu chí | Axe Throwing (dự án này) | Knife Hit 2 (Ketchapp) | Axe Throwing Simulator (VR) | Axe Throw (casual mobile) |
| --- | --- | --- | --- | --- |
| Nền tảng | Web + APK Android (Capacitor) | iOS/Android | PC VR (Steam) | iOS/Android |
| Engine/Tech | Three.js r128, ES Modules, GLB + Meshopt | Unity | Unity, VR | Unity/Godot |
| Vật lý | Đạn đạo parabol, linear drag, moment of inertia, angular impulse khi lệch tâm, AABB + compound collider, sub-stepping chống tunneling | Đơn giản (góc cắm + xoay) | Chân thực hơn (VR tracking) | Đơn giản, arcade |
| Điều kiện cắm | Kiểm tra góc lưỡi (`STICK_COS`) – chỉ cắm khi lưỡi hướng vào bia | Trúng vùng là cắm | Theo lực & góc tay thật | Trúng là cắm |
| Vũ khí | 3 loại (Viking/Double/Tomahawk) khác mass, tipZ/tipY → quỹ đạo riêng | 1 loại + skin | Nhiều loại rìu | Vài skin |
| Độ khó / màn | 10 màn: tĩnh → xoay → xoay+dọc → ray ngang di động; khoảng cách 15→32m | Endless, tăng tốc xoay | Sandbox, không màn | Endless/level |
| Điểm & combo | Vòng 100/50/25/10 + Bullseye +50, combo x1.5/x2, thưởng rìu thừa | Điểm theo số dao + combo | Không tính điểm chuẩn | Combo đơn giản |
| Đồ họa | 3D toon-shader, đổ bóng, môi trường GLB, 3 mức Low/Med/High | 2D phẳng | 3D VR chân thực | 3D low-poly |
| Chế độ chơi | Challenge (1–10) + Practice (chọn màn) | Endless + boss | Sandbox + mini-game | Endless |
| Tính năng độc đáo | Photo Mode, Replay xuất `.webm`, camera theo rìu slow-motion (time dilation 0.42), chu kỳ ngày/đêm + 5 thời tiết, joystick cảm ứng | Không có | Không có | Không có |
| Monetization | Không (offline, không quảng cáo/IAP) | Quảng cáo + IAP | Mua game | Quảng cáo + IAP |
| Kỹ thuật | Sub-stepping, object pooling (giới hạn 5 rìu), vòng đời app (pause khi ẩn), Back button Android | – | – | – |

### Kết luận so sánh

- **Mạnh hơn**: vật lý chiều sâu cao nhất trong nhóm casual (drag, angular impulse, kiểm tra góc lưỡi,
  compound collider); giàu tính năng "pro" (Photo Mode, Replay xuất video, slow-motion, ngày/đêm + thời tiết);
  offline 100% không quảng cáo/IAP; tiến trình màn có thiết kế thay vì endless vô hồn.
- **Yếu hơn**: nhịp "hook" ngắn hạn kém Knife Hit (1 chạm, chết nhanh, retry tức thì) → dễ hết nội dung;
  chưa có meta-progression (skin/mở khóa/thành tựu); chỉ 1 địa điểm/bia; hiệu năng web phụ thuộc thiết bị.
- **Định vị**: phân khúc "premium-feel casual" – cảm giác mô phỏng chân thực + nhiều tiện ích mà đối thủ
  mobile không có, đổi lại kém yếu tố endless gây nghiện.

## Lộ trình gợi ý (ưu tiên giảm dần)

1. **Endless mode + bảng điểm online** — bù điểm yếu "hook" của Knife Hit (chơi vô hạn, độ khó tăng dần, retry nhanh).
2. **Meta-progression** — mở khóa rìu/skin/bia, thành tựu để tăng thời gian chơi dài hạn.
3. **Thêm bối cảnh/bia mới** — mở rộng nội dung (địa điểm khác nhau) để đa dạng hơn VR sim.

> Ghi chú: nội dung so sánh dựa trên mã nguồn hiện tại (`readme.md`, `constants.js`, `game.js`, `i18n.js`,
> `note_physic_system.md`). Các game đối thủ mô tả theo đặc điểm phổ biến của thể loại, không phải thông số chính thức.
