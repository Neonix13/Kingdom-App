# Foot soldier miniature for the 3D view (public/js/map3d/units3d.js), built procedurally in Blender.
# Run: blender --background --factory-startup --python blender/units_foot.py -- <out.glb>
#
# Every object is one rig piece; its name carries what units3d.js needs:  p<part>_s<slot>_t<tint>[v<value>]_<label>
#   part  0 body, 1 left leg (+X), 2 right leg, 3 right arm, 4 right-hand weapon, 5 left arm / shield
#   slot  0 always shown, otherwise the kit bit (FK in units3d.js) that shows the piece
#   tint  0 material colour, 1 player colour x value/100, 2 unit coat colour x value/100
# Units: the soldier is 1 tall ("man units"), the game scales him. Game axes: y up, +z forward, right hand at -x.
# Blender axes here: z up, -y forward (the glTF exporter turns them into the game's), pivots as in F_PIV.
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kb_rig import *  # noqa: F401,F403

reset()


# =============================================================================================== body
HIP_Y = 0.46
for sx, part, side in ((1, 1, 'L'), (-1, 2, 'R')):
    x = 0.075 * sx
    piece(xform(lathe([(0.05, 0.07), (0.056, 0.24), (0.066, 0.36), (0.07, 0.47)], seg=6), (x, 0, 0)),
          f'leg{side}', COL['pants'], part)
    piece(xform(lathe([(0.0, 0.0), (0.052, 0.0), (0.055, 0.05), (0.05, 0.16), (0.046, 0.2)], seg=6, sz=1.0),
                (x, 0, 0.012)), f'boot{side}', COL['leather'], part)
    piece(xform(box(0.085, 0.045, 0.1, 0.01), (x, 0.022, 0.055)), f'toe{side}', COL['leather'], part)
    # cloth wrapping at the shin (Qin puttees)
    piece(xform(lathe([(0.057, 0.2), (0.061, 0.23), (0.057, 0.26)], seg=6, cap_top=False, cap_bottom=False), (x, 0, 0)),
          f'wrap{side}', COL['cream'], part)

# robe skirt and tunic in the player's colour (darker below)
piece(lathe([(0.21, 0.3), (0.19, 0.36), (0.165, 0.46), (0.15, 0.52)], seg=8, sz=0.8), 'skirt', 'tint', tint=1, value=70)
piece(lathe([(0.15, 0.48), (0.16, 0.6), (0.165, 0.7), (0.15, 0.78), (0.09, 0.81)], seg=8, sz=0.66), 'tunic', 'tint', tint=1, value=100)
# crossed collar
piece(xform(box(0.03, 0.16, 0.012), (0.035, 0.73, 0.105), (0, 0, -0.45)), 'collarL', COL['cream'])
piece(xform(box(0.03, 0.16, 0.012), (-0.035, 0.73, 0.105), (0, 0, 0.45)), 'collarR', COL['cream'])
piece(lathe([(0.158, 0.48), (0.162, 0.5), (0.162, 0.53), (0.158, 0.55)], seg=8, sz=0.68), 'belt', COL['belt'])
piece(xform(box(0.045, 0.035, 0.012), (0, 0.515, 0.112)), 'buckle', COL['bronze'])
piece(lathe([(0.042, 0.79), (0.04, 0.84)], seg=6), 'neck', COL['skin'])
piece(xform(ball(0.088, 8, 6, 1.08), (0, 0.885, 0.005)), 'head', COL['skin'])
piece(xform(box(0.018, 0.03, 0.02), (0, 0.87, 0.09)), 'nose', COL['skin'])
piece(xform(box(0.04, 0.012, 0.004), (0.033, 0.9, 0.084)), 'browL', COL['hair'])
piece(xform(box(0.04, 0.012, 0.004), (-0.033, 0.9, 0.084)), 'browR', COL['hair'])
# short hair under any headgear
piece(xform(ball(0.092, 8, 5, 0.9), (0, 0.905, -0.015)), 'hair', COL['hair'])

# =============================================================================================== armour (lamellar)
lam = FK['lamellar']
for k, (y0, y1, r0, r1) in enumerate([(0.52, 0.6, 0.168, 0.172), (0.6, 0.68, 0.174, 0.176), (0.68, 0.76, 0.176, 0.16)]):
    piece(lathe([(r0, y0), (r1 + 0.008, y0 + 0.012), (r1, y1)], seg=8, sz=0.7, cap_top=False, cap_bottom=False),
          f'plates{k}', COL['lacquer'], slot=lam)
    piece(lathe([(r0 + 0.004, y0 + 0.004), (r0 + 0.006, y0 + 0.012)], seg=8, sz=0.7, cap_top=False, cap_bottom=False),
          f'rivets{k}', COL['bronze'], slot=lam)
