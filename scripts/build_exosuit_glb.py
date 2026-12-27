#!/usr/bin/env python3
"""
Procedural high-craft AAA Exo-Suit GLB generator for SoliStation using Blender 5.x.
Exports `src/assets/exosuit.glb` with articulated named parts (origins at exact
joint pivots), smooth subdivision + beveled hard-surface armor plates, and
semantic material slots (`suit_primary`, `suit_dark`, `suit_accent`,
`suit_visor`, `suit_metal`) so PlayerRig can apply cel-shading, ink edges, and
live color themes at runtime.

Coordinate note:
  Blender (+X right, +Y forward, +Z up) -> glTF (+X right, +Y up, -Z forward),
  matching SoliStation Controls where -Z is forward and +Y is up!
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

_SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from blender_glb_helpers import export_glb, finalize_obj, make_mat

OUT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "src", "assets", "exosuit.glb")
)
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)

# Clean scene
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# Create semantic materials (colors are defaults for Kestrel White; runtime maps them to toon mats)
MAT_PRIMARY = make_mat("suit_primary", (0.92, 0.90, 0.95, 1.0), metallic=0.12, roughness=0.38)
MAT_DARK    = make_mat("suit_dark",    (0.15, 0.12, 0.22, 1.0), metallic=0.18, roughness=0.62)
MAT_ACCENT  = make_mat("suit_accent",  (0.30, 0.78, 0.73, 1.0), metallic=0.20, roughness=0.35)
MAT_VISOR   = make_mat("suit_visor",   (0.49, 0.96, 1.00, 1.0), metallic=0.05, roughness=0.12, emission=(0.49, 0.96, 1.00, 1.0), emission_strength=2.5)
MAT_METAL   = make_mat("suit_metal",   (0.55, 0.56, 0.64, 1.0), metallic=0.78, roughness=0.28)

def create_loft(name, rings, mat, cap_bottom=True, cap_top=True, subdiv=1, smooth=True):
    """
    Create an organic or contoured hard-surface lofted mesh from ring specs.
    Each ring: (z, rx, ry, y_offset, segs_override_optional)
    Uses 16 segments for clean, lightweight smooth silhouettes.
    """
    segs = 16
    bm = bmesh.new()
    loops = []
    for ring in rings:
        z, rx, ry = ring[0], ring[1], ring[2]
        yo = ring[3] if len(ring) > 3 else 0.0
        xo = ring[4] if len(ring) > 4 else 0.0
        pinch = ring[5] if len(ring) > 5 else 0.0  # front-chest / brow pinch
        verts = []
        for i in range(segs):
            a = (i / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Optional subtle angular armor faceting on front (+Y)
            ry_mod = ry * (1.0 + pinch * max(0.0, sa) ** 2)
            verts.append(bm.verts.new((xo + ca * rx, yo + sa * ry_mod, z)))
        loops.append(verts)
    for r in range(len(loops) - 1):
        a, b = loops[r], loops[r + 1]
        for i in range(segs):
            j = (i + 1) % segs
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if cap_bottom:
        bm.faces.new(list(reversed(loops[0])))
    if cap_top:
        bm.faces.new(loops[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return finalize_obj(obj, mat, subdiv=subdiv, smooth=smooth, bevel_angle_deg=32)

def create_box(name, size, loc, rot=(0, 0, 0), mat=MAT_PRIMARY, bevel=0.008, subdiv=0, taper_top=1.0, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    for v in bm.verts:
        t = taper_top if v.co.z > 0 else 1.0
        v.co.x *= sx * t
        v.co.y *= sy * t
        v.co.z *= sz
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    scene.collection.objects.link(obj)
    return finalize_obj(obj, mat, bevel=bevel, subdiv=subdiv, smooth=smooth, bevel_angle_deg=32)

def create_cyl(name, r1, r2, depth, loc, rot=(0, 0, 0), segs=16, mat=MAT_METAL, bevel=0.004, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    scene.collection.objects.link(obj)
    return finalize_obj(obj, mat, bevel=bevel, smooth=smooth, bevel_angle_deg=32)

def create_sphere(name, radius, scale, loc, rot=(0, 0, 0), mat=MAT_PRIMARY, u_segs=18, v_segs=12, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=radius)
    for v in bm.verts:
        v.co.x *= scale[0]
        v.co.y *= scale[1]
        v.co.z *= scale[2]
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    scene.collection.objects.link(obj)
    return finalize_obj(obj, mat, smooth=smooth, bevel_angle_deg=32)

def create_torus(name, major_r, minor_r, loc, rot=(0, 0, 0), major_seg=24, minor_seg=10, mat=MAT_VISOR):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r, minor_radius=minor_r,
        major_segments=major_seg, minor_segments=minor_seg,
        location=loc, rotation=rot
    )
    obj = bpy.context.active_object
    obj.name = name
    return finalize_obj(obj, mat, smooth=True, bevel_angle_deg=32)

def join_into_part(part_name, objs):
    """Join list of mesh objects into one multi-material mesh object with origin at (0,0,0)."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.active_object
    res.name = part_name
    # Apply transforms so origin is cleanly at (0, 0, 0) (joint pivot!)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # Optimize/triangulate cleanly on export; ensure normals valid
    return res

