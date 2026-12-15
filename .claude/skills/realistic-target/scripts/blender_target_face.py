# Chạy trong Blender qua mcp__blender__execute_blender_code:
#   exec(open(r"<repo>\.claude\skills\realistic-target\scripts\blender_target_face.py", encoding="utf-8").read())
#
# Dựng 2 vật liệu thủ tục cho mặt bia gỗ trên UV phẳng (u = x/(2R)+0.5, v = z/(2R)+0.5, tâm ở 0.5):
#   target_face : mặt trước, có sơn vòng điểm đúng bán kính RINGS của game
#   target_back : mặt sau, gỗ trần
# Vân gỗ: ảnh thật oak_veneer_03 (Poly Haven, vân thẳng) quấn theo toạ độ cực -> vòng tuổi đồng tâm.
# Cần nhập trước: import_asset(polyhaven, 'oak_veneer_03', textures, 2k, jpg).
import bpy, math

P_ = dict(
    ring_density=1.9,      # số lần lặp ảnh vân gỗ theo bán kính (nhiều hơn = nhiều vòng tuổi hơn)
    grain_contrast=0.55,
    paint_alpha=(0.5, 0.32),   # độ phủ sơn = a + b * nhiễu (để lộ vân gỗ)
    crack_from=0.72,       # vết nứt chỉ từ bán kính này ra mép
    crack_width=0.012,
    rings=38,              # số vòng gỗ muộn sẫm màu từ tâm ra mép
    latewood=0.55,         # độ đậm vòng gỗ muộn
    wood_tint='#c99566',
)
P_.update(globals().get('TARGET_FACE_PARAMS', {}))

# Bán kính vòng điểm của game (constants.js: TR_R = 1.2, RINGS) chuẩn hoá theo TR_R; màu giống textures.js
TR_R = 1.2
RING_PAINT = [(1.15, '#9b6534'), (0.78, '#e4cfa4'), (0.45, '#b8352a'), (0.17, '#e8b82e'), (0.09, '#f1d464')]
RING_LINES = [0.17, 0.45, 0.78, 1.15]


def lin(h):
    h = h.lstrip('#'); c = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4) for x in c) + (1.0,)


OAK = bpy.data.images['oak_veneer_03_Diffuse']
OAKD = bpy.data.images['oak_veneer_03_Displacement']
OAKD.colorspace_settings.name = 'Non-Color'