piece(lathe([(0.2, 0.4), (0.185, 0.47), (0.17, 0.53)], seg=8, sz=0.78, cap_top=False, cap_bottom=False),
      'tassets', COL['lacquer'], slot=lam)
piece(lathe([(0.202, 0.398), (0.202, 0.41)], seg=8, sz=0.78, cap_top=False, cap_bottom=False), 'tassetEdge', 'tint', slot=lam, tint=1, value=90)
for sx, side in ((1, 'L'), (-1, 'R')):
    bm = lathe([(0.0, 0.0), (0.07, 0.0), (0.085, -0.04), (0.09, -0.1)], seg=6, cap_top=False, cap_bottom=False)
    piece(xform(bm, (0.175 * sx, 0.79, 0), (0, 0, -0.5 * sx), (1, 1, 1.15)), f'pauldron{side}', COL['lacquer'], slot=lam)
    piece(xform(box(0.11, 0.012, 0.16), (0.2 * sx, 0.705, 0), (0, 0, -0.55 * sx)), f'pauldronEdge{side}', 'tint', slot=lam, tint=1, value=90)

# =============================================================================================== headgear
helm = FK['helmet']
piece(lathe([(0.112, 0.86), (0.114, 0.92), (0.1, 0.97), (0.06, 1.01), (0.0, 1.025)], seg=8), 'helmet', COL['metal'], slot=helm)
piece(lathe([(0.135, 0.85), (0.12, 0.875)], seg=8, cap_top=False), 'helmetRim', COL['metal'], slot=helm)
piece(xform(box(0.2, 0.09, 0.02), (0, 0.83, -0.1), (0.25, 0, 0)), 'neckGuard', COL['metal'], slot=helm)
piece(xform(box(0.02, 0.08, 0.06), (0.105, 0.83, 0.03)), 'cheekL', COL['metal'], slot=helm)
piece(xform(box(0.02, 0.08, 0.06), (-0.105, 0.83, 0.03)), 'cheekR', COL['metal'], slot=helm)
piece(lathe([(0.012, 1.02), (0.01, 1.06)], seg=4), 'crest', COL['bronze'], slot=helm)
piece(lathe([(0.03, 1.05), (0.02, 1.1), (0.0, 1.16)], seg=5), 'plume', 'tint', slot=helm, tint=1, value=100)

bun = FK['bun']
piece(xform(ball(0.098, 8, 5, 0.88), (0, 0.915, -0.012)), 'bunHair', COL['hair'], slot=bun)
piece(xform(ball(0.048, 6, 4), (0.0, 1.0, -0.03)), 'bun', COL['hair'], slot=bun)
piece(lathe([(0.05, 0.965), (0.05, 0.985)], seg=6), 'bunTie', 'tint', slot=bun, tint=1, value=100)
piece(xform(box(0.02, 0.012, 0.012), (0, 1.045, -0.03)), 'bunPin', COL['gold'], slot=bun)

hood = FK['hood']
piece(xform(ball(0.112, 8, 6, 1.1), (0, 0.9, -0.022)), 'hood', COL['dark'], slot=hood)
piece(xform(box(0.16, 0.05, 0.03), (0, 0.85, 0.08)), 'mask', COL['dark'], slot=hood)
piece(xform(box(0.13, 0.012, 0.005), (0, 0.9, 0.096)), 'eyes', 0x111111, slot=hood)

straw = FK['straw']
piece(lathe([(0.255, 0.95), (0.2, 0.975), (0.06, 1.05), (0.0, 1.075)], seg=12), 'hat', COL['straw'], slot=straw)
piece(lathe([(0.255, 0.945), (0.255, 0.955)], seg=12, cap_top=False, cap_bottom=False), 'hatRim', 0xa88a48, slot=straw)
piece(lathe([(0.09, 0.95), (0.092, 0.965)], seg=8, cap_top=False, cap_bottom=False), 'hatBand', 'tint', slot=straw, tint=1, value=90)

cloak = FK['cloak']
piece(lathe([(0.235, 0.3), (0.215, 0.45), (0.19, 0.62), (0.165, 0.77), (0.09, 0.82)], seg=8, sz=0.85, cap_bottom=False), 'cloak', COL['dark'], slot=cloak)
piece(lathe([(0.238, 0.3), (0.234, 0.34)], seg=8, sz=0.86, cap_top=False, cap_bottom=False), 'cloakHem', 'tint', slot=cloak, tint=1, value=90)