# =============================================================================
# 1. HIPS / PELVIS / UTILITY BELT  (pivot at hip center 0,0,0)
# =============================================================================
def build_hips():
    parts = []
    # Contoured undersuit pelvis loft
    parts.append(create_loft("hip_core", [
        (-0.11, 0.085, 0.075, 0.0),
        (-0.05, 0.148, 0.105, 0.005),
        ( 0.03, 0.162, 0.112, 0.005),
        ( 0.10, 0.145, 0.102, 0.0),
    ], MAT_DARK, subdiv=1))
    # Armored codpiece / front pelvic guard
    parts.append(create_box("codpiece", (0.12, 0.08, 0.14), (0, 0.088, -0.025), rot=(0.22, 0, 0), mat=MAT_PRIMARY, bevel=0.014, taper_top=1.22))
    parts.append(create_box("codpiece_back", (0.17, 0.07, 0.13), (0, -0.082, -0.01), rot=(-0.16, 0, 0), mat=MAT_PRIMARY, bevel=0.014, taper_top=1.1))
    # Sculpted iliac side hip armor plates
    for sx in (-1, 1):
        parts.append(create_box(f"hip_plate_{sx}", (0.055, 0.14, 0.12), (sx * 0.155, 0.0, 0.02), rot=(0, sx * -0.18, 0), mat=MAT_PRIMARY, bevel=0.012, taper_top=0.88))
        # Tactical utility pouches on belt
        parts.append(create_box(f"pouch_{sx}", (0.052, 0.085, 0.075), (sx * 0.172, 0.045, 0.055), rot=(0, 0, sx * -0.15), mat=MAT_DARK, bevel=0.008))
        parts.append(create_box(f"pouch_cap_{sx}", (0.056, 0.088, 0.022), (sx * 0.172, 0.045, 0.095), rot=(0, 0, sx * -0.15), mat=MAT_ACCENT, bevel=0.005))
    # Tactical waist belt + metallic buckle + subtle visor status LED
    parts.append(create_loft("belt", [
        (0.055, 0.168, 0.122, 0.004),
        (0.085, 0.172, 0.125, 0.004),
        (0.112, 0.165, 0.120, 0.004),
    ], MAT_DARK, subdiv=0))
    parts.append(create_box("buckle", (0.088, 0.036, 0.056), (0, 0.125, 0.084), mat=MAT_METAL, bevel=0.007))
    parts.append(create_box("buckle_glow", (0.042, 0.012, 0.014), (0, 0.142, 0.084), mat=MAT_VISOR, bevel=0.002))
    return join_into_part("suit_hips", parts)

