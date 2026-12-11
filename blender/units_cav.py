# Rider (cavalry and generals) and horse miniatures for the 3D view (public/js/map3d/units3d.js).
# Run: blender --background --factory-startup --python blender/units_cav.py -- <out dir>   (writes rider.glb, horse.glb)
#
# Rider: "man units", origin on the saddle, scaled by the game. Parts: 0 body, 3 right arm, 4 right-hand weapon,
#   5 left arm (bow, shield), 7 cape. Arms are held forward (R_PIV.armA about the shoulders), weapons in the hand.
# Horse: world units, origin on the ground under the body. Parts: 0 body, 1-4 legs (front L, front R, back L, back R),
#   5 neck and head, 6 tail. Coat colour = tint 2, player colour = tint 1. Pivots as in H_PIV / R_PIV.
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kb_rig import *  # noqa: F401,F403

RK = dict(helmet=1, plume=2, lamellar=3, ji=4, bow=5, quiver=6, cape=7, pole=8, guandao=9, sword=10, round=11,
          bun=12, mace=13, axe=14, mask=15, horns=16)
HK = dict(barding=1, chanfron=2, cloth=3)
outdir = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else '.'

# =============================================================================================== rider
reset()
SH_R, SH_L, ARM_A = (-0.185, 0.31, 0.0), (0.185, 0.31, 0.0), -0.7
HEAD_DY = 0.45 - 0.885  # the foot soldier's head, lowered to the seated rider's


def hand_point():
    y, z = -0.01 - SH_R[1], 0.015 - SH_R[2]
    return (-0.185, SH_R[1] + y * math.cos(ARM_A) - z * math.sin(ARM_A), SH_R[2] + y * math.sin(ARM_A) + z * math.cos(ARM_A))


HX, HY, HZ = hand_point()

# legs astride the horse
for sx, side in ((1, 'L'), (-1, 'R')):
    piece(rot_x(xform(lathe([(0.062, 0.0), (0.07, 0.14), (0.066, 0.27)], seg=6), (0.19 * sx, -0.03, -0.055)), math.pi / 2, (0.19 * sx, -0.03, -0.055)),
          f'thigh{side}', COL['pants'])
    piece(xform(lathe([(0.046, -0.36), (0.054, -0.2), (0.058, -0.06)], seg=6), (0.24 * sx, 0, 0.19)), f'shin{side}', COL['pants'])
    piece(xform(lathe([(0.0, -0.4), (0.055, -0.4), (0.058, -0.34), (0.052, -0.22)], seg=6), (0.24 * sx, 0, 0.192)), f'boot{side}', COL['leather'])
    piece(xform(box(0.08, 0.04, 0.09, 0.008), (0.24 * sx, -0.38, 0.24)), f'toe{side}', COL['leather'])
piece(lathe([(0.25, -0.06), (0.2, 0.02), (0.165, 0.1)], seg=8, sz=0.85), 'skirt', 'tint', tint=1, value=72)
piece(lathe([(0.15, 0.05), (0.162, 0.17), (0.166, 0.27), (0.15, 0.35), (0.09, 0.38)], seg=8, sz=0.66), 'tunic', 'tint', tint=1, value=100)
piece(xform(box(0.03, 0.16, 0.012), (0.035, 0.3, 0.105), (0, 0, -0.45)), 'collarL', COL['cream'])
piece(xform(box(0.03, 0.16, 0.012), (-0.035, 0.3, 0.105), (0, 0, 0.45)), 'collarR', COL['cream'])
piece(lathe([(0.16, 0.05), (0.164, 0.07), (0.164, 0.1), (0.16, 0.12)], seg=8, sz=0.68), 'belt', COL['belt'])
piece(xform(box(0.045, 0.035, 0.012), (0, 0.085, 0.112)), 'buckle', COL['gold'])
piece(lathe([(0.042, 0.36), (0.04, 0.41)], seg=6), 'neck', COL['skin'])
piece(xform(ball(0.088, 8, 6, 1.08), (0, 0.45, 0.005)), 'head', COL['skin'])
piece(xform(box(0.018, 0.03, 0.02), (0, 0.435, 0.09)), 'nose', COL['skin'])
for sx, side in ((1, 'L'), (-1, 'R')):
    piece(xform(box(0.04, 0.012, 0.004), (0.033 * sx, 0.465, 0.084)), f'brow{side}', COL['hair'])
    piece(xform(box(0.018, 0.014, 0.004), (0.032 * sx, 0.448, 0.086)), f'eye{side}', 0x141010)