def make_face_mat(name, paint):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    N = m.node_tree.nodes; L = m.node_tree.links
    N.clear()
    X = [0]

    def node(t, **kw):
        n = N.new(t); X[0] += 1; n.location = ((X[0] % 12) * 180 - 1200, -(X[0] // 12) * 220)
        for k, v in kw.items(): setattr(n, k, v)
        return n

    def M(op, a=None, b=None, c=None):
        n = node('ShaderNodeMath', operation=op)
        for i, v in enumerate((a, b, c)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: L.new(v, n.inputs[i])
        return n.outputs[0]

    def noise(vec, scale, detail=3, rough=0.55):
        n = node('ShaderNodeTexNoise'); L.new(vec, n.inputs['Vector'])
        n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail; n.inputs['Roughness'].default_value = rough
        return n

    def mix(fac, a, b, blend='MIX'):
        n = node('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        for sock, v in ((n.inputs[0], fac), (n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, (int, float, tuple)): sock.default_value = v
            else: L.new(v, sock)
        return n.outputs[2]

    def img(image, vec):
        n = node('ShaderNodeTexImage'); n.image = image; n.interpolation = 'Cubic'; n.extension = 'REPEAT'
        L.new(vec, n.inputs['Vector']); return n

    out = node('ShaderNodeOutputMaterial'); bsdf = node('ShaderNodeBsdfPrincipled'); L.new(bsdf.outputs[0], out.inputs[0])
    tc = node('ShaderNodeTexCoord')
    sub = node('ShaderNodeVectorMath', operation='SUBTRACT'); sub.inputs[1].default_value = (0.5, 0.5, 0); L.new(tc.outputs['UV'], sub.inputs[0])
    sc = node('ShaderNodeVectorMath', operation='SCALE'); sc.inputs['Scale'].default_value = 2.0; L.new(sub.outputs[0], sc.inputs[0]); P = sc.outputs[0]
    ln = node('ShaderNodeVectorMath', operation='LENGTH'); L.new(P, ln.inputs[0]); d = ln.outputs['Value']   # 1.0 = mép bia
    sep = node('ShaderNodeSeparateXYZ'); L.new(P, sep.inputs[0])
    ang = M('ARCTAN2', sep.outputs[1], sep.outputs[0])
    n1 = noise(P, 2.2, 2); n2 = noise(P, 9.0, 3)

    # --- gỗ: ảnh vân thẳng quấn theo toạ độ cực, bán kính bị nhiễu để vòng tuổi không tròn hoàn hảo
    dd = M('ADD', d, M('MULTIPLY', M('SUBTRACT', n1.outputs['Fac'], 0.5), 0.05))
    pv = node('ShaderNodeCombineXYZ')
    L.new(M('MULTIPLY', M('ADD', M('DIVIDE', ang, 2 * math.pi), 0.5), 2.0), pv.inputs[0])
    L.new(M('MULTIPLY', dd, P_['ring_density']), pv.inputs[1])
    oakI = img(OAK, pv.outputs[0]); oakH = img(OAKD, pv.outputs[0])
    bc = node('ShaderNodeBrightContrast'); L.new(oakI.outputs['Color'], bc.inputs[0])
    bc.inputs['Bright'].default_value = -0.05; bc.inputs['Contrast'].default_value = P_['grain_contrast']
    wood = mix(1.0, bc.outputs[0], lin(P_['wood_tint']), 'MULTIPLY')
    # vòng gỗ muộn (latewood): vạch sẫm mảnh, khoảng cách năm rộng năm hẹp
    # năm tốt (vòng rộng) / năm xấu (vòng hẹp): bán kính bị bóp méo theo nhiễu 1 chiều của chính bán kính
    ry = node('ShaderNodeCombineXYZ'); L.new(M('MULTIPLY', dd, 6.0), ry.inputs[0])
    rn = noise(ry.outputs[0], 1.0, 2)
    dr = M('ADD', dd, M('MULTIPLY', M('SUBTRACT', rn.outputs['Fac'], 0.5), 0.06))
    dr = M('ADD', dr, M('MULTIPLY', M('SUBTRACT', n2.outputs['Fac'], 0.5), 0.006))
    rs = M('MULTIPLY', dr, P_['rings'])
    rf = M('FRACT', rs)
    late = node('ShaderNodeMapRange'); L.new(rf, late.inputs[0])
    late.inputs[1].default_value = 0.74; late.inputs[2].default_value = 0.98
    late.inputs[3].default_value = 0.0; late.inputs[4].default_value = 1.0
    # độ đậm mỗi năm khác nhau
    yi = node('ShaderNodeCombineXYZ'); L.new(M('FLOOR', rs), yi.inputs[0])
    yv = node('ShaderNodeTexWhiteNoise', noise_dimensions='1D'); L.new(M('FLOOR', rs), yv.inputs['W'])
    lateF = M('MULTIPLY', M('SINE', M('MULTIPLY', late.outputs[0], math.pi)),
              M('MULTIPLY', P_['latewood'], M('MULTIPLY_ADD', yv.outputs['Value'], 0.9, 0.35)))
    wood = mix(lateF, wood, lin('#6e4422'))
    pores = noise(P, 260, 2)
    wood = mix(0.18, wood, pores.outputs['Color'], 'MULTIPLY')
    heart = node('ShaderNodeMapRange'); L.new(d, heart.inputs[0])
    heart.inputs[1].default_value = 0.0; heart.inputs[2].default_value = 0.7; heart.inputs[3].default_value = 0.4; heart.inputs[4].default_value = 0.0
    wood = mix(heart.outputs[0], wood, lin('#9a6a40'), 'MULTIPLY')
    blot = noise(P, 3.0, 4)
    wood = mix(M('MULTIPLY', M('MAXIMUM', M('SUBTRACT', blot.outputs['Fac'], 0.56), 0.0), 1.4), wood, lin('#857a6e'))

    # --- vài vết nứt khô hướng tâm, thon dần, chỉ ở vùng gần mép
    pol2 = node('ShaderNodeCombineXYZ'); L.new(M('MULTIPLY', ang, 0.9), pol2.inputs[0]); L.new(M('MULTIPLY', d, 0.1), pol2.inputs[1])
    vor = node('ShaderNodeTexVoronoi', feature='DISTANCE_TO_EDGE'); vor.inputs['Scale'].default_value = 2.0; L.new(pol2.outputs[0], vor.inputs['Vector'])
    jit = noise(P, 30, 3)
    width = M('MULTIPLY', M('MAXIMUM', M('SUBTRACT', d, P_['crack_from']), 0.0), P_['crack_width'] / (1 - P_['crack_from']))
    crack = M('LESS_THAN', M('ADD', vor.outputs['Distance'], M('MULTIPLY', jit.outputs['Fac'], 0.008)), width)
    crack = M('MULTIPLY', crack, M('LESS_THAN', d, 0.965))

    col = wood
    if paint:
        pe = noise(P, 60, 3)
        dp = M('ADD', d, M('MULTIPLY', M('SUBTRACT', pe.outputs['Fac'], 0.5), 0.01))   # mép sơn hơi nham nhở
        cur = None
        for r, hx in RING_PAINT:
            cur = mix(M('LESS_THAN', dp, r / TR_R), lin('#000000') if cur is None else cur, lin(hx))
        bw = node('ShaderNodeRGBToBW'); L.new(wood, bw.inputs[0])
        g = M('MULTIPLY_ADD', bw.outputs[0], 2.0, 0.42)          # vân gỗ hiện qua lớp sơn
        gv = node('ShaderNodeCombineXYZ'); [L.new(g, gv.inputs[i]) for i in range(3)]
        painted = mix(1.0, cur, gv.outputs[0], 'MULTIPLY')
        wear = noise(P, 7, 6, 0.65)
        chip = M('GREATER_THAN', wear.outputs['Fac'], 0.66)
        scuff = noise(P, 45, 4)
        a0, a1 = P_['paint_alpha']
        alpha = M('MULTIPLY', M('SUBTRACT', 1.0, chip), M('MULTIPLY_ADD', scuff.outputs['Fac'], a1, a0))
        alpha = M('MULTIPLY', alpha, M('LESS_THAN', dp, RING_LINES[2] / TR_R))   # 3 vòng trong được sơn
        col = mix(alpha, wood, painted)
        stain = M('MULTIPLY', M('GREATER_THAN', dp, RING_LINES[2] / TR_R), M('LESS_THAN', dp, RING_LINES[3] / TR_R))
        col = mix(M('MULTIPLY', stain, 0.45), col, lin('#a0612e'), 'MULTIPLY')   # vòng ngoài chỉ nhuộm màu
        sepv = None
        for r in RING_LINES:
            ln_ = M('LESS_THAN', M('ABSOLUTE', M('SUBTRACT', dp, r / TR_R)), 0.0035)
            sepv = ln_ if sepv is None else M('MAXIMUM', sepv, ln_)
        col = mix(M('MULTIPLY', sepv, 0.5), col, lin('#2b170a'))
    col = mix(M('MULTIPLY', crack, 0.8), col, lin('#2a1a0e'))
    # --- vỏ cây viền mép, lớp gỗ giác sáng, lõi tuỷ
    barkN = noise(P, 70, 4)
    barkC = mix(barkN.outputs['Fac'], lin('#2e1a0c'), lin('#5b3b20'))
    rimEdge = M('GREATER_THAN', M('ADD', d, M('MULTIPLY', M('SUBTRACT', n2.outputs['Fac'], 0.5), 0.02)), 0.962)
    col = mix(rimEdge, col, barkC)
    camb = M('MULTIPLY', M('GREATER_THAN', d, 0.94), M('LESS_THAN', d, 0.962))
    col = mix(M('MULTIPLY', camb, 0.3), col, lin('#e8c890'))
    pith = M('LESS_THAN', M('ADD', d, M('MULTIPLY', n2.outputs['Fac'], 0.01)), 0.014)
    col = mix(M('MULTIPLY', pith, 0.85), col, lin('#4a2a12'))
    L.new(col, bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = 0.8
    h = M('ADD', M('MULTIPLY', oakH.outputs['Color'], 0.8), M('MULTIPLY', pores.outputs['Fac'], 0.3))
    h = M('SUBTRACT', h, M('MULTIPLY', lateF, 0.4))
    h = M('SUBTRACT', h, M('MULTIPLY', crack, 1.5))
    h = M('ADD', h, M('MULTIPLY', rimEdge, M('MULTIPLY', barkN.outputs['Fac'], 1.6)))
    bump = node('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.5; bump.inputs['Distance'].default_value = 0.02
    L.new(h, bump.inputs['Height']); L.new(bump.outputs[0], bsdf.inputs['Normal'])
    return m


make_face_mat('target_face', True)
make_face_mat('target_back', False)
print('target face materials ok', P_)