# =============================================================================
# 2. TORSO / ARMORED CUIRASS / GORGET COLLAR  (pivot at waist 0,0,0 -> +0.56m up)
# =============================================================================
def build_torso():
    parts = []
    # Athletic V-taper anatomical undersuit torso
    parts.append(create_loft("torso_under", [
        (-0.02, 0.140, 0.100, 0.00),
        ( 0.09, 0.150, 0.106, 0.006),
        ( 0.22, 0.176, 0.122, 0.012),
        ( 0.36, 0.212, 0.138, 0.010),
        ( 0.48, 0.195, 0.124, 0.002),
        ( 0.54, 0.105, 0.092, -0.005),
    ], MAT_DARK, subdiv=1))

    # Sculpted Segmented Abdominal Armor Plates (3 curved rib slats)
    for idx, z in enumerate((0.10, 0.17, 0.24)):
        w = 0.165 + idx * 0.02
        parts.append(create_box(f"ab_{idx}", (w, 0.055, 0.052), (0, 0.106 + idx * 0.007, z), rot=(-0.08, 0, 0), mat=MAT_PRIMARY, bevel=0.010))

    # Heroic Split Pectoral Cuirass Plates (beveled sci-fi chest armor!)
    for sx in (-1, 1):
        parts.append(create_box(
            f"pec_{sx}", (0.165, 0.105, 0.19), (sx * 0.098, 0.104, 0.365),
            rot=(-0.18, sx * 0.16, sx * -0.22), mat=MAT_PRIMARY, bevel=0.018, taper_top=0.86
        ))
        # Accent chevron stripe across upper chest / clavicle
        parts.append(create_box(
            f"clavicle_trim_{sx}", (0.145, 0.052, 0.036), (sx * 0.108, 0.125, 0.445),
            rot=(-0.38, sx * 0.22, sx * -0.20), mat=MAT_ACCENT, bevel=0.007
        ))
        # Lateral ribcage stabilizers
        parts.append(create_box(
            f"rib_side_{sx}", (0.048, 0.15, 0.22), (sx * 0.185, 0.01, 0.31),
            rot=(0, sx * -0.14, 0), mat=MAT_PRIMARY, bevel=0.012
        ))
        # Shoulder yoke armor straps linking front chest to dorsal pack mount
        parts.append(create_box(
            f"yoke_{sx}", (0.095, 0.19, 0.052), (sx * 0.135, 0.005, 0.495),
            rot=(0.12, sx * -0.22, 0), mat=MAT_PRIMARY, bevel=0.012
        ))

    # Central Sternum Core Module & Glowing Harmonic Emblem
    parts.append(create_box("sternum_housing", (0.105, 0.068, 0.135), (0, 0.138, 0.365), rot=(-0.14, 0, 0), mat=MAT_METAL, bevel=0.012, taper_top=0.82))
    parts.append(create_torus("sternum_ring", 0.032, 0.0085, (0, 0.172, 0.372), rot=(math.pi / 2 - 0.14, 0, 0), major_seg=20, minor_seg=8, mat=MAT_VISOR))
    parts.append(create_sphere("sternum_core", 0.018, (1, 0.55, 1), (0, 0.168, 0.372), mat=MAT_VISOR, u_segs=12, v_segs=8))

    # Dorsal Spine Armor (backside silhouette when viewed in 3rd-person!)
    parts.append(create_box("back_cuirass", (0.28, 0.08, 0.32), (0, -0.102, 0.34), rot=(0.10, 0, 0), mat=MAT_PRIMARY, bevel=0.018, taper_top=1.12))
    for i in range(4):
        parts.append(create_box(f"spine_seg_{i}", (0.075, 0.042, 0.048), (0, -0.136, 0.12 + i * 0.065), mat=MAT_METAL, bevel=0.008))

    # Sculpted Armored Gorget / Neck Collar Ring
    parts.append(create_torus("neck_collar", 0.098, 0.028, (0, 0.0, 0.515), rot=(0.12, 0, 0), major_seg=22, minor_seg=10, mat=MAT_PRIMARY))
    parts.append(create_torus("neck_seal", 0.082, 0.014, (0, 0.0, 0.535), rot=(0.08, 0, 0), major_seg=20, minor_seg=8, mat=MAT_ACCENT))
    # Ribbed neck undersuit column
    parts.append(create_cyl("neck_col", 0.068, 0.062, 0.08, (0, -0.005, 0.555), segs=14, mat=MAT_DARK, bevel=0.004))

    return join_into_part("suit_torso", parts)