piece(xform(ball(0.092, 8, 5, 0.9), (0, 0.47, -0.015)), 'hair', COL['hair'])

lam = RK['lamellar']
for k, (y0, y1, r0, r1) in enumerate([(0.09, 0.17, 0.168, 0.172), (0.17, 0.25, 0.174, 0.176), (0.25, 0.33, 0.176, 0.16)]):
    piece(lathe([(r0, y0), (r1 + 0.008, y0 + 0.012), (r1, y1)], seg=8, sz=0.7, cap_top=False, cap_bottom=False), f'plates{k}', COL['lacquer'], slot=lam)
    piece(lathe([(r0 + 0.004, y0 + 0.004), (r0 + 0.006, y0 + 0.012)], seg=8, sz=0.7, cap_top=False, cap_bottom=False), f'rivets{k}', COL['bronze'], slot=lam)
for sx, side in ((1, 'L'), (-1, 'R')):
    bm = lathe([(0.0, 0.0), (0.07, 0.0), (0.085, -0.04), (0.09, -0.1)], seg=6, cap_top=False, cap_bottom=False)
    piece(xform(bm, (0.175 * sx, 0.36, 0), (0, 0, -0.5 * sx), (1, 1, 1.15)), f'pauldron{side}', COL['lacquer'], slot=lam)
    piece(xform(box(0.11, 0.012, 0.16), (0.2 * sx, 0.275, 0), (0, 0, -0.55 * sx)), f'pauldronEdge{side}', 'tint', slot=lam, tint=1, value=90)

hy0 = HEAD_DY
helm = RK['helmet']
piece(lathe([(0.112, 0.86 + hy0), (0.114, 0.92 + hy0), (0.1, 0.97 + hy0), (0.06, 1.01 + hy0), (0.0, 1.025 + hy0)], seg=8), 'helmet', COL['metal'], slot=helm)
piece(lathe([(0.135, 0.85 + hy0), (0.12, 0.875 + hy0)], seg=8, cap_top=False), 'helmetRim', COL['metal'], slot=helm)
piece(xform(box(0.2, 0.09, 0.02), (0, 0.83 + hy0, -0.1), (0.25, 0, 0)), 'neckGuard', COL['metal'], slot=helm)
piece(lathe([(0.03, 1.02 + hy0), (0.02, 1.07 + hy0), (0.0, 1.13 + hy0)], seg=5), 'plumeTip', 'tint', slot=helm, tint=1, value=100)

pl = RK['plume']  # generals' gilded helmet with a long plume
piece(lathe([(0.118, 0.85 + hy0), (0.12, 0.92 + hy0), (0.105, 0.98 + hy0), (0.06, 1.02 + hy0), (0.0, 1.04 + hy0)], seg=10), 'goldHelmet', COL['gold'], slot=pl)
piece(lathe([(0.15, 0.845 + hy0), (0.125, 0.875 + hy0)], seg=10, cap_top=False), 'goldRim', COL['gold'], slot=pl)
piece(xform(box(0.22, 0.03, 0.03), (0, 0.61, 0.06)), 'goldBrow', COL['gold'], slot=pl)
plume = lathe([(0.035, 0.0), (0.05, 0.12), (0.035, 0.26), (0.0, 0.36)], seg=6, sz=0.5)
piece(rot_x(xform(plume, (0, 0.6, -0.02)), -0.9, (0, 0.6, -0.02)), 'plume', 'tint', slot=pl, tint=1, value=100)
for sx in (1, -1):
    piece(xform(lathe([(0.012, 0.0), (0.0, 0.16)], seg=4), (0.1 * sx, 0.6, 0.04), (0, 0, -0.45 * sx)), 'wing', COL['gold'], slot=pl)

