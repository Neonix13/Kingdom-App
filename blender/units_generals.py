# One mounted miniature per general, designed from their portraits (public/assets/unites/GENERAL IMAGE 1-1).
# Run: blender --background --factory-startup --python blender/units_generals.py -- <out dir> [general_id ...]
# Writes gen_<id>_rider.glb and gen_<id>_horse.glb for each general. Same rig as units_cav.py (parts, pivots, origin):
#   rider: man units, origin on the saddle; parts 0 body, 3 right arm, 4 right-hand weapon, 5 left arm, 7 cape
#   horse: world units, origin on the ground; parts 0 body, 1-4 legs, 5 neck and head, 6 tail
# Every piece is always shown (slot 0); tint 1 = player colour, tint 2 = horse coat.
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kb_rig import *  # noqa: F401,F403

SH_Y, ARM_A = 0.31, -0.7
GOLD, BLOND, WHITE, FUR = 0xd9a93a, 0xd8b56a, 0xeeeae0, 0xe9dcc0


def hand_point():
    y, z = -0.01 - SH_Y, 0.015
    return (-0.185, SH_Y + y * math.cos(ARM_A) - z * math.sin(ARM_A), y * math.sin(ARM_A) + z * math.cos(ARM_A))


HX, HY, HZ = hand_point()


# =============================================================================================== rider building blocks
def legs(pants=COL['pants'], boot=COL['leather'], greave=None):
    for sx, side in ((1, 'L'), (-1, 'R')):
        piece(rot_x(xform(lathe([(0.062, 0.0), (0.07, 0.14), (0.066, 0.27)], seg=6), (0.19 * sx, -0.03, -0.055)), math.pi / 2, (0.19 * sx, -0.03, -0.055)),
              f'thigh{side}', pants)
        piece(xform(lathe([(0.046, -0.36), (0.054, -0.2), (0.058, -0.06)], seg=6), (0.24 * sx, 0, 0.19)), f'shin{side}', pants)
        piece(xform(lathe([(0.0, -0.4), (0.056, -0.4), (0.06, -0.34), (0.054, -0.2)], seg=6), (0.24 * sx, 0, 0.192)), f'boot{side}', boot)
        piece(xform(box(0.08, 0.04, 0.09, 0.008), (0.24 * sx, -0.38, 0.24)), f'toe{side}', boot)
        if greave:
            piece(xform(box(0.07, 0.16, 0.03, 0.008), (0.24 * sx, -0.22, 0.245)), f'greave{side}', greave)


def torso(bulk=1.0, robe=72, skirt_len=0.0, armour=True):
    w = bulk
    piece(lathe([(0.26 * w, -0.08 - skirt_len), (0.21 * w, 0.02), (0.168 * w, 0.1)], seg=10, sz=0.85), 'skirt', 'tint', tint=1, value=robe)
    piece(lathe([(0.152 * w, 0.05), (0.166 * w, 0.17), (0.172 * w, 0.27), (0.155 * w, 0.35), (0.09, 0.385)], seg=10, sz=0.68), 'tunic', 'tint', tint=1, value=100)
    piece(lathe([(0.165 * w, 0.05), (0.17 * w, 0.075), (0.17 * w, 0.105), (0.165 * w, 0.125)], seg=10, sz=0.7), 'belt', COL['belt'])


def head(skin=COL['skin'], brows=COL['hair'], neck=True, sy=1.08):
    if neck:
        piece(lathe([(0.044, 0.36), (0.041, 0.41)], seg=6), 'neck', skin)
    piece(xform(ball(0.088, 10, 7, sy), (0, 0.45, 0.005)), 'head', skin)
    piece(xform(box(0.018, 0.032, 0.022), (0, 0.437, 0.09)), 'nose', skin)
    for sx, side in ((1, 'L'), (-1, 'R')):
        piece(xform(box(0.042, 0.013, 0.005), (0.034 * sx, 0.468, 0.084), (0, 0, -0.18 * sx)), f'brow{side}', brows)
        piece(xform(box(0.02, 0.012, 0.004), (0.033 * sx, 0.45, 0.087)), f'eye{side}', 0x141010)
    piece(xform(box(0.036, 0.006, 0.004), (0, 0.41, 0.088)), 'mouth', 0x5a2a22)


def mustache(color=COL['hair'], long=True):
    for sx in (1, -1):
        piece(xform(box(0.04, 0.008, 0.006), (0.022 * sx, 0.424, 0.09), (0, 0, 0.35 * sx)), 'mustache', color)
        if long:
            piece(xform(box(0.006, 0.05, 0.006), (0.045 * sx, 0.4, 0.085)), 'mustacheTip', color)


def beard(color=COL['hair'], size=1.0):
    piece(xform(ball(0.07 * size, 8, 5, 1.1), (0, 0.39 - 0.02 * size, 0.05)), 'beard', color)
    mustache(color, long=False)


def hair_cap(color=COL['hair']):
    piece(xform(ball(0.093, 10, 6, 0.92), (0, 0.472, -0.016)), 'hairCap', color)