# =============================================================================
# 3. ICONIC NO MAN'S SKY / SCI-FI EXO-BACKPACK  (pivot at dorsal mount 0,0,0)
# =============================================================================
def build_backpack():
    parts = []
    # Main beveled hexagonal armor pack shell (extends toward -Y = behind character)
    parts.append(create_box("pack_body", (0.31, 0.145, 0.42), (0, -0.075, 0.0), mat=MAT_PRIMARY, bevel=0.022, taper_top=0.88))
    # Dark recessed inner mechanical frame
    parts.append(create_box("pack_frame", (0.25, 0.165, 0.34), (0, -0.082, -0.01), mat=MAT_DARK, bevel=0.014))
    # Upper aerodynamic spoiler cowl
    parts.append(create_box("pack_hood", (0.27, 0.15, 0.095), (0, -0.075, 0.215), rot=(-0.22, 0, 0), mat=MAT_ACCENT, bevel=0.016, taper_top=0.78))

    # Central Recessed Circular Harmonic Reactor Core (iconic NMS focal silhouette!)
    parts.append(create_cyl("reactor_bezel", 0.095, 0.088, 0.048, (0, -0.158, 0.03), rot=(math.pi / 2, 0, 0), segs=22, mat=MAT_METAL, bevel=0.006))
    parts.append(create_torus("reactor_halo", 0.068, 0.012, (0, -0.180, 0.03), rot=(math.pi / 2, 0, 0), major_seg=24, minor_seg=8, mat=MAT_VISOR))
    parts.append(create_sphere("reactor_orb", 0.038, (1, 0.45, 1), (0, -0.175, 0.03), mat=MAT_VISOR, u_segs=14, v_segs=10))
    # Protective cross-vane struts over reactor core
    for ang in (0.45, -0.45):
        parts.append(create_box(f"reactor_vane_{ang}", (0.145, 0.014, 0.014), (0, -0.186, 0.03), rot=(0, ang, 0), mat=MAT_DARK, bevel=0.002))

    # Twin Angled Side Thruster Pods & Flared Vernier Nozzles
    for sx in (-1, 1):
        parts.append(create_cyl(f"thruster_pod_{sx}", 0.052, 0.064, 0.27, (sx * 0.168, -0.092, -0.045), rot=(0.14, sx * -0.08, 0), segs=14, mat=MAT_DARK, bevel=0.006))
        parts.append(create_cyl(f"thruster_cowl_{sx}", 0.068, 0.060, 0.11, (sx * 0.168, -0.096, 0.025), rot=(0.14, sx * -0.08, 0), segs=14, mat=MAT_ACCENT, bevel=0.006))
        # Flared metallic exhaust nozzle bell
        parts.append(create_cyl(f"nozzle_{sx}", 0.054, 0.038, 0.085, (sx * 0.174, -0.112, -0.205), rot=(0.18, sx * -0.10, 0), segs=14, mat=MAT_METAL, bevel=0.004))
        parts.append(create_torus(f"nozzle_glow_{sx}", 0.040, 0.007, (sx * 0.178, -0.120, -0.244), rot=(0.18, sx * -0.10, 0), major_seg=18, minor_seg=6, mat=MAT_VISOR))

    # Comms Aerial Mast (left dorsal) + Scanner Mount Collar (right dorsal)
    parts.append(create_cyl("aerial_base", 0.022, 0.018, 0.06, (-0.125, -0.072, 0.25), segs=10, mat=MAT_METAL, bevel=0.003))
    parts.append(create_cyl("aerial_rod", 0.006, 0.003, 0.22, (-0.128, -0.078, 0.37), rot=(-0.10, 0.06, 0), segs=8, mat=MAT_METAL, bevel=0.0))
    parts.append(create_sphere("aerial_tip", 0.012, (1, 1, 1), (-0.135, -0.089, 0.48), mat=MAT_VISOR, u_segs=10, v_segs=8))
    parts.append(create_box("scanner_mount", (0.055, 0.055, 0.065), (0.135, -0.065, 0.24), mat=MAT_METAL, bevel=0.008))

    return join_into_part("suit_backpack", parts)