# =============================================================================================== arms
for sx, part, side in ((-1, 3, 'R'), (1, 5, 'L')):
    x = 0.185 * sx
    piece(xform(lathe([(0.052, 0.55), (0.058, 0.68), (0.05, 0.76)], seg=6), (x, 0, 0)), f'sleeve{side}', 'tint', part, tint=1, value=85)
    piece(xform(lathe([(0.04, 0.45), (0.046, 0.5), (0.05, 0.56)], seg=6), (x, 0, 0.005)), f'bracer{side}', COL['leather'], part)
    piece(xform(ball(0.038, 6, 4, 1.1), (x, 0.42, 0.015)), f'hand{side}', COL['skin'], part)

# =============================================================================================== right-hand weapons (part 4)
HX, HY, HZ = -0.185, 0.42, 0.04


def shaft(length, y_mid, r=0.013, color=COL['wood']):
    return xform(lathe([(r, -length / 2), (r * 1.1, length / 2)], seg=6), (HX, y_mid, HZ))


sp = FK['spear']
piece(shaft(1.35, 0.6), 'spearShaft', COL['wood'], 4, sp)
piece(xform(blade(0.15, 0.055, 0.016), (HX, 1.27, HZ)), 'spearHead', COL['steel'], 4, sp)
piece(xform(lathe([(0.02, 0.0), (0.018, 0.05)], seg=6), (HX, 1.22, HZ)), 'spearSocket', COL['bronze'], 4, sp)
piece(xform(lathe([(0.0, 0.0), (0.035, 0.03), (0.02, 0.09)], seg=6), (HX, 1.13, HZ)), 'spearTassel', 'tint', 4, sp, tint=1, value=100)

ji = FK['ji']
piece(shaft(1.8, 0.82), 'jiShaft', COL['wood'], 4, ji)
piece(xform(blade(0.14, 0.05, 0.015), (HX, 1.72, HZ)), 'jiHead', COL['steel'], 4, ji)
piece(xform(blade(0.17, 0.05, 0.012, 0.3), (HX, 1.62, HZ + 0.01), (math.pi / 2, 0, 0)), 'jiBlade', COL['steel'], 4, ji)
piece(xform(lathe([(0.0, 0.0), (0.035, 0.03), (0.02, 0.09)], seg=6), (HX, 1.52, HZ)), 'jiTassel', 'tint', 4, ji, tint=1, value=100)

# ge (dagger-axe): a hooked blade across the top of the shaft, no point
ge = FK['ge']
piece(shaft(1.6, 0.72), 'geShaft', COL['wood'], 4, ge)
piece(xform(lathe([(0.017, 0.0), (0.014, 0.05), (0.0, 0.07)], seg=6), (HX, 1.52, HZ)), 'geCap', COL['bronze'], 4, ge)
piece(xform(blade(0.2, 0.055, 0.012, 0.3), (HX, 1.47, HZ + 0.005), (math.pi / 2 - 0.12, 0, 0)), 'geBlade', COL['bronze'], 4, ge)
piece(xform(box(0.012, 0.11, 0.03), (HX, 1.42, HZ + 0.03)), 'geHu', COL['bronze'], 4, ge)
piece(xform(lathe([(0.0, 0.0), (0.035, 0.03), (0.02, 0.09)], seg=6), (HX, 1.3, HZ)), 'geTassel', 'tint', 4, ge, tint=1, value=100)