bun = RK['bun']
piece(xform(ball(0.098, 8, 5, 0.88), (0, 0.48, -0.012)), 'bunHair', COL['hair'], slot=bun)
piece(xform(ball(0.048, 6, 4), (0.0, 0.565, -0.03)), 'bun', COL['hair'], slot=bun)
piece(lathe([(0.05, 0.53), (0.05, 0.55)], seg=6), 'bunTie', 'tint', slot=bun, tint=1, value=100)
piece(xform(box(0.12, 0.012, 0.012), (0, 0.6, -0.03)), 'bunPin', COL['gold'], slot=bun)
piece(xform(box(0.2, 0.5, 0.02), (0, 0.27, -0.11), (0.08, 0, 0)), 'longHair', COL['hair'], slot=bun)

mk = RK['mask']
piece(xform(box(0.17, 0.12, 0.03, 0.01), (0, 0.45, 0.085)), 'mask', COL['metal'], slot=mk)
for sx in (1, -1):
    piece(xform(box(0.045, 0.014, 0.01), (0.038 * sx, 0.465, 0.102)), 'maskEye', 0x0d0b0a, slot=mk)
piece(xform(box(0.06, 0.008, 0.01), (0, 0.415, 0.102)), 'maskMouth', 0x0d0b0a, slot=mk)

hn = RK['horns']
for sx in (1, -1):
    horn = lathe([(0.032, 0.0), (0.026, 0.1), (0.014, 0.19), (0.0, 0.25)], seg=6)
    piece(xform(horn, (0.11 * sx, 0.57, 0), (0, 0, -0.85 * sx)), 'horn', COL['cream'], slot=hn)

cp = RK['cape']
cape = bmesh.new()
rows = [(0.34, 0.0, 0.17), (0.18, -0.03, 0.2), (0.0, -0.075, 0.22), (-0.2, -0.13, 0.25), (-0.36, -0.2, 0.27)]
grid = []
for y, z, w in rows:
    grid.append([cape.verts.new((w * (i / 3 - 1), y, z - 0.1 - 0.025 * abs(i / 3 - 1) ** 2 * -1)) for i in range(7)])
for a, b in zip(grid, grid[1:]):
    for i in range(6):
        cape.faces.new((a[i], a[i + 1], b[i + 1], b[i]))
bmesh.ops.solidify(cape, geom=list(cape.faces), thickness=0.012)
piece(cape, 'cape', 'tint', 7, cp, tint=1, value=68)
piece(xform(box(0.34, 0.03, 0.05), (0, 0.345, -0.1)), 'capeClasp', COL['gold'], 7, cp)

# arms, held forward like the reins / a ready weapon
for sx, part, side in ((-1, 3, 'R'), (1, 5, 'L')):
    x, pivot = 0.185 * sx, (0.185 * sx, SH_R[1], 0.0)
    for bm, label, color, tint, value in (
            (xform(lathe([(0.052, 0.12), (0.058, 0.25), (0.05, 0.33)], seg=6), (x, 0, 0)), 'sleeve', 'tint', 1, 85),
            (xform(lathe([(0.04, 0.02), (0.046, 0.07), (0.05, 0.13)], seg=6), (x, 0, 0.005)), 'bracer', COL['leather'], 0, 100),
            (xform(ball(0.038, 6, 4, 1.1), (x, -0.01, 0.015)), 'hand', COL['skin'], 0, 100)):
        piece(rot_x(bm, ARM_A, pivot), f'{label}{side}', color, part, tint=tint, value=value)


def shaft(length, y_mid, r=0.014, color=COL['wood'], label='shaft', slot=0):
    piece(xform(lathe([(r, -length / 2), (r * 1.1, length / 2)], seg=6), (HX, HY + y_mid, HZ)), label, color, 4, slot)


s = RK['ji']
shaft(2.0, 0.45, label='jiShaft', slot=s)
piece(xform(blade(0.16, 0.055, 0.016), (HX, HY + 1.45, HZ)), 'jiHead', COL['steel'], 4, s)
piece(xform(blade(0.17, 0.05, 0.012, 0.3), (HX, HY + 1.33, HZ + 0.01), (math.pi / 2, 0, 0)), 'jiBlade', COL['steel'], 4, s)
piece(xform(lathe([(0.0, 0.0), (0.035, 0.03), (0.02, 0.09)], seg=6), (HX, HY + 1.23, HZ)), 'jiTassel', 'tint', 4, s, tint=1, value=100)