# =============================================================================
# 4. SHOWSTOPPER SCI-FI EXPLORER HELMET  (pivot at head base 0,0,0)
# =============================================================================
def build_head():
    parts = []
    # Smooth sculpted aerodynamic helmet cranium shell
    parts.append(create_loft("helmet_shell", [
        (0.00, 0.085, 0.095,  0.005, 0.0, 0.10),
        (0.05, 0.118, 0.136,  0.008, 0.0, 0.14),
        (0.11, 0.130, 0.150,  0.002, 0.0, 0.10),
        (0.18, 0.126, 0.145, -0.005, 0.0, 0.05),
        (0.24, 0.102, 0.120, -0.008, 0.0, 0.00),
        (0.28, 0.052, 0.064, -0.006, 0.0, 0.00),
    ], MAT_PRIMARY, subdiv=1))

    # Sweeping Recessed Panoramic Visor Shield (curved wraparound sci-fi glass!)
    parts.append(create_sphere("visor_glass", 0.124, (0.98, 0.88, 0.62), (0, 0.058, 0.142), rot=(-0.08, 0, 0), mat=MAT_VISOR, u_segs=22, v_segs=14))
    # Dark inner visor frame gasket
    parts.append(create_sphere("visor_bezel", 0.127, (1.01, 0.84, 0.68), (0, 0.048, 0.142), rot=(-0.08, 0, 0), mat=MAT_DARK, u_segs=20, v_segs=12))

    # Sculpted Brow Visor Hood / Sunshield Overhang
    parts.append(create_box("brow_hood", (0.195, 0.11, 0.042), (0, 0.092, 0.214), rot=(0.24, 0, 0), mat=MAT_PRIMARY, bevel=0.012, taper_top=0.78))
    parts.append(create_box("brow_accent", (0.155, 0.042, 0.018), (0, 0.136, 0.205), rot=(0.24, 0, 0), mat=MAT_ACCENT, bevel=0.004))

    # Faceted Jawline Respirator Chin-Guard & Intake Vents
    parts.append(create_box("chin_guard", (0.135, 0.095, 0.072), (0, 0.102, 0.062), rot=(-0.28, 0, 0), mat=MAT_PRIMARY, bevel=0.014, taper_top=1.18))
    parts.append(create_box("respirator", (0.072, 0.048, 0.045), (0, 0.142, 0.058), rot=(-0.22, 0, 0), mat=MAT_DARK, bevel=0.006))
    for sx in (-1, 1):
        parts.append(create_cyl(f"cheek_filter_{sx}", 0.022, 0.020, 0.032, (sx * 0.078, 0.112, 0.068), rot=(math.pi / 2, 0, sx * -0.55), segs=12, mat=MAT_METAL, bevel=0.003))
        # Sculpted Temple / Ear Comms Pods & Fin Blades
        parts.append(create_cyl(f"ear_pod_{sx}", 0.044, 0.036, 0.038, (sx * 0.132, -0.005, 0.138), rot=(0, math.pi / 2, 0), segs=14, mat=MAT_DARK, bevel=0.005))
        parts.append(create_torus(f"ear_ring_{sx}", 0.026, 0.005, (sx * 0.150, -0.005, 0.138), rot=(0, math.pi / 2, 0), major_seg=16, minor_seg=6, mat=MAT_ACCENT))
        parts.append(create_box(f"ear_fin_{sx}", (0.014, 0.088, 0.036), (sx * 0.142, -0.042, 0.185), rot=(-0.35, 0, sx * 0.1), mat=MAT_ACCENT, bevel=0.003))

    # Beveled Dorsal Crest & Occipital Spine Heatsink (makes 3rd-person back of head look iconic!)
    parts.append(create_box("crown_crest", (0.048, 0.21, 0.038), (0, -0.015, 0.268), rot=(-0.12, 0, 0), mat=MAT_ACCENT, bevel=0.009, taper_top=0.68))
    parts.append(create_box("occipital_plate", (0.145, 0.075, 0.125), (0, -0.112, 0.115), rot=(0.24, 0, 0), mat=MAT_DARK, bevel=0.012, taper_top=0.82))
    parts.append(create_box("nape_glow", (0.078, 0.018, 0.016), (0, -0.146, 0.078), rot=(0.20, 0, 0), mat=MAT_VISOR, bevel=0.003))
    parts.append(create_box("occipital_vent", (0.062, 0.024, 0.068), (0, -0.145, 0.142), rot=(0.22, 0, 0), mat=MAT_METAL, bevel=0.005))

    return join_into_part("suit_head", parts)