sw = FK['sword']
piece(xform(blade(0.46, 0.04, 0.012, 0.12), (HX, HY + 0.04, HZ + 0.03), (0.45, 0, 0)), 'swordBlade', COL['steel'], 4, sw)
piece(xform(box(0.1, 0.022, 0.04, 0.006), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGuard', COL['bronze'], 4, sw)
piece(xform(lathe([(0.014, -0.09), (0.014, 0.0)], seg=5), (HX, HY + 0.035, HZ + 0.02), (0.45, 0, 0)), 'swordGrip', COL['leather'], 4, sw)

xb = FK['crossbow']
piece(xform(box(0.04, 0.045, 0.4, 0.008), (-0.1, 0.5, 0.2)), 'xbowStock', COL['wood'], 4, xb)
for sx, side in ((1, 'L'), (-1, 'R')):
    piece(xform(box(0.22, 0.026, 0.03, 0.005), (-0.1 + 0.11 * sx, 0.505, 0.36 - 0.02), (0, -0.22 * sx, 0)), f'xbowArm{side}', COL['lacquer'], 4, xb)
piece(xform(box(0.4, 0.006, 0.006), (-0.1, 0.505, 0.3)), 'xbowString', COL['cream'], 4, xb)
piece(xform(box(0.03, 0.03, 0.06), (-0.1, 0.48, 0.12)), 'xbowLock', COL['bronze'], 4, xb)

fo = FK['fork']
piece(shaft(1.25, 0.58, 0.012), 'forkShaft', COL['woodLight'], 4, fo)
piece(xform(box(0.13, 0.025, 0.025), (HX, 1.2, HZ)), 'forkBar', COL['metal'], 4, fo)
for dx in (-0.055, 0.0, 0.055):
    piece(xform(lathe([(0.008, 0.0), (0.0, 0.15)], seg=4), (HX + dx, 1.21, HZ)), 'forkTine', COL['metal'], 4, fo)

hm = FK['hammer']
piece(xform(lathe([(0.014, -0.1), (0.014, 0.4)], seg=5), (HX, HY, HZ)), 'hammerHandle', COL['woodLight'], 4, hm)
piece(xform(box(0.17, 0.085, 0.095, 0.012), (HX, HY + 0.4, HZ)), 'hammerHead', COL['metal'], 4, hm)

sh = FK['shovel']
piece(shaft(1.0, 0.66, 0.012), 'shovelShaft', COL['woodLight'], 4, sh)
piece(xform(box(0.13, 0.17, 0.018, 0.006), (HX, 0.08, HZ)), 'shovelBlade', COL['metal'], 4, sh)
piece(xform(box(0.09, 0.02, 0.02), (HX, 1.17, HZ)), 'shovelGrip', COL['woodLight'], 4, sh)

dg = FK['daggers']
for part, x in ((4, HX), (5, -HX)):
    piece(xform(blade(0.2, 0.03, 0.01, 0.25), (x, HY + 0.01, HZ + 0.06), (1.3, 0, 0)), 'dagger', COL['steel'], part, dg)
    piece(xform(box(0.05, 0.014, 0.02), (x, HY + 0.01, HZ + 0.04), (1.3, 0, 0)), 'daggerGuard', COL['bronze'], part, dg)

# =============================================================================================== shields (left arm)
rd = FK['round']
piece(xform(lathe([(0.0, -0.02), (0.21, -0.02), (0.215, 0.0), (0.2, 0.02), (0.0, 0.025)], seg=10), (0.205, 0.55, 0.12), (math.pi / 2, 0, 0)),
      'roundShield', COL['wood'], 5, rd)
piece(xform(lathe([(0.0, 0.0), (0.185, 0.0)], seg=10, cap_top=False), (0.205, 0.55, 0.142), (math.pi / 2, 0, 0)), 'roundFace', 'tint', 5, rd, tint=1, value=95)
piece(xform(lathe([(0.05, 0.0), (0.03, 0.03), (0.0, 0.045)], seg=8), (0.205, 0.55, 0.143), (math.pi / 2, 0, 0)), 'roundBoss', COL['bronze'], 5, rd)

tw = FK['tower']
piece(xform(box(0.42, 0.82, 0.03, 0.01), (0.15, 0.47, 0.15)), 'towerShield', COL['wood'], 5, tw)
piece(xform(box(0.35, 0.72, 0.01), (0.15, 0.47, 0.168)), 'towerFace', 'tint', 5, tw, tint=1, value=95)
piece(xform(box(0.06, 0.06, 0.02, 0.008), (0.15, 0.5, 0.175)), 'towerBoss', COL['bronze'], 5, tw)
for y in (0.15, 0.79):
    piece(xform(box(0.42, 0.03, 0.035), (0.15, y, 0.152)), 'towerBand', COL['bronze'], 5, tw)

# =============================================================================================== back / carried gear
qv = FK['quiver']
piece(xform(lathe([(0.04, -0.17), (0.048, 0.17)], seg=6), (0.08, 0.66, -0.13), (0, 0, -0.35)), 'quiver', COL['leather'], 0, qv)
for k in range(4):
    dx, dz = (k % 2) * 0.03 - 0.015, (k // 2) * 0.025 - 0.012
    piece(xform(box(0.018, 0.07, 0.006), (0.14 + dx * 0.5, 0.86, -0.13 + dz), (0, 0, -0.35)), 'fletch', COL['cream'], 0, qv)

pl = FK['planks']
piece(xform(box(0.13, 0.05, 0.72, 0.006), (-0.15, 0.82, 0.04)), 'planks', COL['woodLight'], 0, pl)
piece(xform(box(0.135, 0.055, 0.02), (-0.15, 0.82, 0.25)), 'plankRope', COL['cream'], 0, pl)

po = FK['pole']
AX, AZ = -0.235, 0.03
piece(xform(lathe([(0.018, 0.0), (0.022, 2.1)], seg=6), (AX, -0.05, AZ)), 'pole', COL['wood'], 0, po)
piece(xform(blade(0.12, 0.05, 0.03, 0.5), (AX, 2.05, AZ)), 'poleTip', COL['gold'], 0, po)
piece(xform(lathe([(0.03, 0.0), (0.03, 0.03)], seg=6), (AX, 2.02, AZ)), 'poleRing', COL['gold'], 0, po)

# =============================================================================================== export
export(sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "foot.glb", "units_foot")
