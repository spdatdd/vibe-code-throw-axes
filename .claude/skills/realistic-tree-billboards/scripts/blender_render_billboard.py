# Chạy trong Blender qua mcp__blender__execute_blender_code (dán toàn bộ file làm `code`).
# Lần đầu: cài đặt scene render (camera ortho, ánh sáng trời mềm, nền trong suốt) và đăng ký hàm
# render_tree vào bpy.app.driver_namespace để các lần gọi sau dùng lại mà không phải dán lại code.
#
# Sau đó render từng cây MỘT lệnh một lần (mỗi lệnh MCP bị ngắt sau ~180 s):
#   import bpy; print(bpy.app.driver_namespace['render_tree'](bpy.data.objects['fir_tree_01_a_LOD0'], 'fir_a'))
#
# Mỗi lần render ghi <OUT>/<name>.png và cập nhật <OUT>/_meta.json với kích thước khung ảnh (m):
#   w, h  : bề rộng / cao của ảnh tính bằng mét
#   base  : phần ảnh nằm dưới gốc cây (m)
#   cx    : độ lệch thân cây so với tâm ảnh theo trục ngang (m)
# Đây đúng là các trường của TREE_BILLBOARDS trong src/forest.js.
import bpy, os, math, json, time
from mathutils import Vector

OUT = r"C:\Users\dat\Documents\Vibe code\Throw Axe\assets\trees"
os.makedirs(OUT, exist_ok=True)

sc = bpy.context.scene
try:
    sc.render.engine = 'CYCLES'
except TypeError as e:  # thông báo lỗi liệt kê các engine hợp lệ
    print('engine error:', e)
sc.cycles.samples = 24          # 24 đủ đẹp với denoise; 48 dễ vượt 180 s với cây 4–7 triệu tam giác
sc.cycles.use_denoising = True
sc.render.film_transparent = True
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'
sc.view_settings.view_transform = 'Standard'  # AgX/Filmic làm nhạt màu lá so với game (renderer tuyến tính)

# Ánh sáng: trời xanh nhạt đều + mặt trời mềm từ trên xuống, để ảnh không có hướng nắng rõ
# (hướng mặt trời trong game đổi theo giờ, ảnh có nắng gắt một bên sẽ lệch).
w = sc.world or bpy.data.worlds.new('World')
sc.world = w
w.use_nodes = True
bg = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
bg.inputs[0].default_value = (0.85, 0.9, 1.0, 1)
bg.inputs[1].default_value = 1.6
sun = bpy.data.objects.get('BB_Sun')
if not sun:
    ld = bpy.data.lights.new('BB_Sun', 'SUN')
    sun = bpy.data.objects.new('BB_Sun', ld)
    sc.collection.objects.link(sun)
sun.data.energy = 1.6
sun.data.angle = math.radians(30)
sun.rotation_euler = (math.radians(25), 0, math.radians(10))
for l in [o for o in bpy.data.objects if o.type == 'LIGHT' and o.name != 'BB_Sun']:
    l.hide_render = True

cam = bpy.data.objects.get('BB_Cam')
if not cam:
    cd = bpy.data.cameras.new('BB_Cam')
    cam = bpy.data.objects.new('BB_Cam', cd)
    sc.collection.objects.link(cam)
cam.data.type = 'ORTHO'
sc.camera = cam


def render_tree(obj, name, H_PX=1024, rot_z=0.0):
    """Render obj nhìn thẳng từ phía trước (-Y) thành ảnh nền trong suốt, cạnh dài nhất H_PX px."""
    sc = bpy.context.scene
    cam = bpy.data.objects['BB_Cam']
    for o in bpy.data.objects:
        if o.type == 'MESH':
            o.hide_render = (o != obj)
    old_rot = obj.rotation_euler.z
    obj.rotation_euler.z = old_rot + rot_z
    bpy.context.view_layer.update()
    pts = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    fw, fh = (mx.x - mn.x) * 1.03, (mx.z - mn.z) * 1.03
    if fw <= fh:
        ry = H_PX
        rx = max(128, int(round(H_PX * fw / fh / 16)) * 16)
    else:
        rx = H_PX
        ry = max(128, int(round(H_PX * fh / fw / 16)) * 16)
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = rx, ry, 100
    scale = max(fw, fh)
    cam.data.ortho_scale = scale
    if rx >= ry:
        mw, mh = scale, scale * ry / rx
    else:
        mh, mw = scale, scale * rx / ry
    cx = (mn.x + mx.x) / 2
    cz = mn.z - mh * 0.01 + mh / 2  # gốc cây cách mép dưới ảnh 1%
    cam.location = (cx, mn.y - 60, cz)
    cam.rotation_euler = (math.radians(90), 0, 0)
    cam.data.clip_end = 500
    sc.render.filepath = os.path.join(OUT, name + '.png')
    t = time.time()
    bpy.ops.render.render(write_still=True)
    obj.rotation_euler.z = old_rot
    m = {'file': name, 'w': round(mw, 3), 'h': round(mh, 3), 'base': round(mh * 0.01, 3),
         'cx': round(obj.location.x - cx, 3), 'px': [rx, ry], 'sec': round(time.time() - t, 1)}
    p = os.path.join(OUT, '_meta.json')
    allm = json.load(open(p)) if os.path.exists(p) else {}
    allm[name] = m
    json.dump(allm, open(p, 'w'), indent=1)
    return m


bpy.app.driver_namespace['render_tree'] = render_tree
print('billboard setup ok:', sc.render.engine, sc.view_settings.view_transform, 'OUT =', OUT)