# =============================================================================
# 5. ARTICULATED ARMS (SHOULDER PAULDRON -> BICEP -> ELBOW -> BRACER -> GLOVE)
#    Origin at shoulder pivot (0,0,0), extends downward along -Z in Blender (-Y in glTF)
# =============================================================================
def build_arm(side):
    """side = -1 for Left, +1 for Right."""
    tag = "R" if side > 0 else "L"
    parts = []
    # Sleek Contoured Swept Shoulder Pauldron (tucked cleanly into torso silhouette, never bulbous!)
    parts.append(create_sphere(f"pauldron_main_{tag}", 0.072, (0.84, 1.02, 0.76), (side * 0.006, 0.0, 0.012), rot=(0, side * -0.22, 0), mat=MAT_PRIMARY, u_segs=16, v_segs=10))
    parts.append(create_box(f"pauldron_plate_{tag}", (0.078, 0.122, 0.068), (side * 0.032, 0.0, 0.006), rot=(0, side * -0.42, 0), mat=MAT_ACCENT, bevel=0.014, taper_top=0.72))
    parts.append(create_box(f"pauldron_trim_{tag}", (0.024, 0.112, 0.018), (side * 0.062, 0.0, -0.024), rot=(0, side * -0.32, 0), mat=MAT_METAL, bevel=0.004))

    # Contoured Bicep + Elbow + Forearm Undersuit Loft (0 -> -0.58m)
    parts.append(create_loft(f"arm_under_{tag}", [
        (-0.56, 0.038, 0.034, 0.018, side * 0.01),
        (-0.44, 0.046, 0.044, 0.014, side * 0.012),
        (-0.30, 0.050, 0.048, 0.004, side * 0.014),
        (-0.18, 0.058, 0.056, 0.000, side * 0.014),
        (-0.04, 0.062, 0.060, 0.000, side * 0.010),
    ], MAT_DARK, subdiv=1))

    # Outer Bicep Armor Cuff
    parts.append(create_cyl(f"bicep_armor_{tag}", 0.062, 0.066, 0.14, (side * 0.016, 0.0, -0.155), segs=14, mat=MAT_PRIMARY, bevel=0.008))
    # Articulated Elbow Guard Cup
    parts.append(create_box(f"elbow_guard_{tag}", (0.078, 0.072, 0.078), (side * 0.018, -0.024, -0.295), rot=(0.18, 0, 0), mat=MAT_METAL, bevel=0.012))
    # Contoured Armored Forearm Bracer & Wrist Gauntlet
    parts.append(create_loft(f"forearm_armor_{tag}", [
        (-0.535, 0.046, 0.042, 0.016, side * 0.010),
        (-0.460, 0.056, 0.052, 0.014, side * 0.012),
        (-0.340, 0.062, 0.058, 0.008, side * 0.014),
    ], MAT_PRIMARY, subdiv=0))
    parts.append(create_cyl(f"wrist_cuff_{tag}", 0.048, 0.052, 0.042, (side * 0.010, 0.018, -0.525), segs=14, mat=MAT_ACCENT, bevel=0.005))
    # Left forearm holographic wrist emitter strip
    if side < 0:
        parts.append(create_box("wrist_holo_3p", (0.028, 0.042, 0.068), (-0.052, 0.025, -0.455), rot=(0, 0.18, 0), mat=MAT_VISOR, bevel=0.004))

    # Sculpted Tactical EVA Glove & Curled Fingers
    parts.append(create_box(f"glove_palm_{tag}", (0.048, 0.074, 0.078), (side * 0.010, 0.025, -0.585), rot=(-0.12, 0, 0), mat=MAT_DARK, bevel=0.012))
    parts.append(create_box(f"glove_knuckle_{tag}", (0.054, 0.036, 0.036), (side * 0.016, 0.028, -0.618), mat=MAT_METAL, bevel=0.007))
    for f in range(4):
        fy = 0.048 - f * 0.016
        parts.append(create_cyl(f"finger_{tag}_{f}", 0.009, 0.007, 0.046, (side * 0.004, fy, -0.642), rot=(0.24, side * -0.22, 0), segs=8, mat=MAT_DARK, bevel=0.002))
    parts.append(create_cyl(f"thumb_{tag}", 0.011, 0.009, 0.044, (side * -0.018, 0.062, -0.598), rot=(0.65, side * 0.45, 0), segs=8, mat=MAT_DARK, bevel=0.002))

    return join_into_part(f"suit_arm{tag}", parts)

# =============================================================================
# 6. ARTICULATED LEGS: THIGH (hip pivot) + SHIN & EVA BOOT (knee pivot)
# =============================================================================
def build_thigh(side):
    tag = "R" if side > 0 else "L"
    parts = []
    # Anatomical sculpted thigh undersuit (0 -> -0.44m)
    parts.append(create_loft(f"thigh_under_{tag}", [
        (-0.44, 0.066, 0.066, -0.004, 0.0),
        (-0.30, 0.078, 0.082,  0.002, 0.0),
        (-0.14, 0.092, 0.096,  0.005, 0.0),
        ( 0.00, 0.088, 0.090,  0.000, 0.0),
    ], MAT_DARK, subdiv=1))
    # Beveled Front Quadriceps Armor Plate
    parts.append(create_box(f"quad_plate_{tag}", (0.118, 0.068, 0.255), (0, 0.064, -0.215), rot=(-0.05, 0, 0), mat=MAT_PRIMARY, bevel=0.016, taper_top=1.12))
    # Outer Thigh Tactical Stabilizer Fin / Accent Panel
    parts.append(create_box(f"thigh_side_{tag}", (0.046, 0.118, 0.22), (side * 0.078, 0.0, -0.20), rot=(0, side * -0.08, 0), mat=MAT_PRIMARY, bevel=0.012, taper_top=1.08))
    parts.append(create_box(f"thigh_stripe_{tag}", (0.018, 0.088, 0.145), (side * 0.098, 0.012, -0.20), mat=MAT_ACCENT, bevel=0.004))
    # Rear Hamstring Plate
    parts.append(create_box(f"ham_plate_{tag}", (0.105, 0.055, 0.21), (0, -0.064, -0.20), rot=(0.06, 0, 0), mat=MAT_DARK, bevel=0.012))
    return join_into_part(f"suit_thigh{tag}", parts)

