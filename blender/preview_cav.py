# Portrait render of mounted units (rider.glb on horse.glb, as units3d.js assembles them), several looks side by side.
# Run: blender --background --factory-startup --python blender/preview_cav.py -- <models dir> <out.png>
import bpy, math, os, re, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
src, out = args[0], args[1]
S, RIDER_Y = 0.3, 0.262
RK = dict(helmet=1, plume=2, lamellar=3, ji=4, bow=5, quiver=6, cape=7, pole=8, guandao=9, sword=10, round=11,
          bun=12, mace=13, axe=14, mask=15, horns=16)
HK = dict(barding=1, chanfron=2, cloth=3)
COATS = [0x6b4226, 0x8b5a2b, 0x2b2420, 0x8e8a84, 0xd8d0c2, 0x4a2f1e, 0xa07850]
LOOKS = [  # (label, rider kit, horse kit, coat, scale)
    ('Ou Ki', ['bun', 'lamellar', 'cape', 'guandao'], ['barding', 'chanfron'], 2, 1.4),
    ('Mou Bu', ['helmet', 'horns', 'lamellar', 'cape', 'mace'], ['barding', 'chanfron'], 5, 1.48),
    ('Ou Sen', ['helmet', 'mask', 'lamellar', 'cape', 'ji'], ['barding', 'chanfron'], 4, 1.28),
    ('Ren Pa', ['plume', 'lamellar', 'cape', 'axe'], ['barding', 'chanfron'], 5, 1.42),
    ('cav. lourde', ['helmet', 'lamellar', 'ji'], ['barding'], 1, 1.0),
    ('cav. legere', ['bun', 'bow', 'quiver'], ['cloth'], 0, 1.0),
]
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


rider, horse = load('rider.glb'), load('horse.glb')


def place(objs, bits, off, scale, lift, coat):
    for o in objs:
        m = re.match(r'p(\d+)_s(\d+)_t(\d)(?:v(\d+))?_', o.name)
        if not m or (int(m.group(2)) and int(m.group(2)) not in bits):
            continue
        c = o.copy()
        c.data = o.data.copy()
        c.location = Vector((o.location.x * scale, o.location.y * scale, o.location.z * scale + lift)) + off
        c.scale = o.scale * scale
        t, v = int(m.group(3)), int(m.group(4) or 100) / 100
        if t:
            base = PLAYER if t == 1 else lin(COATS[coat])
            c.data.materials.clear()
            c.data.materials.append(flat(f't{t}_{v}_{coat}', [x * v for x in base]))
        bpy.context.collection.objects.link(c)


for k, (label, rk, hk, coat, sc) in enumerate(LOOKS):
    off = Vector(((k - (len(LOOKS) - 1) / 2) * 0.55, 0, 0))
    place(horse, {HK[n] for n in hk}, off, sc, 0, coat)
    place(rider, {RK[n] for n in rk}, off, S * sc, RIDER_Y * sc, coat)
for o in rider + horse:
    bpy.data.objects.remove(o)

sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sh = sc.display.shading
sh.light, sh.color_type = 'STUDIO', 'MATERIAL'
sh.show_shadows = sh.show_cavity = sh.show_object_outline = True
sh.cavity_type = 'BOTH'
sc.render.resolution_x, sc.render.resolution_y = 1800, 760
sc.world = bpy.data.worlds.new('w')
cam = bpy.data.cameras.new('cam')
cam.type, cam.ortho_scale = 'ORTHO', 3.2
co = bpy.data.objects.new('cam', cam)
sc.collection.objects.link(co)
co.location = (-4.2, -3.4, 1.7)
co.rotation_euler = (math.radians(74), 0, math.radians(-52))
sc.camera = co
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print('[preview] ->', out)