s = RK['guandao']  # glaive with a broad curved blade (Ou Ki)
shaft(1.9, 0.4, 0.016, COL['lacquer'], 'glaiveShaft', s)
gb = bmesh.new()
prof = [(0.0, 0.0), (0.06, 0.0), (0.085, 0.14), (0.08, 0.3), (0.03, 0.44), (-0.01, 0.46), (-0.02, 0.3), (-0.015, 0.0)]
vs = [gb.verts.new((0.0, y, x)) for x, y in prof]
gb.faces.new(vs)
bmesh.ops.solidify(gb, geom=list(gb.faces), thickness=0.022)
piece(xform(gb, (HX, HY + 1.33, HZ)), 'glaiveBlade', COL['steel'], 4, s)
piece(xform(lathe([(0.04, 0.0), (0.04, 0.05)], seg=8), (HX, HY + 1.29, HZ)), 'glaiveRing', COL['gold'], 4, s)
piece(xform(lathe([(0.0, 0.0), (0.045, 0.04), (0.025, 0.12)], seg=6), (HX, HY + 1.17, HZ)), 'glaiveTassel', 'tint', 4, s, tint=1, value=100)

s = RK['sword']
piece(xform(blade(0.5, 0.042, 0.012, 0.12), (HX, HY + 0.04, HZ + 0.03), (0.45, 0, 0)), 'swordBlade', COL['steel'], 4, s)
piece(xform(box(0.1, 0.022, 0.04, 0.006), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGuard', COL['gold'], 4, s)
piece(xform(lathe([(0.014, -0.1), (0.014, 0.0)], seg=5), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGrip', COL['leather'], 4, s)

s = RK['mace']
shaft(1.25, 0.3, 0.024, COL['wood'], 'maceShaft', s)
piece(xform(lathe([(0.05, 0.0), (0.09, 0.08), (0.085, 0.26), (0.05, 0.34)], seg=8), (HX, HY + 0.82, HZ)), 'maceHead', COL['metal'], 4, s)
for i in range(8):
    a = i / 8 * math.pi * 2
    for yy in (0.92, 1.06):
        spike = xform(lathe([(0.025, 0.0), (0.0, 0.08)], seg=4), (HX + math.cos(a) * 0.085, HY + yy, HZ + math.sin(a) * 0.085), (0, -a, -math.pi / 2))
        piece(spike, 'maceSpike', COL['steel'], 4, s)

s = RK['axe']
shaft(2.0, 0.45, 0.018, COL['wood'], 'axeShaft', s)
ab = bmesh.new()
prof = [(0.0, -0.12), (0.06, -0.2), (0.3, -0.26), (0.34, 0.0), (0.3, 0.26), (0.06, 0.2), (0.0, 0.12)]
vs = [ab.verts.new((0.0, y, x)) for x, y in prof]
ab.faces.new(vs)
bmesh.ops.solidify(ab, geom=list(ab.faces), thickness=0.025)
piece(xform(ab, (HX, HY + 1.32, HZ)), 'axeBlade', COL['steel'], 4, s)
piece(xform(box(0.035, 0.14, 0.1), (HX, HY + 1.32, HZ - 0.05)), 'axeBack', COL['metal'], 4, s)

s = RK['bow']
bw = bmesh.new()
pts = []
for i in range(11):
    t = -1 + 2 * i / 10
    pts.append((0.0, 0.34 * t, 0.12 * (1 - t * t)))
for k in range(10):
    seg = lathe([(0.013, 0.0), (0.011, 1.0)], seg=4)
    (x0, y0, z0), (x1, y1, z1) = pts[k], pts[k + 1]
    for v in seg.verts:
        f = v.co.y
        v.co.y = y0 + (y1 - y0) * f
        v.co.z += z0 + (z1 - z0) * f
    piece(xform(seg, (-HX, HY, HZ + 0.02)), 'bow', COL['lacquer'], 5, s)
piece(xform(box(0.004, 0.68, 0.004), (-HX, HY, HZ + 0.02)), 'bowString', COL['cream'], 5, s)

s = RK['round']
piece(xform(lathe([(0.0, -0.02), (0.21, -0.02), (0.215, 0.0), (0.2, 0.02), (0.0, 0.025)], seg=10), (0.27, 0.12, 0.08), (0, 0, -math.pi / 2)),
      'roundShield', COL['wood'], 5, s)
piece(xform(lathe([(0.0, 0.0), (0.185, 0.0)], seg=10, cap_top=False), (0.292, 0.12, 0.08), (0, 0, -math.pi / 2)), 'roundFace', 'tint', 5, s, tint=1, value=95)
piece(xform(lathe([(0.05, 0.0), (0.03, 0.03), (0.0, 0.045)], seg=8), (0.293, 0.12, 0.08), (0, 0, -math.pi / 2)), 'roundBoss', COL['gold'], 5, s)

s = RK['quiver']
piece(xform(lathe([(0.04, -0.17), (0.048, 0.17)], seg=6), (0.08, 0.24, -0.13), (0, 0, -0.35)), 'quiver', COL['leather'], 0, s)
for k in range(4):
    piece(xform(box(0.018, 0.07, 0.006), (0.14 + ((k % 2) * 0.03 - 0.015) * 0.5, 0.44, -0.13 + (k // 2) * 0.025 - 0.012), (0, 0, -0.35)), 'fletch', COL['cream'], 0, s)

s = RK['pole']
piece(xform(lathe([(0.018, 0.0), (0.022, 2.4)], seg=6), (-0.25, -0.4, 0.08)), 'pole', COL['wood'], 0, s)
piece(xform(blade(0.12, 0.05, 0.03, 0.5), (-0.25, 2.0, 0.08)), 'poleTip', COL['gold'], 0, s)

export(os.path.join(outdir, 'rider.glb'), 'units_cav rider')

# =============================================================================================== horse
reset()


def along_z(bm, pivot=(0, 0, 0)):
    """a lathe built along +y turned to run along +z (forward)"""
    return rot_x(bm, math.pi / 2, pivot)


body = along_z(lathe([(0.0, -0.172), (0.035, -0.165), (0.062, -0.135), (0.073, -0.08), (0.07, -0.01), (0.072, 0.06), (0.068, 0.11),
                      (0.05, 0.155), (0.0, 0.17)], seg=10, sx=0.88))
piece(xform(body, (0, 0.183, -0.005)), 'body', 'tint', 0, tint=2, value=100)
# neck and head (part 5, pivot at the withers)
neck = lathe([(0.046, 0.0), (0.04, 0.07), (0.031, 0.15)], seg=8, sx=0.72)
piece(rot_x(xform(neck, (0, 0.2, 0.115)), 0.6, (0, 0.2, 0.115)), 'neck', 'tint', 5, tint=2, value=96)
head = lathe([(0.032, 0.0), (0.03, 0.05), (0.022, 0.1), (0.017, 0.125)], seg=8, sx=0.8)
piece(rot_x(xform(head, (0, 0.3, 0.17)), math.pi / 2 + 0.75, (0, 0.3, 0.17)), 'head', 'tint', 5, tint=2, value=92)
piece(xform(ball(0.019, 6, 4), (0, 0.222, 0.255)), 'muzzle', 0x2a211c, 5)
for sx in (1, -1):
    piece(xform(lathe([(0.009, 0.0), (0.0, 0.032)], seg=4), (0.016 * sx, 0.33, 0.165), (-0.2, 0, -0.25 * sx)), 'ear', 'tint', 5, tint=2, value=85)
    piece(xform(box(0.006, 0.008, 0.012), (0.026 * sx, 0.3, 0.205)), 'eye', 0x111111, 5)
mane = bmesh.new()
mp = [(0.205, 0.1), (0.24, 0.13), (0.275, 0.155), (0.31, 0.175), (0.33, 0.18)]
for (y0, z0), (y1, z1) in zip(mp, mp[1:]):
    b = box(0.014, 0.05, 0.045)
    piece(xform(b, ((0.0), (y0 + y1) / 2 + 0.012, (z0 + z1) / 2 - 0.018), (0.6, 0, 0)), 'mane', COL['hair'], 5)
piece(xform(box(0.012, 0.035, 0.02), (0, 0.335, 0.19), (0.4, 0, 0)), 'forelock', COL['hair'], 5)
# legs (pivots at the shoulders / hips)
for x, z, part in ((0.036, 0.1, 1), (-0.036, 0.1, 2), (0.036, -0.1, 3), (-0.036, -0.1, 4)):
    back = z < 0
    piece(xform(lathe([(0.016, 0.085), (0.022, 0.12), (0.028, 0.16)], seg=6, sz=1.2), (x, 0, z - (0.008 if back else 0))), 'upper', 'tint', part, tint=2, value=88)
    piece(xform(lathe([(0.011, 0.025), (0.012, 0.06), (0.016, 0.09)], seg=6), (x, 0, z + (0.006 if back else 0))), 'cannon', 'tint', part, tint=2, value=78)
    piece(xform(lathe([(0.0, 0.0), (0.017, 0.0), (0.015, 0.026), (0.011, 0.03)], seg=6), (x, 0, z + 0.005)), 'hoof', 0x1c1612, part)
# tail
tail = lathe([(0.016, 0.0), (0.022, 0.06), (0.018, 0.12), (0.0, 0.16)], seg=6, sx=0.7)
piece(rot_x(xform(tail, (0, 0.205, -0.165)), math.pi - 0.45, (0, 0.205, -0.165)), 'tail', COL['hair'], 6)
# tack
piece(xform(lathe([(0.064, 0.0), (0.066, 0.018)], seg=10, sx=0.9, cap_bottom=False), (0, 0.245, -0.01)), 'saddle', COL['leather'])
piece(xform(box(0.07, 0.03, 0.03, 0.006), (0, 0.27, 0.035)), 'pommel', COL['leather'])
piece(xform(box(0.07, 0.025, 0.03, 0.006), (0, 0.265, -0.06)), 'cantle', COL['leather'])
for sx in (1, -1):
    piece(xform(box(0.004, 0.1, 0.012), (0.066 * sx, 0.2, 0.0)), 'stirrupStrap', COL['belt'])
# saddle cloth in the player's colour (HK.cloth)
s = HK['cloth']
piece(xform(lathe([(0.082, 0.17), (0.076, 0.215), (0.07, 0.25)], seg=10, sx=0.95, cap_top=False, cap_bottom=False), (0, 0, -0.01), (0, 0, 0), (1, 1, 1.35)),
      'saddleCloth', 'tint', 0, s, tint=1, value=90)
piece(xform(lathe([(0.083, 0.165), (0.083, 0.178)], seg=10, sx=0.95, cap_top=False, cap_bottom=False), (0, 0, -0.01), (0, 0, 0), (1, 1, 1.35)),
      'clothTrim', COL['gold'], 0, s)
# lacquered barding (HK.barding) and chanfron (HK.chanfron)
s = HK['barding']
bard = along_z(lathe([(0.0, -0.16), (0.07, -0.13), (0.079, -0.07), (0.077, 0.0), (0.079, 0.07), (0.07, 0.12), (0.0, 0.15)], seg=10, sx=0.9))
piece(xform(bard, (0, 0.18, -0.008)), 'barding', 'tint', 0, s, tint=1, value=80)
peytral = along_z(lathe([(0.0, 0.0), (0.068, 0.004), (0.07, 0.03), (0.06, 0.05)], seg=10, sx=0.9, cap_bottom=False))
piece(xform(peytral, (0, 0.17, 0.1)), 'peytral', COL['lacquer'], 0, s)
for z in (-0.1, -0.03, 0.04):
    band = along_z(lathe([(0.08, 0.0), (0.08, 0.012)], seg=10, sx=0.9, cap_top=False, cap_bottom=False))
    piece(xform(band, (0, 0.18, z)), 'bardingBand', COL['bronze'], 0, s)
s = HK['chanfron']
piece(rot_x(xform(box(0.05, 0.1, 0.012, 0.004), (0, 0.3, 0.205)), math.pi / 2 + 0.75 - math.pi / 2, (0, 0.3, 0.17)), 'chanfron', COL['metal'], 5, s)
piece(rot_x(xform(lathe([(0.012, 0.0), (0.0, 0.04)], seg=4), (0, 0.32, 0.18)), 0.2, (0, 0.32, 0.18)), 'chanfronSpike', COL['gold'], 5, s)

export(os.path.join(outdir, 'horse.glb'), 'units_cav horse')