def build_shin(side):
    """Origin at knee pivot (0,0,0); extends down to boot sole at -0.50m."""
    tag = "R" if side > 0 else "L"
    parts = []
    # Articulated Contoured Knee-Cap Armor Cup
    parts.append(create_box(f"knee_cap_{tag}", (0.096, 0.074, 0.108), (0, 0.058, 0.008), rot=(-0.10, 0, 0), mat=MAT_PRIMARY, bevel=0.016, taper_top=0.84))
    parts.append(create_box(f"knee_hinge_{tag}", (0.128, 0.048, 0.048), (0, 0.0, 0.0), mat=MAT_METAL, bevel=0.008))

    # Tapered Calf / Shin Undersuit Loft (0 -> -0.42m)
    parts.append(create_loft(f"shin_under_{tag}", [
        (-0.42, 0.050, 0.054,  0.000, 0.0),
        (-0.28, 0.058, 0.064, -0.008, 0.0),
        (-0.14, 0.072, 0.080, -0.012, 0.0),
        (-0.02, 0.068, 0.072, -0.004, 0.0),
    ], MAT_DARK, subdiv=1))

    # Sculpted Front Shin Greave & Calf Thruster Fin
    parts.append(create_box(f"greave_front_{tag}", (0.098, 0.066, 0.265), (0, 0.048, -0.205), rot=(0.06, 0, 0), mat=MAT_PRIMARY, bevel=0.014, taper_top=1.18))
    parts.append(create_box(f"greave_accent_{tag}", (0.042, 0.032, 0.18), (0, 0.074, -0.20), rot=(0.06, 0, 0), mat=MAT_ACCENT, bevel=0.006))
    parts.append(create_box(f"calf_guard_{tag}", (0.092, 0.064, 0.21), (0, -0.058, -0.175), rot=(-0.12, 0, 0), mat=MAT_PRIMARY, bevel=0.014, taper_top=1.15))
    # Ankle Hydraulic Piston Struts
    for sx in (-1, 1):
        parts.append(create_cyl(f"ankle_strut_{tag}_{sx}", 0.011, 0.011, 0.11, (sx * 0.052, -0.012, -0.37), rot=(0.14, 0, 0), segs=8, mat=MAT_METAL, bevel=0.002))

    # Rugged Magnetic EVA Boot (sole sits cleanly at z = -0.50m!)
    parts.append(create_box(f"boot_upper_{tag}", (0.114, 0.225, 0.082), (0, 0.046, -0.432), rot=(0.06, 0, 0), mat=MAT_PRIMARY, bevel=0.016, taper_top=0.84))
    parts.append(create_box(f"boot_toe_{tag}", (0.106, 0.098, 0.058), (0, 0.132, -0.452), rot=(0.18, 0, 0), mat=MAT_DARK, bevel=0.014, taper_top=0.78))
    parts.append(create_box(f"boot_heel_{tag}", (0.108, 0.078, 0.065), (0, -0.045, -0.448), mat=MAT_METAL, bevel=0.010))
    # Heavy rubberized magnetic sole plate (z = -0.482 -> bottom at -0.500!)
    parts.append(create_box(f"boot_sole_{tag}", (0.122, 0.275, 0.036), (0, 0.052, -0.482), mat=MAT_DARK, bevel=0.007))
    parts.append(create_box(f"boot_mag_glow_{tag}", (0.072, 0.018, 0.012), (0, -0.082, -0.452), mat=MAT_VISOR, bevel=0.002))

    return join_into_part(f"suit_shin{tag}", parts)

# =============================================================================
# 7. FIRST-PERSON HIGH-DETAIL SCULPTED ARMS & GLOVED HANDS
#    Mounted inside Gear.hand (glTF coords: +X right, +Y up, -Z forward!).
#    In Blender coords: +X right, +Y = -Z(glTF) forward, +Z = +Y(glTF) up.
# =============================================================================
def b_pt(gx, gy, gz):
    """Convert Three.js/glTF point (x, y, z) to Blender (x, -z, y)."""
    return Vector((gx, -gz, gy))