def topknot(color=COL['hair'], height=1.0, pin=GOLD, strands=False):
    hair_cap(color)
    piece(xform(lathe([(0.03, 0.0), (0.042, 0.04), (0.03, 0.09 * height), (0.0, 0.11 * height)], seg=8), (0, 0.535, -0.02)), 'topknot', color)
    piece(xform(lathe([(0.044, 0.0), (0.044, 0.018)], seg=8), (0, 0.545, -0.02)), 'topknotBand', pin)
    piece(xform(box(0.15, 0.01, 0.01), (0, 0.6 + 0.04 * (height - 1), -0.02)), 'hairPin', pin)
    if strands:
        for k, (sx, a) in enumerate(((1, 0.5), (-1, -0.6), (1, 1.0))):
            piece(rot_x(xform(lathe([(0.012, 0.0), (0.0, 0.16)], seg=4), (0.02 * sx, 0.62, -0.03), (0, 0, -a)), -0.9, (0, 0.62, -0.03)), 'strand', color)


def long_hair(color, length=0.34, width=0.22, wavy=False):
    hair_cap(color)
    rows = 5
    bm = bmesh.new()
    grid = []
    for r in range(rows):
        t = r / (rows - 1)
        y = 0.49 - length * t
        z = -0.075 - 0.06 * t
        w = width * (0.85 + 0.25 * t)
        grid.append([bm.verts.new((w * (i / 3 - 1) * (1 + (0.12 * math.sin(i * 2.1 + r) if wavy else 0)), y, z - 0.03 * abs(i / 3 - 1))) for i in range(7)])
    for a, b in zip(grid, grid[1:]):
        for i in range(6):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.02)
    piece(bm, 'longHair', color)
    for sx in (1, -1):  # locks framing the face
        piece(xform(box(0.03, length * 0.55, 0.035), (0.085 * sx, 0.43 - length * 0.2, 0.03), (0, 0, 0.12 * sx)), 'lock', color)


def spiky_hair(color=COL['hair'], n=9, size=1.0):
    hair_cap(color)
    for i in range(n):
        a = -math.pi * 0.85 + 1.7 * math.pi * i / (n - 1)
        x, z = 0.06 * math.sin(a), -0.02 + 0.06 * math.cos(a) * -1
        piece(xform(lathe([(0.03 * size, 0.0), (0.0, 0.09 * size)], seg=4), (x, 0.52, z), (-0.5 * math.cos(a), 0, -0.6 * math.sin(a))), 'spike', color)


def mane(color=BLOND, n=12):
    hair_cap(color)
    for i in range(n):
        a = 2 * math.pi * i / n
        if math.cos(a) > 0.75:  # leave the face clear
            continue
        piece(xform(lathe([(0.04, 0.0), (0.0, 0.13)], seg=4), (0.08 * math.sin(a), 0.47, -0.01 + 0.08 * math.cos(a)), (0.9 * math.cos(a) - 0.4, 0, -0.9 * math.sin(a))), 'maneSpike', color)


def fur_collar(color=FUR, n=12, r=0.17, y=0.36, size=1.0, feathers=False):
    for i in range(n):
        a = 2 * math.pi * i / n
        x, z = r * math.sin(a), r * 0.75 * math.cos(a)
        if feathers:
            b = lathe([(0.03 * size, 0.0), (0.04 * size, 0.04), (0.0, 0.14 * size)], seg=4, sz=0.4)
            piece(xform(b, (x, y - 0.02, z), (0.9 * math.cos(a), 0, -0.9 * math.sin(a))), 'feather', color)
        else:
            piece(xform(ball(0.055 * size, 6, 4, 0.8), (x, y, z)), 'fur', color)


def pauldrons(color=COL['lacquer'], size=1.0, studs=None, edge=True):
    for sx, side in ((1, 'L'), (-1, 'R')):
        bm = lathe([(0.0, 0.0), (0.075 * size, 0.0), (0.092 * size, -0.045), (0.098 * size, -0.11 * size)], seg=8, cap_top=False, cap_bottom=False)
        piece(xform(bm, (0.18 * sx, 0.365, 0), (0, 0, -0.5 * sx), (1, 1, 1.2)), f'pauldron{side}', color)
        if edge:
            piece(xform(box(0.12 * size, 0.012, 0.18 * size), (0.205 * sx + 0.01 * sx * (size - 1), 0.27, 0), (0, 0, -0.55 * sx)), f'pauldronEdge{side}', 'tint', tint=1, value=90)
        if studs:
            for k in range(3):
                piece(xform(ball(0.018 * size, 6, 4), (0.215 * sx * (1 + 0.1 * (size - 1)), 0.33 - k * 0.025, -0.05 + k * 0.05)), 'stud', studs)


