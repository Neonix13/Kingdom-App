# Shared helpers for the unit miniatures built in Blender (blender/units_*.py). Geometry is written in game
# coordinates (y up, +z forward, right hand at -x); piece() turns it into a Blender object named for units3d.js:
#   p<part>_s<slot>_t<tint>[v<value>]_<label>   (tint 1: player colour x value/100, 2: coat colour x value/100)
import bpy, bmesh, math, sys
from mathutils import Matrix, Vector

FK = dict(helmet=1, bun=2, hood=3, straw=4, lamellar=5, round=6, tower=7, spear=8, ji=9, sword=10, crossbow=11,
          quiver=12, fork=13, hammer=14, shovel=15, pole=16, daggers=17, planks=18, cloak=19, ge=20)
COL = dict(skin=0xd6a47a, pants=0x3a332c, belt=0x2b1e14, armor=0x3f342b, metal=0x56534f, bronze=0xa8843f,
           gold=0xd9a93a, wood=0x6e4c2c, woodLight=0xa07a4a, hair=0x1b1410, steel=0xcfcfca, dark=0x2a2a31,
           straw=0xc8a85e, leather=0x5a3b22, cream=0xe6dcc4, red=0x8e2a22, lacquer=0x2a1e1a, cord=0xb8462e)

_mats = {}


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def mat(key):
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(f'm_{key}')
    if isinstance(key, int):
        r, g, b = ((key >> 16) & 255) / 255, ((key >> 8) & 255) / 255, (key & 255) / 255
        rgba = (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), 1)
    else:
        rgba = (1, 1, 1, 1)
    m.diffuse_color = rgba
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = rgba
    bsdf.inputs['Roughness'].default_value = 0.8
    _mats[key] = m
    return m


def G(x, y, z):
    """game coordinates (y up, +z forward) -> Blender (z up, -y forward)"""
    return Vector((x, -z, y))


_count = {}


def piece(bm, label, color, part=0, slot=0, tint=0, value=100, smooth=False):
    """bm: a bmesh in game coordinates; becomes one named object"""
    rot = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0))).to_4x4()
    bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
    me = bpy.data.meshes.new(label)
    bm.to_mesh(me)
    bm.free()
    name = f'p{part}_s{slot}_t{tint}' + (f'v{value}' if tint else '') + f'_{label}'
    _count[name] = _count.get(name, 0) + 1
    if _count[name] > 1:
        name += f'.{_count[name]}'
    ob = bpy.data.objects.new(name, me)
    ob.data.materials.append(mat(color if not tint else 'tint'))
    bpy.context.collection.objects.link(ob)
    return ob


def xform(bm, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    m = (Matrix.Translation(Vector(loc)) @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
         @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Diagonal(Vector((*scale, 1))))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


# --- primitives in game coordinates (y up) ---
def frustum(r0, r1, h, seg=8, y0=0.0, caps=True, sx=1.0, sz=1.0):
    """tapered prism from y0 (radius r0) to y0+h (radius r1)"""
    bm = bmesh.new()
    ring0, ring1 = [], []
    for i in range(seg):
        a = 2 * math.pi * (i + 0.5) / seg
        c, s = math.cos(a), math.sin(a)
        ring0.append(bm.verts.new((r0 * c * sx, y0, r0 * s * sz)))
        ring1.append(bm.verts.new((r1 * c * sx, y0 + h, r1 * s * sz)))
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
    if caps:
        bm.faces.new(list(reversed(ring0)))
        bm.faces.new(ring1)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def lathe(profile, seg=8, sx=1.0, sz=1.0, cap_top=True, cap_bottom=True):
    """profile: [(radius, y), ...] from bottom to top"""
    bm = bmesh.new()
    rings = []
    for r, y in profile:
        ring = []
        for i in range(seg):
            a = 2 * math.pi * (i + 0.5) / seg
            ring.append(bm.verts.new((r * math.cos(a) * sx, y, r * math.sin(a) * sz)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]))
    if cap_bottom and profile[0][0] > 1e-4:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and profile[-1][0] > 1e-4:
        bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def box(w, h, d, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((w, h, d)), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=1, affect='EDGES')
    return bm


def ball(r, seg=8, rings=5, sy=1.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    bmesh.ops.scale(bm, vec=Vector((1, 1, sy)), verts=bm.verts)
    # uvsphere is z-up: turn it so its poles are on the game's y axis
    bmesh.ops.rotate(bm, verts=bm.verts, matrix=Matrix.Rotation(-math.pi / 2, 3, 'X'))
    return bm


def blade(length, width, thick, tip=0.35):
    """flat leaf blade along +y from y=0, widest near the base"""
    prof = [(width * 0.35, 0), (width * 0.5, length * 0.25), (width * 0.42, length * (1 - tip)), (0.0, length)]
    bm = lathe([(r, y) for r, y in prof], seg=4, sx=1.0, sz=thick / width, cap_top=False)
    return bm


def rot_x(bm, a, pivot):
    """rotation about the game x axis through pivot, same sense as units3d.js rX (y towards z for a > 0)"""
    px, py, pz = pivot
    for v in bm.verts:
        y, z = v.co.y - py, v.co.z - pz
        v.co.y, v.co.z = py + y * math.cos(a) - z * math.sin(a), pz + y * math.sin(a) + z * math.cos(a)
    return bm


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()
    _count.clear()


def export(out, tag):
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"[{tag}] {len(bpy.data.objects)} pieces, {tris} triangles -> {out}")
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_apply=True, export_materials="EXPORT", export_yup=True)
