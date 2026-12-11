# Portrait render of a unit model exported by blender/units_*.py, several kits side by side.
# Run: blender --background --factory-startup --python blender/preview_units.py -- <model.glb> <out.png>
import bpy, math, re, sys
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
src, out = args[0], args[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
base = [o for o in bpy.context.scene.objects if o.type == 'MESH']

FK = dict(helmet=1, bun=2, hood=3, straw=4, lamellar=5, round=6, tower=7, spear=8, ji=9, sword=10, crossbow=11,
          quiver=12, fork=13, hammer=14, shovel=15, pole=16, daggers=17, planks=18, cloak=19)
KITS = [
    ('lancier', ['helmet', 'lamellar', 'spear']),
    ('soldat', ['helmet', 'lamellar', 'sword', 'round']),
    ('phalange', ['helmet', 'lamellar', 'ji', 'tower']),
    ('archer', ['bun', 'crossbow', 'quiver']),
    ('pietaille', ['straw', 'fork']),
    ('espion', ['hood', 'cloak', 'daggers']),
    ('batisseur', ['bun', 'hammer', 'planks']),
    ('porte-etendard', ['helmet', 'lamellar', 'pole']),
]
PLAYER = (0.62, 0.06, 0.05, 1)
tint_mat = {}


def tint_material(v):
    if v not in tint_mat:
        m = bpy.data.materials.new(f'tint{v}')
        m.diffuse_color = tuple(c * v / 100 for c in PLAYER[:3]) + (1,)
        m.use_nodes = True
        bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = m.diffuse_color
        tint_mat[v] = m
    return tint_mat[v]


for k, (label, kit) in enumerate(KITS):
    bits = {FK[n] for n in kit}
    off = Vector(((k - (len(KITS) - 1) / 2) * 0.7, 0, 0))
    for o in base:
        m = re.match(r'p(\d+)_s(\d+)_t(\d)(?:v(\d+))?_', o.name)
        if not m or (int(m.group(2)) and int(m.group(2)) not in bits):
            continue
        c = o.copy()
        c.data = o.data.copy()
        c.location = o.location + off
        if int(m.group(3)):
            c.data.materials.clear()
            c.data.materials.append(tint_material(int(m.group(4) or 100)))
        bpy.context.collection.objects.link(c)
for o in base:
    bpy.data.objects.remove(o)

sc = bpy.context.scene
sc.render.engine = 'BLENDER_WORKBENCH'
sh = sc.display.shading
sh.light = 'STUDIO'
sh.color_type = 'MATERIAL'
sh.show_shadows = True
sh.show_cavity = True
sh.cavity_type = 'BOTH'
sh.show_object_outline = True
sc.render.resolution_x, sc.render.resolution_y = 1800, 700
sc.display.shading.background_type = 'VIEWPORT'
sc.world = bpy.data.worlds.new('w')
cam = bpy.data.cameras.new('cam')
cam.type = 'ORTHO'
cam.ortho_scale = 5.9
co = bpy.data.objects.new('cam', cam)
sc.collection.objects.link(co)
co.location = (0, -6, 1.6)
co.rotation_euler = (math.radians(80), 0, 0)
sc.camera = co
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print('[preview] ->', out)