def plates(rows=3, cols=4, color=COL['lacquer'], rim=COL['bronze'], bulk=1.0):
    """chest of square lamellar plates (Ou Ki's armour)"""
    piece(lathe([(0.168 * bulk, 0.09), (0.178 * bulk, 0.2), (0.176 * bulk, 0.3), (0.16 * bulk, 0.345)], seg=10, sz=0.72, cap_top=False, cap_bottom=False), 'cuirass', color)
    for r in range(rows):
        for c in range(cols):
            x = (c - (cols - 1) / 2) * 0.062 * bulk
            y = 0.13 + r * 0.068
            piece(xform(box(0.054 * bulk, 0.058, 0.012, 0.004), (x, y, 0.128 * bulk)), 'plate', color)
            piece(xform(box(0.01, 0.01, 0.008), (x, y + 0.02, 0.135 * bulk)), 'rivet', rim)


def studded(color=COL['lacquer'], stud=COL['bronze'], bulk=1.0, rows=3):
    piece(lathe([(0.17 * bulk, 0.09), (0.18 * bulk, 0.2), (0.178 * bulk, 0.3), (0.16 * bulk, 0.345)], seg=10, sz=0.72, cap_top=False, cap_bottom=False), 'cuirass', color)
    for r in range(rows):
        y = 0.13 + r * 0.075
        piece(lathe([(0.181 * bulk, y), (0.183 * bulk, y + 0.012)], seg=10, sz=0.73, cap_top=False, cap_bottom=False), 'band', stud)
        for c in range(5):
            a = -0.9 + c * 0.45
            piece(xform(ball(0.012, 5, 3), (0.18 * bulk * math.sin(a), y + 0.035, 0.13 * bulk * math.cos(a))), 'stud', stud)


def disc_plate(color=GOLD, r=0.08):
    piece(xform(lathe([(0.0, 0.0), (r, 0.0), (r * 0.9, 0.015), (0.0, 0.02)], seg=12), (0, 0.24, 0.125), (math.pi / 2, 0, 0)), 'chestDisc', color)
    piece(xform(lathe([(0.0, 0.0), (r * 0.5, 0.0), (0.0, 0.02)], seg=8), (0, 0.24, 0.14), (math.pi / 2, 0, 0)), 'chestBoss', COL['bronze'])


def tassets(color=COL['lacquer'], pattern=None):
    piece(lathe([(0.27, -0.12), (0.23, -0.02), (0.19, 0.08)], seg=10, sz=0.88, cap_top=False, cap_bottom=False), 'tassets', color)
    if pattern:  # spiral motifs on the front panels (Ou Ki)
        for sx in (1, -1):
            piece(xform(box(0.1, 0.12, 0.01, 0.006), (0.08 * sx, -0.04, 0.215), (-0.25, 0, 0)), 'panel', pattern)
            piece(xform(lathe([(0.03, 0.0), (0.03, 0.006)], seg=8), (0.08 * sx, -0.03, 0.222), (math.pi / 2 - 0.25, 0, 0)), 'spiral', COL['lacquer'])


def arms(sleeve=('tint', 85), bracer=COL['leather'], bulk=1.0):
    for sx, part, side in ((-1, 3, 'R'), (1, 5, 'L')):
        x, pivot = 0.185 * sx, (0.185 * sx, SH_Y, 0.0)
        col, val = sleeve
        tint = 1 if col == 'tint' else 0
        for bm, label, color, t, v in (
                (xform(lathe([(0.054 * bulk, 0.12), (0.062 * bulk, 0.25), (0.054 * bulk, 0.33)], seg=8), (x, 0, 0)), 'sleeve', col, tint, val),
                (xform(lathe([(0.042 * bulk, 0.02), (0.048 * bulk, 0.07), (0.052 * bulk, 0.13)], seg=8), (x, 0, 0.005)), 'bracer', bracer, 0, 100),
                (xform(ball(0.04 * bulk, 6, 4, 1.1), (x, -0.01, 0.015)), 'hand', COL['skin'], 0, 100)):
            piece(rot_x(bm, ARM_A, pivot), f'{label}{side}', color, part, tint=t, value=v)


def cape(style='long', color=('tint', 68), length=0.56, width=0.34):
    col, val = color
    tint = 1 if col == 'tint' else 0
    bm = bmesh.new()
    rows = 6
    grid = []
    for r in range(rows):
        t = r / (rows - 1)
        y = 0.35 - length * t
        z = -0.1 - (0.17 if style == 'veil' else 0.12) * t - (0.08 * t * t if style == 'veil' else 0)
        w = width * (0.5 + 0.5 * t) if style != 'mantle' else width * (0.9 + 0.3 * t)
        grid.append([bm.verts.new((w * (i / 3 - 1), y + (0.06 * t * abs(i / 3 - 1) if style == 'veil' else 0), z - 0.03 * (1 - abs(i / 3 - 1)) * t)) for i in range(7)])
    for a, b in zip(grid, grid[1:]):
        for i in range(6):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.014)
    piece(bm, 'cape', col, 7, tint=tint, value=val)
    if style == 'panels':  # Kei Sha: broad vertical stripes over the cape
        for i in range(-2, 3):
            piece(xform(box(0.035, length * 0.9, 0.01), (i * 0.09, 0.35 - length * 0.48, -0.2)), 'capeStripe', COL['lacquer'], 7)


