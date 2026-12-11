# Portrait render of the generals' models (gen_<id>_rider.glb on gen_<id>_horse.glb), as units3d.js assembles them.
# Run: blender --background --factory-startup --python blender/preview_generals.py -- <models dir> <out.png> id [id ...]
import bpy, math, os, re, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
src, out, ids = args[0], args[1], args[2:]
S, RIDER_Y = 0.3, 0.262
COATS = [0x6b4226, 0x8b5a2b, 0x2b2420, 0x8e8a84, 0xd8d0c2, 0x4a2f1e, 0xa07850]
LOOKS = dict(ou_ki=(2, 1.4), mou_bu=(5, 1.48), ou_sen=(4, 1.28), kan_ki=(2, 1.22), ri_boku=(3, 1.26), kei_sha=(1, 1.24),
             shi_ba_shou=(0, 1.3), ren_pa=(5, 1.42), go_hou_mei=(4, 1.2), gai_mou=(2, 1.48))
PLAYER = (0.62, 0.06, 0.05)


def lin(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


bpy.ops.wm.read_factory_settings(use_empty=True)
mats = {}


def flat(key, rgb):
    if key not in mats:
        m = bpy.data.materials.new(key)
        m.diffuse_color = (*rgb, 1)
        mats[key] = m
    return mats[key]


def load(name):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(src, name))
    return [o for o in bpy.context.scene.objects if o not in before and o.type == 'MESH']


for k, gid in enumerate(ids):
    coat, sc = LOOKS[gid]
    off = Vector(((k - (len(ids) - 1) / 2) * 0.62, 0, 0))
    for name, scale, lift in ((f'gen_{gid}_horse.glb', sc, 0), (f'gen_{gid}_rider.glb', S * sc, RIDER_Y * sc)):
        for o in load(name):
            o.location = Vector((o.location.x * scale, o.location.y * scale, o.location.z * scale + lift)) + off
            o.scale = o.scale * scale
            m = re.match(r'p(\d+)_s(\d+)_t(\d)(?:v(\d+))?_', o.name)
            if m and int(m.group(3)):
                t, v = int(m.group(3)), int(m.group(4) or 100) / 100
                base = PLAYER if t == 1 else lin(COATS[coat])
                o.data.materials.clear()
                o.data.materials.append(flat(f't{t}_{v}_{coat}', [x * v for x in base]))

scn = bpy.context.scene
scn.render.engine = 'BLENDER_WORKBENCH'
sh = scn.display.shading
sh.light, sh.color_type = 'STUDIO', 'MATERIAL'
sh.show_shadows = sh.show_cavity = sh.show_object_outline = True
sh.cavity_type = 'BOTH'
scn.render.resolution_x, scn.render.resolution_y = 1800, 900
scn.world = bpy.data.worlds.new('w')
cam = bpy.data.cameras.new('cam')
cam.type, cam.ortho_scale = 'ORTHO', 0.62 * len(ids) + 0.1
co = bpy.data.objects.new('cam', cam)
scn.collection.objects.link(co)
co.location = (-2.6, -4.0, 1.95)
co.rotation_euler = (math.radians(73), 0, math.radians(-33))
scn.camera = co
scn.render.filepath = out
bpy.ops.render.render(write_still=True)
print('[preview] ->', out)