def create_limb_seg(name, p0, p1, r0, r1, mat, segs=14):
    v0, v1 = b_pt(*p0), b_pt(*p1)
    d = v1 - v0
    length = d.length
    mid = (v0 + v1) * 0.5
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return create_cyl(name, r0, r1, length, mid, rot=q.to_euler(), segs=segs, mat=mat, bevel=0.004)

def build_fp_arms():
    parts = []
    # --- Right Arm gripping tool handle ---
    parts.append(create_limb_seg("fp_r_forearm", (0.165, -0.275, 0.525), (0.032, -0.115, 0.165), 0.068, 0.052, MAT_PRIMARY))
    parts.append(create_limb_seg("fp_r_bracer",  (0.085, -0.175, 0.305), (0.036, -0.120, 0.175), 0.062, 0.056, MAT_METAL))
    parts.append(create_limb_seg("fp_r_cuff",    (0.032, -0.115, 0.165), (0.008, -0.088, 0.102), 0.054, 0.046, MAT_ACCENT))
    # Sculpted right glove palm + armored knuckle guard + wrapped fingers
    parts.append(create_sphere("fp_r_palm", 0.046, (0.88, 1.25, 0.92), b_pt(0.0, -0.082, 0.066), rot=(0.25, 0, 0), mat=MAT_DARK, u_segs=14, v_segs=10))
    parts.append(create_box("fp_r_knuckle", (0.066, 0.042, 0.026), b_pt(0.008, -0.054, 0.054), rot=(0.28, 0, 0), mat=MAT_METAL, bevel=0.006))
    parts.append(create_limb_seg("fp_r_thumb", (-0.022, -0.058, 0.068), (-0.042, -0.038, 0.026), 0.015, 0.012, MAT_DARK, segs=10))
    for i in range(4):
        fz = 0.048 - i * 0.014
        fy = -0.096 - i * 0.006
        parts.append(create_limb_seg(f"fp_r_f{i}", (0.026, fy + 0.015, fz), (-0.018, fy, fz - 0.008), 0.011, 0.009, MAT_DARK, segs=8))

    # --- Left Support Arm cradling underbarrel + glowing wrist holo-screen ---
    parts.append(create_limb_seg("fp_l_forearm", (-0.345, -0.315, 0.285), (-0.082, -0.102, -0.078), 0.068, 0.050, MAT_PRIMARY))
    parts.append(create_limb_seg("fp_l_bracer",  (-0.185, -0.185, 0.065), (-0.088, -0.105, -0.070), 0.060, 0.054, MAT_METAL))
    parts.append(create_limb_seg("fp_l_cuff",    (-0.082, -0.102, -0.078), (-0.035, -0.072, -0.135), 0.052, 0.044, MAT_ACCENT))
    parts.append(create_sphere("fp_l_palm", 0.042, (1.15, 0.95, 0.85), b_pt(-0.016, -0.064, -0.155), mat=MAT_DARK, u_segs=14, v_segs=10))
    parts.append(create_box("fp_l_knuckle", (0.034, 0.056, 0.026), b_pt(-0.044, -0.048, -0.152), rot=(0, 0.3, 0.2), mat=MAT_METAL, bevel=0.005))
    for i in range(4):
        fz = -0.132 - i * 0.015
        parts.append(create_limb_seg(f"fp_l_f{i}", (-0.038, -0.062, fz), (0.016, -0.058, fz), 0.011, 0.009, MAT_DARK, segs=8))
    # Armored Wrist Holo-Emitter Housing + Glowing Telemetry Screen
    parts.append(create_box("fp_holo_frame", (0.052, 0.074, 0.018), b_pt(-0.066, -0.048, -0.098), rot=(0.35, -0.42, 0.42), mat=MAT_METAL, bevel=0.004))
    parts.append(create_box("fp_holo_screen", (0.040, 0.060, 0.008), b_pt(-0.063, -0.041, -0.098), rot=(0.35, -0.42, 0.42), mat=MAT_VISOR, bevel=0.002))

    return join_into_part("suit_fp_arms", parts)

# Build every articulated part
build_hips()
build_torso()
build_backpack()
build_head()
build_arm(-1)
build_arm(+1)
build_thigh(-1)
build_thigh(+1)
build_shin(-1)
build_shin(+1)
build_fp_arms()

# Export clean binary GLB (Y-up standard glTF 2.0, normals + materials preserved, no Draco needed)
stats = export_glb(OUT_PATH)
print(f"Exported {OUT_PATH} ({stats['size_kb']:.1f} KB), {stats['object_count']} articulated parts")