def mantle(color=('tint', 60), knot=True):
    """Mou Bu's heavy cloak draped over both shoulders and knotted on the chest"""
    col, val = color
    tint = 1 if col == 'tint' else 0
    piece(lathe([(0.3, 0.12), (0.27, 0.24), (0.22, 0.33), (0.12, 0.39)], seg=10, sz=0.78, cap_top=False, cap_bottom=False), 'mantle', col, 7, tint=tint, value=val)
    if knot:
        piece(xform(ball(0.035, 6, 4), (0, 0.33, 0.14)), 'knot', col if not tint else 'tint', 0, tint=tint, value=val - 5)
        for sx in (1, -1):
            piece(xform(box(0.03, 0.1, 0.012), (0.03 * sx, 0.27, 0.142), (0, 0, 0.25 * sx)), 'knotEnd', col if not tint else 'tint', 0, tint=tint, value=val - 5)


def masked_helmet(color=COL['metal'], plume=WHITE):
    piece(lathe([(0.112, 0.42), (0.116, 0.49), (0.1, 0.535), (0.055, 0.57), (0.0, 0.58)], seg=10), 'helmet', color)
    piece(xform(box(0.17, 0.12, 0.035, 0.012), (0, 0.445, 0.085)), 'mask', color)
    for sx in (1, -1):
        piece(xform(box(0.045, 0.012, 0.01), (0.036 * sx, 0.46, 0.104)), 'maskEye', 0x0d0b0a)
        piece(xform(lathe([(0.01, 0.0), (0.0, 0.12)], seg=4), (0.07 * sx, 0.55, 0.02), (0, 0, -0.5 * sx)), 'helmWing', GOLD)
    piece(xform(lathe([(0.012, 0.0), (0.0, 0.1)], seg=4), (0, 0.575, 0)), 'helmSpike', GOLD)
    # long white veil from the helmet, streaming back
    bm = bmesh.new()
    grid = []
    for r in range(6):
        t = r / 5
        grid.append([bm.verts.new((0.16 * (0.7 + 1.1 * t) * (i / 2 - 1), 0.52 - 0.16 * t + 0.06 * math.sin(t * 3), -0.08 - 0.55 * t)) for i in range(5)])
    for a, b in zip(grid, grid[1:]):
        for i in range(4):
            bm.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.02)
    piece(bm, 'veil', plume, 7)


def headscarf(color=0xcfc6b2, band=GOLD):
    piece(xform(ball(0.1, 10, 7, 1.0), (0, 0.47, -0.012)), 'scarf', color)
    piece(lathe([(0.101, 0.47), (0.101, 0.49)], seg=10, cap_top=False, cap_bottom=False), 'scarfBand', band)
    bm = box(0.17, 0.26, 0.02)
    piece(xform(bm, (0, 0.33, -0.1), (0.12, 0, 0)), 'scarfTail', color)


def earrings(color=COL['lacquer']):
    for sx in (1, -1):
        piece(xform(lathe([(0.035, -0.01), (0.04, 0.0), (0.035, 0.01)], seg=10, cap_top=False, cap_bottom=False), (0.1 * sx, 0.43, 0.0), (0, 0, math.pi / 2)), 'hairLoop', color)


# =============================================================================================== weapons (part 4, in the right hand)
def shaft(length, y_mid, r=0.016, color=COL['wood'], label='shaft'):
    piece(xform(lathe([(r, -length / 2), (r * 1.1, length / 2)], seg=6), (HX, HY + y_mid, HZ)), label, color, 4)


def flat_blade(profile, at, thick=0.022, color=COL['steel'], label='blade', yaw=0.0):
    bm = bmesh.new()
    vs = [bm.verts.new((0.0, y, x)) for x, y in profile]
    bm.faces.new(vs)
    bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=thick)
    piece(xform(bm, at, (0, yaw, 0)), label, color, 4)


def tassel(y, color='tint'):
    piece(xform(lathe([(0.0, 0.0), (0.05, 0.04), (0.028, 0.13)], seg=6), (HX, HY + y, HZ)), 'tassel', color, 4, tint=1 if color == 'tint' else 0, value=100)


def weapon(kind):
    if kind == 'glaive_hook':  # Ou Ki: long glaive, broad blade with a back hook
        shaft(1.95, 0.42, 0.018, COL['lacquer'], 'glaiveShaft')
        flat_blade([(0.0, 0.0), (0.07, 0.0), (0.1, 0.16), (0.09, 0.34), (0.03, 0.5), (-0.01, 0.52), (-0.03, 0.36), (-0.07, 0.3), (-0.02, 0.24), (-0.02, 0.0)],
                   (HX, HY + 1.38, HZ), label='glaiveBlade')
        piece(xform(lathe([(0.045, 0.0), (0.045, 0.06)], seg=8), (HX, HY + 1.33, HZ)), 'glaiveRing', GOLD, 4)
        tassel(1.2)
    elif kind == 'guandao':  # Ou Sen: guandao with a long curved blade
        shaft(2.0, 0.45, 0.016, COL['lacquer'], 'guandaoShaft')
        flat_blade([(0.0, 0.0), (0.06, 0.0), (0.09, 0.2), (0.07, 0.42), (0.0, 0.58), (-0.03, 0.4), (-0.02, 0.0)], (HX, HY + 1.43, HZ), label='guandaoBlade')
        piece(xform(lathe([(0.04, 0.0), (0.05, 0.04), (0.035, 0.08)], seg=8), (HX, HY + 1.38, HZ)), 'guandaoGuard', COL['bronze'], 4)
        tassel(1.25, WHITE)
    elif kind == 'mace_giant':  # Mou Bu: huge spiked iron mace
        shaft(1.3, 0.3, 0.028, COL['wood'], 'maceShaft')
        piece(xform(lathe([(0.05, 0.0), (0.11, 0.09), (0.11, 0.3), (0.06, 0.4)], seg=10), (HX, HY + 0.85, HZ)), 'maceHead', COL['metal'], 4)
        for i in range(8):
            a = i / 8 * math.pi * 2
            for yy in (0.97, 1.13):
                piece(xform(lathe([(0.03, 0.0), (0.0, 0.1)], seg=4), (HX + math.cos(a) * 0.1, HY + yy, HZ + math.sin(a) * 0.1), (0, -a, -math.pi / 2)), 'maceSpike', COL['steel'], 4)
        piece(xform(lathe([(0.035, 0.0), (0.035, 0.05)], seg=8), (HX, HY + 0.8, HZ)), 'maceCollar', COL['bronze'], 4)
    elif kind == 'halberd':  # Ren Pa: long halberd, broad crescent axe blade
        shaft(2.05, 0.45, 0.019, COL['wood'], 'halberdShaft')
        flat_blade([(0.0, -0.12), (0.06, -0.2), (0.28, -0.25), (0.33, 0.0), (0.28, 0.25), (0.06, 0.2), (0.0, 0.12)], (HX, HY + 1.3, HZ), 0.025, label='axeBlade')
        piece(xform(blade(0.2, 0.06, 0.02), (HX, HY + 1.45, HZ)), 'halberdTip', COL['steel'], 4)
        tassel(1.12)
    elif kind == 'spear_ornate':  # Shi Ba Shou: long spear with a scrolled bronze head
        shaft(2.0, 0.45, 0.016, COL['lacquer'], 'spearShaft')
        piece(xform(blade(0.26, 0.07, 0.02, 0.4), (HX, HY + 1.45, HZ)), 'spearHead', COL['steel'], 4)
        for k in range(3):
            piece(xform(lathe([(0.04 - k * 0.006, 0.0), (0.03 - k * 0.006, 0.03)], seg=8), (HX, HY + 1.36 + k * 0.03, HZ)), 'scroll', GOLD, 4)
        tassel(1.22)
    elif kind == 'club_giant':  # Gai Mou: enormous curved iron club
        shaft(0.5, 0.05, 0.03, COL['leather'], 'clubGrip')
        piece(xform(lathe([(0.04, 0.0), (0.07, 0.3), (0.1, 0.8), (0.085, 1.05), (0.0, 1.12)], seg=8, sz=0.8), (HX, HY + 0.28, HZ), (0.1, 0, 0)), 'club', COL['metal'], 4)
        for k in range(5):
            piece(xform(ball(0.022, 5, 3), (HX + 0.07, HY + 0.6 + k * 0.15, HZ + 0.05)), 'clubStud', COL['bronze'], 4)
    elif kind in ('sword', 'sword_long'):
        ln = 0.62 if kind == 'sword_long' else 0.5
        piece(xform(blade(ln, 0.045, 0.012, 0.1), (HX, HY + 0.04, HZ + 0.03), (0.45, 0, 0)), 'swordBlade', COL['steel'], 4)
        piece(xform(box(0.11, 0.024, 0.042, 0.006), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGuard', GOLD, 4)
        piece(xform(lathe([(0.015, -0.11), (0.015, 0.0)], seg=5), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGrip', COL['leather'], 4)
    elif kind == 'fan':  # Go Hou Mei: commander's fan (a strategist rather than a fighter)
        piece(xform(lathe([(0.012, 0.0), (0.012, 0.14)], seg=5), (HX, HY - 0.02, HZ)), 'fanGrip', COL['lacquer'], 4)
        flat_blade([(0.0, 0.0), (0.1, 0.12), (0.12, 0.22), (0.0, 0.26), (-0.12, 0.22), (-0.1, 0.12)], (HX, HY + 0.1, HZ), 0.008, WHITE, 'fan', math.pi / 2)


def scabbard(color=COL['lacquer']):
    piece(xform(box(0.03, 0.5, 0.045, 0.008), (0.2, -0.05, -0.02), (0.5, 0, 0.2)), 'scabbard', color)


# =============================================================================================== horse
def horse(barding=None, chanfron=None, cloth=True):
    """barding: None | 'studded' | 'checker' | 'scale'; chanfron: None | 'plate' | 'demon' | 'massive' | 'horned' | 'ornate'"""
    def along_z(bm, pivot=(0, 0, 0)):
        return rot_x(bm, math.pi / 2, pivot)

    body = along_z(lathe([(0.0, -0.172), (0.035, -0.165), (0.062, -0.135), (0.074, -0.08), (0.071, -0.01), (0.073, 0.06), (0.069, 0.11),
                          (0.05, 0.155), (0.0, 0.17)], seg=12, sx=0.88))
    piece(xform(body, (0, 0.183, -0.005)), 'body', 'tint', 0, tint=2, value=100)
    neck = lathe([(0.047, 0.0), (0.041, 0.07), (0.032, 0.15)], seg=10, sx=0.72)
    piece(rot_x(xform(neck, (0, 0.2, 0.115)), 0.6, (0, 0.2, 0.115)), 'neck', 'tint', 5, tint=2, value=96)
    hd = lathe([(0.033, 0.0), (0.031, 0.05), (0.023, 0.1), (0.018, 0.125)], seg=10, sx=0.8)
    piece(rot_x(xform(hd, (0, 0.3, 0.17)), math.pi / 2 + 0.75, (0, 0.3, 0.17)), 'head', 'tint', 5, tint=2, value=92)
    piece(xform(ball(0.02, 6, 4), (0, 0.222, 0.255)), 'muzzle', 0x2a211c, 5)
    for sx in (1, -1):
        piece(xform(lathe([(0.009, 0.0), (0.0, 0.034)], seg=4), (0.016 * sx, 0.33, 0.165), (-0.2, 0, -0.25 * sx)), 'ear', 'tint', 5, tint=2, value=85)
        piece(xform(box(0.006, 0.008, 0.012), (0.027 * sx, 0.3, 0.205)), 'eye', 0x111111, 5)
    mp = [(0.205, 0.1), (0.24, 0.13), (0.275, 0.155), (0.31, 0.175), (0.33, 0.18)]
    for (y0, z0), (y1, z1) in zip(mp, mp[1:]):
        piece(xform(box(0.015, 0.05, 0.045), (0.0, (y0 + y1) / 2 + 0.012, (z0 + z1) / 2 - 0.018), (0.6, 0, 0)), 'mane', COL['hair'], 5)
    for x, z, part in ((0.036, 0.1, 1), (-0.036, 0.1, 2), (0.036, -0.1, 3), (-0.036, -0.1, 4)):
        back = z < 0
        piece(xform(lathe([(0.016, 0.085), (0.022, 0.12), (0.029, 0.16)], seg=6, sz=1.2), (x, 0, z - (0.008 if back else 0))), 'upper', 'tint', part, tint=2, value=88)
        piece(xform(lathe([(0.011, 0.025), (0.012, 0.06), (0.016, 0.09)], seg=6), (x, 0, z + (0.006 if back else 0))), 'cannon', 'tint', part, tint=2, value=78)
        piece(xform(lathe([(0.0, 0.0), (0.018, 0.0), (0.016, 0.026), (0.011, 0.03)], seg=6), (x, 0, z + 0.005)), 'hoof', 0x1c1612, part)
    tail = lathe([(0.017, 0.0), (0.024, 0.06), (0.019, 0.12), (0.0, 0.17)], seg=6, sx=0.7)
    piece(rot_x(xform(tail, (0, 0.205, -0.165)), math.pi - 0.45, (0, 0.205, -0.165)), 'tail', COL['hair'], 6)
    piece(xform(lathe([(0.065, 0.0), (0.067, 0.018)], seg=10, sx=0.9, cap_bottom=False), (0, 0.245, -0.01)), 'saddle', COL['leather'])
    piece(xform(box(0.072, 0.03, 0.03, 0.006), (0, 0.27, 0.035)), 'pommel', GOLD)
    piece(xform(box(0.072, 0.025, 0.03, 0.006), (0, 0.265, -0.06)), 'cantle', COL['leather'])
    if cloth:
        piece(xform(lathe([(0.083, 0.17), (0.077, 0.215), (0.071, 0.25)], seg=12, sx=0.95, cap_top=False, cap_bottom=False), (0, 0, -0.01), (0, 0, 0), (1, 1, 1.35)),
              'saddleCloth', 'tint', 0, tint=1, value=90)
        piece(xform(lathe([(0.084, 0.165), (0.084, 0.178)], seg=12, sx=0.95, cap_top=False, cap_bottom=False), (0, 0, -0.01), (0, 0, 0), (1, 1, 1.35)), 'clothTrim', GOLD)
    if barding:
        bard = along_z(lathe([(0.0, -0.16), (0.071, -0.13), (0.08, -0.07), (0.078, 0.0), (0.08, 0.07), (0.071, 0.12), (0.0, 0.15)], seg=12, sx=0.9))
        piece(xform(bard, (0, 0.18, -0.008)), 'barding', 'tint' if barding != 'checker' else COL['lacquer'], 0, tint=1 if barding != 'checker' else 0, value=78)
        if barding == 'studded':
            for z in (-0.1, -0.03, 0.04):
                piece(xform(along_z(lathe([(0.081, 0.0), (0.081, 0.012)], seg=12, sx=0.9, cap_top=False, cap_bottom=False)), (0, 0.18, z)), 'bardingBand', COL['bronze'])
                for k in range(6):
                    a = -1.2 + k * 0.48
                    for sx in (1, -1):
                        piece(xform(ball(0.008, 4, 3), (0.073 * sx * math.cos(a) * 0.9 + 0.001, 0.18 + 0.075 * math.sin(a), z + 0.035)), 'bardingStud', GOLD)
        elif barding == 'checker':  # Kei Sha: chequered barding
            prof = [(-0.16, 0.0), (-0.13, 0.071), (-0.07, 0.08), (0.0, 0.078), (0.07, 0.08), (0.12, 0.071), (0.15, 0.0)]

            def radius(z):
                for (z0, r0), (z1, r1) in zip(prof, prof[1:]):
                    if z0 <= z <= z1:
                        return r0 + (r1 - r0) * (z - z0) / (z1 - z0)
                return 0.0
            for i in range(-3, 3):
                for j in range(-1, 2):
                    if (i + j) % 2:
                        continue
                    z = i * 0.045 + 0.02 - 0.008
                    r = radius(z + 0.008)
                    dy = j * 0.03
                    if r < 0.05 or abs(dy) > r * 0.8:
                        continue
                    x = r * 0.9 * math.sqrt(1 - (dy / r) ** 2) + 0.002
                    for sx in (1, -1):
                        piece(xform(box(0.004, 0.03, 0.042), (x * sx, 0.18 + dy, z + 0.008), (0, 0, 0.35 * sx * dy / 0.03)), 'checker', 'tint', 0, tint=1, value=95)
        elif barding == 'scale':
            for k in range(4):
                piece(xform(along_z(lathe([(0.081, 0.0), (0.083, 0.008), (0.081, 0.03)], seg=12, sx=0.9, cap_top=False, cap_bottom=False)), (0, 0.18, -0.12 + k * 0.06)), 'scale', COL['metal'])
        piece(xform(along_z(lathe([(0.0, 0.0), (0.069, 0.004), (0.071, 0.03), (0.06, 0.05)], seg=12, sx=0.9, cap_bottom=False)), (0, 0.17, 0.1)), 'peytral', COL['lacquer'])
    if chanfron:
        # head frame: the head runs from the poll (0, 0.3, 0.17) along D (forward and down); U is its upper face
        th = math.pi / 2 + 0.75
        D = (0.0, math.cos(th), math.sin(th))
        U = (0.0, math.sin(th), -math.cos(th))
        U = (0.0, -U[1], -U[2]) if U[1] < 0 else U

        def on_head(bm, along, up, side=0.0, turn=True):
            if turn:
                rot_x(bm, th, (0, 0, 0))
            return xform(bm, (side, 0.3 + D[1] * along + U[1] * up, 0.17 + D[2] * along + U[2] * up))
        if chanfron in ("plate", "horned", "ornate", "demon"):
            piece(on_head(box(0.05, 0.11, 0.012, 0.004), 0.06, 0.028), "chanfron", COL["metal"] if chanfron != "ornate" else GOLD, 5)
        if chanfron == "massive":  # Ren Pa: heavy iron muzzle guard
            piece(on_head(lathe([(0.04, 0.0), (0.042, 0.06), (0.036, 0.12)], seg=8, sx=0.85), 0.0, 0.0), "muzzleGuard", COL["metal"], 5)
            for k in range(3):
                piece(on_head(lathe([(0.043, 0.0), (0.043, 0.008)], seg=8, sx=0.86, cap_top=False, cap_bottom=False), 0.03 + k * 0.035, 0.0), "guardBand", GOLD, 5)
        if chanfron == "horned":  # Kan Ki: spikes on the horse's brow
            for sx in (1, -1):
                piece(xform(lathe([(0.01, 0.0), (0.0, 0.07)], seg=4), (0.02 * sx, 0.325, 0.175), (-0.5, 0, -0.35 * sx)), "horn", COL["cream"], 5)
        if chanfron == "demon":  # Ou Sen: demon face on the plate
            for sx in (1, -1):
                piece(on_head(ball(0.011, 6, 4), 0.04, 0.036, 0.016 * sx, False), "demonEye", 0xc8322a, 5)
            piece(on_head(box(0.045, 0.012, 0.01), 0.09, 0.034), "demonFangs", WHITE, 5)
        if chanfron == "ornate":  # Shi Ba Shou: gilded eye rings
            for sx in (1, -1):
                ring = xform(lathe([(0.017, 0.0), (0.017, 0.006)], seg=8, cap_top=False, cap_bottom=False), rot=(0, 0, math.pi / 2))
                piece(on_head(ring, 0.035, 0.012, 0.028 * sx, False), "eyeRing", GOLD, 5)


# =============================================================================================== the generals
def ou_ki():
    legs(greave=COL['lacquer']); torso(1.0, 70); head(); mustache(long=True); topknot(height=1.4)
    plates(rows=3, cols=4); tassets(COL['lacquer'], pattern=0xd8ccb0); pauldrons(size=1.25, studs=COL['bronze'])
    arms(); cape('long', ('tint', 55), 0.6, 0.4); weapon('glaive_hook')


def mou_bu():
    legs(greave=COL['metal']); torso(1.25, 70); head(sy=1.0); beard(size=0.6); spiky_hair(n=11, size=1.1)
    studded(bulk=1.22); tassets(COL['lacquer']); pauldrons(COL['metal'], size=1.45, studs=COL['bronze'])
    arms(bulk=1.25); mantle((0x4a4038, 100)); weapon('mace_giant')


def ou_sen():
    legs(greave=COL['metal']); torso(0.95, 75); head(); masked_helmet()
    plates(rows=4, cols=3, color=COL['metal'], rim=GOLD, bulk=0.95); tassets(COL['metal']); pauldrons(COL['metal'], 1.05)
    arms(('tint', 80), COL['metal']); weapon('guandao')


def ren_pa():
    legs(greave=COL['metal']); torso(1.15, 70); head(); beard(BLOND, 0.7); mane(BLOND, 14)
    fur_collar(FUR, 14, 0.17, 0.36, 1.2); studded(COL['lacquer'], GOLD, 1.12); tassets(COL['lacquer']); pauldrons(size=1.2)
    arms(bulk=1.15); cape('long', ('tint', 62), 0.62, 0.42); weapon('halberd')


def kan_ki():
    legs(); torso(1.0, 65); head(); topknot(height=1.3, strands=True)
    fur_collar(0x15110f, 14, 0.16, 0.36, 1.2, feathers=True); studded(COL['lacquer'], COL['bronze'], 1.0, 2); tassets(COL['lacquer'])
    pauldrons(COL['lacquer'], 1.1); arms(('tint', 70)); cape('long', ('tint', 50), 0.55, 0.36); weapon('sword_long')


def ri_boku():
    legs(); torso(1.0, 60, 0.1); head(); long_hair(0xc9c2b0, 0.3, 0.2); topknot(0xc9c2b0, 1.1, pin=COL['lacquer'])
    fur_collar(0x3a2f26, 14, 0.17, 0.355, 1.25); arms(('tint', 65), COL['lacquer']); cape('long', ('tint', 45), 0.6, 0.38)
    scabbard(); weapon('sword')


def kei_sha():
    legs(); torso(1.0, 70); head(); hair_cap(); earrings()
    piece(xform(ball(0.05, 6, 4), (0, 0.52, -0.06)), 'bun', COL['hair'])
    plates(rows=3, cols=3, color=COL['lacquer'], bulk=1.0); pauldrons(COL['lacquer'], 1.1, edge=False)
    arms(('tint', 75), COL['metal']); cape('panels', ('tint', 80), 0.5, 0.46); weapon('sword')


def shi_ba_shou():
    legs(greave=COL['metal']); torso(1.05, 70); head(); long_hair(BLOND, 0.3, 0.22, wavy=True); mustache(BLOND, long=False)
    fur_collar(FUR, 14, 0.17, 0.36, 1.1); studded(COL['metal'], GOLD, 1.05, 2); disc_plate(GOLD); tassets(COL['metal'])
    pauldrons(COL['metal'], 1.15); arms(('tint', 80), COL['metal']); cape('long', ('tint', 75), 0.6, 0.42); weapon('spear_ornate')


def gai_mou():
    legs(greave=COL['metal']); torso(1.3, 65); head(sy=1.0); beard(COL['hair'], 1.0); long_hair(COL['hair'], 0.36, 0.24)
    studded(COL['metal'], COL['bronze'], 1.3, 3); tassets(COL['metal']); pauldrons(COL['metal'], 1.6, studs=COL['bronze'])
    arms(('tint', 70), COL['metal'], 1.3); weapon('club_giant')


def go_hou_mei():
    legs(); torso(0.95, 80, 0.12); head(); headscarf(); arms(('tint', 85), COL['cream'])
    cape('long', ('tint', 90), 0.5, 0.34); weapon('fan')


GENERALS = {
    'ou_ki': (ou_ki, dict(barding='studded', chanfron='plate')),
    'mou_bu': (mou_bu, dict(barding='scale', chanfron='plate')),
    'ou_sen': (ou_sen, dict(barding='scale', chanfron='demon')),
    'ren_pa': (ren_pa, dict(barding='studded', chanfron='massive')),
    'kan_ki': (kan_ki, dict(barding='studded', chanfron='horned')),
    'ri_boku': (ri_boku, dict(barding=None, chanfron=None)),
    'kei_sha': (kei_sha, dict(barding='checker', chanfron='plate')),
    'shi_ba_shou': (shi_ba_shou, dict(barding='scale', chanfron='ornate')),
    'gai_mou': (gai_mou, dict(barding='scale', chanfron='massive')),
    'go_hou_mei': (go_hou_mei, dict(barding=None, chanfron=None)),
}

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ['.']
outdir, only = args[0], args[1:]
for gid, (build, hopts) in GENERALS.items():
    if only and gid not in only:
        continue
    reset()
    build()
    export(os.path.join(outdir, f'gen_{gid}_rider.glb'), f'{gid} rider')
    reset()
    horse(**hopts)
    export(os.path.join(outdir, f'gen_{gid}_horse.glb'), f'{gid} horse')
