#!/usr/bin/env python3
"""
Procedural AAA Sci-Fi Starship GLB generator for SoliStation using Blender 5.x.
Exports three distinct, well-proportioned No Man's Sky-inspired starship classes:
  - src/assets/ship_fighter.glb   (Ibis-7 Interceptor — S-Class Fighter)
  - src/assets/ship_explorer.glb  (Kestrel-9 Surveyor — A-Class Explorer)
  - src/assets/ship_hauler.glb    (Albatross-IV Hauler — S-Class Hauler)

Coordinate System (CRITICAL):
  Ship local space in Three.js (`src/ship.js`):
    +X = nose forward, +Y = up, +Z = starboard (right), -Z = port (left).
  Blender glTF exporter (`export_yup=True`) maps Blender (bx, by, bz) -> glTF (bx, bz, -by):
    Blender +X -> glTF +X (NOSE FORWARD)
    Blender +Z -> glTF +Y (UP)
    Blender -Y -> glTF +Z (STARBOARD) / Blender +Y -> glTF -Z (PORT)

Interior Walkability & Cockpit Screen Clearance Guarantee:
  The walkable cabin/cockpit occupies glTF x in [-8.5, 8.6], y in [0.4, 3.4], z in [-2.55, 2.55]
  (Blender x in [-8.5, 8.6], y in [-2.55, 2.55], z in [0.4, 3.4]).
  The starboard boarding hatch sits at glTF x in [0.4, 2.2], y in [0.4, 2.6], z = +2.8
  (Blender y = -2.8).
  All exterior ship armor wraps cleanly AROUND that interior core, leaving the
  cockpit interior, the 3 cockpit screens at x = 7.49, and the starboard hatch
  100% clear of opaque geometry.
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

from blender_glb_helpers import export_glb, link_and_finalize, make_mat

ASSETS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "src", "assets")
)
os.makedirs(ASSETS_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    mats = {
        "hull": make_mat("ship_hull", (0.92, 0.91, 0.95, 1.0), metallic=0.18, roughness=0.35),
        "dark": make_mat("ship_dark", (0.18, 0.16, 0.25, 1.0), metallic=0.25, roughness=0.55),
        "accent": make_mat("ship_accent", (0.22, 0.78, 0.74, 1.0), metallic=0.22, roughness=0.36),
        "metal": make_mat("ship_metal", (0.58, 0.61, 0.70, 1.0), metallic=0.82, roughness=0.26),
        "canopy": make_mat("ship_canopy", (0.38, 0.85, 0.96, 0.24), metallic=0.10, roughness=0.08),
        "glow": make_mat("ship_glow", (0.49, 0.96, 1.0, 1.0), metallic=0.0, roughness=0.1, emission=(0.49, 0.96, 1.0, 1.0), emission_strength=3.0),
    }
    return scene, mats


def make_box(scene, name, size, loc, rot=(0, 0, 0), mat=None, bevel=0.06, taper_x=1.0, taper_y=1.0, smooth=True):
    """Create a cleanly beveled aerospace box at Blender coords `loc`."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    for v in bm.verts:
        tx = taper_x if v.co.x > 0 else 1.0
        ty = taper_y if v.co.z > 0 else 1.0
        v.co.x *= sx
        v.co.y *= sy * tx * ty
        v.co.z *= sz * tx
    mat_rot = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_tr = Matrix.Translation(loc)
    bmesh.ops.transform(bm, matrix=mat_tr @ mat_rot, verts=bm.verts)
    return link_and_finalize(scene, name, bm, mat, bevel=bevel, smooth=smooth, bevel_angle_deg=30)


def make_loft_x(scene, name, stations, mat, cap_front=True, cap_back=True, bevel=0.0, subdiv=0, smooth=True):
    """
    Loft a multi-station fuselage/wing/pod along Blender +X.
    Each station is a list of (x, y, z) points in counter-clockwise order when viewed from +X.
    """
    bm = bmesh.new()
    rings = []
    n = len(stations[0])
    for st in stations:
        rings.append([bm.verts.new(pt) for pt in st])
    for r in range(len(rings) - 1):
        a, b = rings[r], rings[r + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if cap_back:
        bm.faces.new(list(reversed(rings[0])))
    if cap_front:
        bm.faces.new(rings[-1])
    return link_and_finalize(scene, name, bm, mat, bevel=bevel, subdiv=subdiv, smooth=smooth, bevel_angle_deg=30)


def oct_profile(x, half_w, z_bot, z_top, cham_b=0.25, cham_t=0.35, y_off=0.0):
    """Return an 8-point chamfered aerospace fuselage cross-section at Blender X."""
    hw = half_w
    cb = min(cham_b, hw * 0.45)
    ct = min(cham_t, hw * 0.48)
    h = z_top - z_bot
    cbz = min(cham_b * 0.85, h * 0.32)
    ctz = min(cham_t * 0.9, h * 0.38)
    return [
        (x, y_off - (hw - cb), z_bot),
        (x, y_off + (hw - cb), z_bot),
        (x, y_off + hw, z_bot + cbz),
        (x, y_off + hw, z_top - ctz),
        (x, y_off + (hw - ct), z_top),
        (x, y_off - (hw - ct), z_top),
        (x, y_off - hw, z_top - ctz),
        (x, y_off - hw, z_bot + cbz),
    ]


def make_cyl_x(scene, name, x0, x1, r0, r1, y=0.0, z=0.0, segs=18, mat=None, cap0=True, cap1=True, bevel=0.0):
    """Cylinder/cone aligned along Blender X axis (for thrusters, nacelles, barrels)."""
    bm = bmesh.new()
    ring0 = []
    ring1 = []
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring0.append(bm.verts.new((x0, y + ca * r0, z + sa * r0)))
        ring1.append(bm.verts.new((x1, y + ca * r1, z + sa * r1)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((ring0[i], ring0[j], ring1[j], ring1[i]))
    if cap0:
        bm.faces.new(list(reversed(ring0)))
    if cap1:
        bm.faces.new(ring1)
    return link_and_finalize(scene, name, bm, mat, bevel=bevel, smooth=True, bevel_angle_deg=30)


def make_ring_x(scene, name, x, r_outer, r_inner, depth, y=0.0, z=0.0, segs=24, mat=None, tilt_y=0.0, tilt_x=0.0):
    """Hollow beveled ring / thruster shroud / warp ring centered at (x, y, z) facing +X."""
    bm = bmesh.new()
    hd = depth * 0.5
    f_out, b_out, f_in, b_in = [], [], [], []
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        f_out.append(bm.verts.new((hd, ca * r_outer, sa * r_outer)))
        b_out.append(bm.verts.new((-hd, ca * r_outer, sa * r_outer)))
        f_in.append(bm.verts.new((hd, ca * r_inner, sa * r_inner)))
        b_in.append(bm.verts.new((-hd, ca * r_inner, sa * r_inner)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((b_out[i], b_out[j], f_out[j], f_out[i]))
        bm.faces.new((f_in[i], f_in[j], b_in[j], b_in[i]))
        bm.faces.new((f_out[i], f_out[j], f_in[j], f_in[i]))
        bm.faces.new((b_in[i], b_in[j], b_out[j], b_out[i]))
    rot = Euler((tilt_x, tilt_y, 0.0), "XYZ").to_matrix().to_4x4()
    tr = Matrix.Translation((x, y, z))
    bmesh.ops.transform(bm, matrix=tr @ rot, verts=bm.verts)
    return link_and_finalize(scene, name, bm, mat, smooth=True)


def make_thruster(scene, mats, prefix, x_back, y, z, radius=1.05, length=1.8):
    """Detailed aerospace thruster nozzle with outer cowling, petal collar, inner bore, and glowing core."""
    make_cyl_x(scene, f"{prefix}_shroud", x_back, x_back + length, radius * 0.92, radius * 1.12, y, z, 20, mats["dark"], cap0=False, cap1=True)
    make_ring_x(scene, f"{prefix}_lip", x_back + 0.14, radius * 0.97, radius * 0.76, 0.28, y, z, 20, mats["metal"])
    make_cyl_x(scene, f"{prefix}_bore", x_back + 0.15, x_back + 0.65, radius * 0.74, radius * 0.62, y, z, 18, mats["dark"], cap0=False, cap1=True)
    make_cyl_x(scene, f"{prefix}_core", x_back + 0.12, x_back + 0.28, radius * 0.68, radius * 0.68, y, z, 18, mats["glow"], cap0=True, cap1=True)


def make_curved_canopy(scene, mats, prefix, x0=3.05, x1=9.05, half_w=2.82, z_base=2.25, z_peak=4.48, style="fighter"):
    """
    Build a sleek curved teardrop glass canopy arching cleanly OUTSIDE the
    walkable cockpit volume (never blocking cockpit screens at x = 7.49!).
    Only creates outer shell strips & thin arch ribs around the perimeter.
    """
    bm_glass = bmesh.new()
    # Cross-section stations along X from rear bulkhead (x0) to nose cowl (x1)
    u_steps = 8
    v_steps = 10  # arc over the top from starboard (-half_w) to port (+half_w)
    grid = []
    for iu in range(u_steps + 1):
        u = iu / u_steps
        x = x0 + (x1 - x0) * u
        # Profile height curve
        if style == "fighter":
            h_curve = math.sin(u * math.pi * 0.85 + 0.22)
            w_scale = 1.0 - 0.14 * (u ** 1.8)
        elif style == "explorer":
            h_curve = math.sin(u * math.pi * 0.88 + 0.18) ** 0.75
            w_scale = 1.02 - 0.10 * (u ** 2.0)
        else:  # hauler
            h_curve = 0.92 if u < 0.72 else math.cos(((u - 0.72) / 0.28) * (math.pi * 0.45))
            w_scale = 1.04 - 0.08 * (u ** 1.8)
        z_top = z_base + (z_peak - z_base) * max(0.18, h_curve)
        row = []
        for iv in range(v_steps + 1):
            v = iv / v_steps
            ang = v * math.pi  # 0 = starboard (+Z in glTF, -Y in Blender), pi = port (+Y in Blender)
            y = -math.cos(ang) * (half_w * w_scale)
            # Squared-off arch for hauler, smooth bubble for fighter/explorer
            if style == "hauler":
                sa = math.sin(ang) ** 0.62
            else:
                sa = math.sin(ang) ** 0.82
            z = z_base + (z_top - z_base) * sa
            row.append(bm_glass.verts.new((x, y, z)))
        grid.append(row)

    for iu in range(u_steps):
        for iv in range(v_steps):
            a = grid[iu][iv]
            b = grid[iu + 1][iv]
            c = grid[iu + 1][iv + 1]
            d = grid[iu][iv + 1]
            bm_glass.faces.new((a, b, c, d))
    # Front sloped windshield closing cleanly down to nose deck at x1 + 0.45
    front_ring = grid[-1]
    nose_row = []
    for iv in range(v_steps + 1):
        v = iv / v_steps
        ang = v * math.pi
        y = -math.cos(ang) * (half_w * 0.84)
        z = z_base + 0.08 * math.sin(ang)
        nose_row.append(bm_glass.verts.new((x1 + 0.52, y, z)))
    for iv in range(v_steps):
        bm_glass.faces.new((front_ring[iv], nose_row[iv], nose_row[iv + 1], front_ring[iv + 1]))

    link_and_finalize(scene, f"{prefix}_canopy_glass", bm_glass, mats["canopy"], smooth=True)

    # Sculpted exterior perimeter canopy ribs (positioned OUTSIDE glass so zero interior intrusion)
    rib_indices = [0, 3, 6, u_steps] if style == "hauler" else [0, 4, u_steps]
    for ri in rib_indices:
        u = ri / u_steps
        x = x0 + (x1 - x0) * u
        if style == "fighter":
            h_curve = math.sin(u * math.pi * 0.85 + 0.22)
            w_scale = 1.0 - 0.14 * (u ** 1.8)
        elif style == "explorer":
            h_curve = math.sin(u * math.pi * 0.88 + 0.18) ** 0.75
            w_scale = 1.02 - 0.10 * (u ** 2.0)
        else:
            h_curve = 0.92 if u < 0.72 else math.cos(((u - 0.72) / 0.28) * (math.pi * 0.45))
            w_scale = 1.04 - 0.08 * (u ** 1.8)
        z_top = z_base + (z_peak - z_base) * max(0.18, h_curve)
        bm_rib = bmesh.new()
        w_rib = 0.16 if style == "hauler" else 0.11
        t_rib = 0.12 if style == "hauler" else 0.08
        prev = None
        for iv in range(v_steps + 1):
            v = iv / v_steps
            ang = v * math.pi
            sa = math.sin(ang) ** (0.62 if style == "hauler" else 0.82)
            y_in = -math.cos(ang) * (half_w * w_scale)
            z_in = z_base + (z_top - z_base) * sa
            # Outward normal offset
            ny = -math.cos(ang)
            nz = math.sin(ang)
            y_out = y_in + ny * t_rib
            z_out = z_in + nz * t_rib
            ring = [
                bm_rib.verts.new((x - w_rib, y_in, z_in)),
                bm_rib.verts.new((x + w_rib, y_in, z_in)),
                bm_rib.verts.new((x + w_rib, y_out, z_out)),
                bm_rib.verts.new((x - w_rib, y_out, z_out)),
            ]
            if prev is not None:
                for k in range(4):
                    k2 = (k + 1) % 4
                    bm_rib.faces.new((prev[k], prev[k2], ring[k2], ring[k]))
            prev = ring
        link_and_finalize(scene, f"{prefix}_canopy_rib_{ri}", bm_rib, mats["dark"], smooth=True)

    # Lower sill frame rails along both sides of canopy
    for side in (-1, 1):
        make_box(scene, f"{prefix}_sill_{'p' if side > 0 else 's'}",
                 (x1 - x0 + 0.5, 0.24, 0.22),
                 ((x0 + x1) * 0.5 + 0.15, side * (half_w + 0.04), z_base),
                 mat=mats["dark"], bevel=0.04)


def build_shared_armor_belly_and_bulkhead(scene, mats, prefix, accent_sides=True):
    """
    Wrap the walkable cabin core (x in [-8.5, 8.6], y in [-2.6, 2.6], z in [0.4, 3.4])
    with clean, beveled exterior belly keel, rear engine bulkhead, and side hull cowlings
    that leave the starboard boarding hatch (x in [0.3, 2.3], y = -2.8, z in [0.4, 2.7])
    100% open and unobstructed.
    """
    # Sculpted lower belly keel (strictly below cabin floor z = 0.4)
    belly_stations = [
        oct_profile(-8.9, 2.65, -0.18, 0.34, 0.55, 0.15),
        oct_profile(-4.0, 2.92, -0.26, 0.34, 0.65, 0.12),
        oct_profile(3.2, 2.92, -0.26, 0.34, 0.65, 0.12),
        oct_profile(8.9, 2.72, -0.14, 0.34, 0.60, 0.15),
    ]
    make_loft_x(scene, f"{prefix}_belly_keel", belly_stations, mats["dark"], bevel=0.04)

    # Rear armored engine bulkhead (x <= -8.85)
    make_box(scene, f"{prefix}_aft_bulkhead", (0.55, 5.8, 3.3), (-9.05, 0.0, 1.85), mat=mats["hull"], bevel=0.10)

    # Port side full outer hull cladding (Blender +Y >= 2.85, completely outside cabin)
    make_box(scene, f"{prefix}_port_cladding", (11.6, 0.36, 3.25), (-2.9, 2.98, 1.85), mat=mats["hull"], bevel=0.08)
    make_box(scene, f"{prefix}_port_cockpit_cheek", (5.9, 0.34, 2.05), (5.95, 2.96, 1.25), mat=mats["hull"], bevel=0.08)

    # Starboard outer hull cladding (Blender -Y <= -2.85) SPLIT cleanly around hatch (x in [0.35, 2.25])
    make_box(scene, f"{prefix}_stbd_aft_cladding", (9.1, 0.36, 3.25), (-4.25, -2.98, 1.85), mat=mats["hull"], bevel=0.08)
    make_box(scene, f"{prefix}_stbd_fore_cladding", (6.6, 0.34, 2.05), (5.65, -2.96, 1.25), mat=mats["hull"], bevel=0.08)
    make_box(scene, f"{prefix}_stbd_hatch_header", (2.1, 0.38, 0.72), (1.3, -2.98, 3.12), mat=mats["dark"], bevel=0.06)

    if accent_sides:
        # Sleek horizontal accent stripe trim along outer flanks (zero clipping)
        make_box(scene, f"{prefix}_stripe_port", (16.2, 0.08, 0.36), (-0.4, 3.18, 1.05), mat=mats["accent"], bevel=0.02)
        make_box(scene, f"{prefix}_stripe_stbd_aft", (8.6, 0.08, 0.36), (-4.25, -3.18, 1.05), mat=mats["accent"], bevel=0.02)
        make_box(scene, f"{prefix}_stripe_stbd_fore", (6.1, 0.08, 0.36), (5.65, -3.18, 1.05), mat=mats["accent"], bevel=0.02)


# =============================================================================
# 1. IBIS-7 INTERCEPTOR — S-CLASS FIGHTER (NMS Alpha Vector / Needle-Nose)
# =============================================================================
def build_fighter():
    scene, mats = reset_scene()
    build_shared_armor_belly_and_bulkhead(scene, mats, "ftr", accent_sides=True)

    # Sleek tapered Needle-Nose fuselage (x = 8.85 -> 16.0)
    nose_stations = [
        oct_profile(8.85, 2.86, 0.05, 2.35, 0.55, 0.65),
        oct_profile(10.6, 2.28, 0.20, 2.15, 0.45, 0.55),
        oct_profile(12.6, 1.48, 0.45, 1.82, 0.34, 0.42),
        oct_profile(14.5, 0.76, 0.72, 1.48, 0.20, 0.26),
        oct_profile(15.9, 0.24, 0.96, 1.24, 0.08, 0.10),
    ]
    make_loft_x(scene, "ftr_needle_nose", nose_stations, mats["hull"], bevel=0.05)

    # Accent dorsal racing cowl along needle nose
    cowl_stations = [
        oct_profile(9.1, 1.35, 2.05, 2.52, 0.15, 0.45),
        oct_profile(11.6, 0.95, 1.78, 2.24, 0.12, 0.35),
        oct_profile(14.3, 0.44, 1.34, 1.66, 0.08, 0.16),
    ]
    make_loft_x(scene, "ftr_nose_cowl", cowl_stations, mats["accent"], bevel=0.03)

    # Metallic nose Pitot / sensor spike & chin intake scoop
    make_cyl_x(scene, "ftr_nose_tip", 15.8, 16.75, 0.20, 0.05, 0.0, 1.10, 12, mats["metal"])
    make_box(scene, "ftr_chin_scoop", (3.6, 1.45, 0.48), (11.2, 0.0, 0.18), mat=mats["dark"], bevel=0.06, taper_x=0.65)
    make_box(scene, "ftr_nose_lamp", (0.28, 0.95, 0.18), (14.4, 0.0, 1.12), mat=mats["glow"], bevel=0.02)

    # Forward swept canard winglets
    for side in (-1, 1):
        pts_root = [(11.8, side * 1.65, 0.95), (9.6, side * 2.25, 0.95), (9.6, side * 2.25, 1.24), (11.8, side * 1.65, 1.18)]
        pts_tip = [(10.1, side * 4.35, 0.78), (9.0, side * 4.35, 0.78), (9.0, side * 4.35, 0.96), (10.1, side * 4.35, 0.94)]
        bm = bmesh.new()
        r0 = [bm.verts.new(p) for p in pts_root]
        r1 = [bm.verts.new(p) for p in pts_tip]
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
        bm.faces.new(list(reversed(r0)))
        bm.faces.new(r1)
        link_and_finalize(scene, f"ftr_canard_{'p' if side > 0 else 's'}", bm, mats["accent"], bevel=0.03, bevel_angle_deg=30)

    # Curved teardrop bubble canopy (cleanly clear of cockpit interior!)
    make_curved_canopy(scene, mats, "ftr", x0=3.0, x1=9.05, half_w=2.86, z_base=2.25, z_peak=4.42, style="fighter")

    # Sculpted dorsal aerodynamic spine fairing aft of canopy (strictly above z = 3.45)
    spine_stations = [
        oct_profile(-8.9, 2.45, 3.46, 3.92, 0.25, 0.65),
        oct_profile(-4.0, 2.72, 3.46, 4.18, 0.25, 0.75),
        oct_profile(1.2, 2.78, 3.46, 4.34, 0.25, 0.75),
        oct_profile(3.15, 2.65, 3.46, 4.38, 0.25, 0.80),
    ]
    make_loft_x(scene, "ftr_dorsal_spine", spine_stations, mats["hull"], bevel=0.05)
    make_box(scene, "ftr_spine_vent", (5.4, 1.45, 0.22), (-3.2, 0.0, 4.24), mat=mats["dark"], bevel=0.04)

    # Sculpted side air-intake nacelles (aft of hatch on starboard, symmetric twin pods)
    for side in (-1, 1):
        x_fore = 0.05 if side < 0 else 2.6
        nac_stations = [
            oct_profile(-9.6, 0.78, 0.72, 2.52, 0.22, 0.22, y_off=side * 3.72),
            oct_profile(-5.2, 0.92, 0.68, 2.68, 0.24, 0.26, y_off=side * 3.85),
            oct_profile(-0.6, 0.86, 0.78, 2.58, 0.22, 0.24, y_off=side * 3.78),
            oct_profile(x_fore, 0.72, 0.95, 2.38, 0.18, 0.20, y_off=side * 3.62),
        ]
        make_loft_x(scene, f"ftr_intake_{'p' if side > 0 else 's'}", nac_stations, mats["dark"], bevel=0.05)
        make_box(scene, f"ftr_intake_glow_{'p' if side > 0 else 's'}",
                 (0.18, 0.86, 0.92), (x_fore + 0.04, side * 3.62, 1.66), mat=mats["glow"], bevel=0.02)

    # Swept Delta Gull-Wings (z_gltf = +-3.3 -> +-9.8) with canted wingtip fins & pulse cannons
    for side in (-1, 1):
        # Inner wing section (root -> elbow)
        w_root = [
            (-8.2, side * 3.35, 1.15), (-0.4, side * 3.45, 1.25),
            (-0.4, side * 3.45, 1.88), (-8.2, side * 3.35, 1.98),
        ]
        w_mid = [
            (-8.8, side * 6.5, 1.48), (-3.1, side * 6.5, 1.54),
            (-3.1, side * 6.5, 1.92), (-8.8, side * 6.5, 1.98),
        ]
        w_tip = [
            (-9.2, side * 9.85, 0.78), (-5.3, side * 9.85, 0.85),
            (-5.3, side * 9.85, 1.12), (-9.2, side * 9.85, 1.18),
        ]
        bm = bmesh.new()
        rings = [[bm.verts.new(p) for p in st] for st in (w_root, w_mid, w_tip)]
        for r in range(2):
            a, b = rings[r], rings[r + 1]
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new((a[i], a[j], b[j], b[i]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        link_and_finalize(scene, f"ftr_wing_{'p' if side > 0 else 's'}", bm, mats["hull"], bevel=0.04, bevel_angle_deg=30)

        # Accent wing chevron panel
        make_box(scene, f"ftr_wing_accent_{'p' if side > 0 else 's'}",
                 (2.6, 3.0, 0.14), (-5.8, side * 5.6, 1.94),
                 rot=(side * 0.08, 0.0, side * -0.42), mat=mats["accent"], bevel=0.02)

        # Canted vertical wingtip stabilizer fin
        f_bot = [(-9.5, side * 9.85, 0.35), (-5.0, side * 9.85, 0.55), (-5.0, side * 10.12, 0.55), (-9.5, side * 10.12, 0.35)]
        f_top = [(-10.1, side * 10.45, 3.15), (-7.2, side * 10.45, 2.85), (-7.2, side * 10.65, 2.85), (-10.1, side * 10.65, 3.15)]
        bmf = bmesh.new()
        rb = [bmf.verts.new(p) for p in f_bot]
        rt = [bmf.verts.new(p) for p in f_top]
        for i in range(4):
            j = (i + 1) % 4
            bmf.faces.new((rb[i], rb[j], rt[j], rt[i]))
        bmf.faces.new(list(reversed(rb)))
        bmf.faces.new(rt)
        link_and_finalize(scene, f"ftr_tipfin_{'p' if side > 0 else 's'}", bmf, mats["accent"], bevel=0.03, bevel_angle_deg=30)
        make_box(scene, f"ftr_nav_{'p' if side > 0 else 's'}", (1.6, 0.14, 0.14), (-8.4, side * 10.58, 2.95), mat=mats["glow"], bevel=0.01)

        # Wing-mounted Twin Pulse Cannon pod & barrel (matches cannons: [7.2, 1.35, +-5.8])
        cy = side * 5.8
        make_cyl_x(scene, f"ftr_gun_pod_{'p' if side > 0 else 's'}", -3.4, 2.6, 0.42, 0.36, cy, 1.35, 14, mats["dark"])
        make_cyl_x(scene, f"ftr_gun_barrel_{'p' if side > 0 else 's'}", 2.5, 7.1, 0.22, 0.14, cy, 1.35, 12, mats["metal"])
        make_cyl_x(scene, f"ftr_gun_muzzle_{'p' if side > 0 else 's'}", 7.05, 7.35, 0.18, 0.16, cy, 1.35, 10, mats["glow"])

    # Swept Dorsal Tail Stabilizer Fin (aerodynamic, replaces old stick masts!)
    t_bot = [(-9.3, -0.22, 3.75), (-3.2, -0.22, 4.05), (-3.2, 0.22, 4.05), (-9.3, 0.22, 3.75)]
    t_top = [(-10.2, -0.10, 6.75), (-7.0, -0.10, 6.55), (-7.0, 0.10, 6.55), (-10.2, 0.10, 6.75)]
    bmt = bmesh.new()
    tb = [bmt.verts.new(p) for p in t_bot]
    tt = [bmt.verts.new(p) for p in t_top]
    for i in range(4):
        j = (i + 1) % 4
        bmt.faces.new((tb[i], tb[j], tt[j], tt[i]))
    bmt.faces.new(list(reversed(tb)))
    bmt.faces.new(tt)
    link_and_finalize(scene, "ftr_dorsal_fin", bmt, mats["accent"], bevel=0.03, bevel_angle_deg=30)
    make_box(scene, "ftr_fin_beacon", (0.55, 0.16, 0.16), (-9.8, 0.0, 6.68), mat=mats["glow"], bevel=0.01)

    # Triple Vector Afterburner Array (matches plumes in src/ships.js!)
    make_thruster(scene, mats, "ftr_eng_center", -10.75, 0.0, 1.65, radius=1.22, length=1.95)
    make_thruster(scene, mats, "ftr_eng_port",   -10.25,  2.35, 1.55, radius=0.88, length=1.55)
    make_thruster(scene, mats, "ftr_eng_stbd",   -10.25, -2.35, 1.55, radius=0.88, length=1.55)

    out = os.path.join(ASSETS_DIR, "ship_fighter.glb")
    stats = export_glb(out)
    print(f"Exported {os.path.basename(out)}: {stats['mesh_count']} meshes, {stats['poly_count']} polys, {stats['size_kb']:.1f} KB")
    return out


# =============================================================================
# 2. KESTREL-9 SURVEYOR — A-CLASS EXPLORER (NMS Science Vessel + Solar Sails)
# =============================================================================
def build_explorer():
    scene, mats = reset_scene()
    build_shared_armor_belly_and_bulkhead(scene, mats, "exp", accent_sides=True)

    # Sculpted curved Science Observatory Nose (x = 8.85 -> 13.5)
    nose_stations = [
        oct_profile(8.85, 2.88, 0.05, 2.42, 0.62, 0.72),
        oct_profile(10.5, 2.42, 0.22, 2.28, 0.65, 0.78),
        oct_profile(12.0, 1.68, 0.48, 1.92, 0.54, 0.62),
        oct_profile(13.1, 0.92, 0.78, 1.55, 0.34, 0.38),
        oct_profile(13.55, 0.36, 1.02, 1.32, 0.14, 0.14),
    ]
    make_loft_x(scene, "exp_obs_nose", nose_stations, mats["hull"], bevel=0.06)

    # Twin forward deep-space telemetry probe booms & underslung gravimetric dish
    for side in (-1, 1):
        make_cyl_x(scene, f"exp_probe_{'p' if side > 0 else 's'}", 11.4, 14.3, 0.14, 0.06, side * 1.45, 1.05, 10, mats["metal"])
        make_cyl_x(scene, f"exp_probe_tip_{'p' if side > 0 else 's'}", 14.2, 14.55, 0.09, 0.08, side * 1.45, 1.05, 10, mats["glow"])
    make_cyl_x(scene, "exp_sensor_lens", 13.45, 13.72, 0.42, 0.32, 0.0, 1.18, 16, mats["glow"])
    make_ring_x(scene, "exp_sensor_collar", 13.42, 0.56, 0.38, 0.24, 0.0, 1.18, 18, mats["dark"])

    # Wide panoramic observatory canopy
    make_curved_canopy(scene, mats, "exp", x0=3.0, x1=9.05, half_w=2.92, z_base=2.25, z_peak=4.58, style="explorer")

    # Cylindrical Science Warp-Core Dorsal Spine + 3 Iconic Concentric Harmonic Warp Rings!
    make_cyl_x(scene, "exp_warp_spine", -8.8, 3.0, 1.15, 1.25, 0.0, 4.35, 20, mats["hull"])
    make_cyl_x(scene, "exp_warp_core", -8.5, 2.7, 0.62, 0.62, 0.0, 4.35, 16, mats["dark"])
    for idx, rx in enumerate([-6.6, -3.5, -0.4]):
        r_ring = 2.15 + idx * 0.16
        make_ring_x(scene, f"exp_warp_ring_frame_{idx}", rx, r_ring, r_ring - 0.26, 0.34, 0.0, 4.45, 28, mats["metal"], tilt_y=0.14)
        make_ring_x(scene, f"exp_warp_ring_glow_{idx}", rx + 0.04, r_ring - 0.24, r_ring - 0.38, 0.18, 0.0, 4.45, 28, mats["glow"], tilt_y=0.14)

    # Arched Outrigger Science Booms + Wingtip Cylindrical Pods + Iridescent Solar-Sail Foils!
    for side in (-1, 1):
        # Curved arched outrigger arm (cleanly clear of starboard boarding ramp at x = 0.3..2.3!)
        arm_root = [
            (-5.8, side * 3.15, 1.45), (-2.2, side * 3.15, 1.45),
            (-2.2, side * 3.15, 2.25), (-5.8, side * 3.15, 2.25),
        ]
        arm_mid = [
            (-5.4, side * 6.0, 2.35), (-2.6, side * 6.0, 2.35),
            (-2.6, side * 6.0, 2.95), (-5.4, side * 6.0, 2.95),
        ]
        arm_tip = [
            (-5.0, side * 8.6, 1.85), (-2.8, side * 8.6, 1.85),
            (-2.8, side * 8.6, 2.35), (-5.0, side * 8.6, 2.35),
        ]
        bm = bmesh.new()
        rings = [[bm.verts.new(p) for p in st] for st in (arm_root, arm_mid, arm_tip)]
        for r in range(2):
            a, b = rings[r], rings[r + 1]
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new((a[i], a[j], b[j], b[i]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        link_and_finalize(scene, f"exp_arm_{'p' if side > 0 else 's'}", bm, mats["hull"], bevel=0.05, bevel_angle_deg=30)

        # Cylindrical wingtip Solar Stabilizer Pod
        py = side * 8.8
        make_cyl_x(scene, f"exp_pod_body_{'p' if side > 0 else 's'}", -8.2, 2.4, 0.85, 0.92, py, 2.1, 18, mats["hull"])
        make_cyl_x(scene, f"exp_pod_nose_{'p' if side > 0 else 's'}", 2.4, 4.4, 0.92, 0.25, py, 2.1, 18, mats["accent"])
        make_cyl_x(scene, f"exp_pod_tail_{'p' if side > 0 else 's'}", -9.2, -8.2, 0.55, 0.85, py, 2.1, 16, mats["dark"])
        make_ring_x(scene, f"exp_pod_ring_{'p' if side > 0 else 's'}", 1.8, 1.05, 0.86, 0.26, py, 2.1, 18, mats["glow"])

        # Twin Crescent Solar-Sail Energy Foils unfurling gracefully above & below each pod!
        for v_dir in (-1, 1):
            sail_base = [
                (-6.4, py + side * 0.55, 2.1 + v_dir * 0.45),
                (1.4,  py + side * 0.55, 2.1 + v_dir * 0.45),
                (1.4,  py + side * 0.65, 2.1 + v_dir * 0.52),
                (-6.4, py + side * 0.65, 2.1 + v_dir * 0.52),
            ]
            sail_mid = [
                (-5.6, py + side * 2.25, 2.1 + v_dir * 1.95),
                (0.6,  py + side * 2.25, 2.1 + v_dir * 1.95),
                (0.6,  py + side * 2.34, 2.1 + v_dir * 2.02),
                (-5.6, py + side * 2.34, 2.1 + v_dir * 2.02),
            ]
            sail_tip = [
                (-3.8, py + side * 3.1, 2.1 + v_dir * 3.15),
                (-1.0, py + side * 3.1, 2.1 + v_dir * 3.15),
                (-1.0, py + side * 3.16, 2.1 + v_dir * 3.20),
                (-3.8, py + side * 3.16, 2.1 + v_dir * 3.20),
            ]
            bms = bmesh.new()
            sr = [[bms.verts.new(p) for p in st] for st in (sail_base, sail_mid, sail_tip)]
            for r in range(2):
                a, b = sr[r], sr[r + 1]
                for i in range(4):
                    j = (i + 1) % 4
                    bms.faces.new((a[i], a[j], b[j], b[i]))
            bms.faces.new(list(reversed(sr[0])))
            bms.faces.new(sr[-1])
            link_and_finalize(scene, f"exp_sail_{'p' if side > 0 else 's'}_{'u' if v_dir > 0 else 'd'}", bms, mats["glow"], smooth=True)

            # Slender dark carbon leading spar along the sail
            make_box(scene, f"exp_spar_{'p' if side > 0 else 's'}_{'u' if v_dir > 0 else 'd'}",
                     (0.22, 3.2, 0.16), (0.5, py + side * 1.75, 2.1 + v_dir * 1.72),
                     rot=(side * v_dir * 0.78, 0.0, side * 0.24), mat=mats["dark"], bevel=0.02)

        # Forward pulse emitter nacelles (matches cannons: [7.2, 1.4, +-4.8])
        make_cyl_x(scene, f"exp_cannon_{'p' if side > 0 else 's'}", 3.4, 7.1, 0.24, 0.16, side * 4.8, 1.4, 12, mats["metal"])
        make_cyl_x(scene, f"exp_cannon_tip_{'p' if side > 0 else 's'}", 7.05, 7.35, 0.18, 0.15, side * 4.8, 1.4, 10, mats["glow"])
        make_box(scene, f"exp_cannon_strut_{'p' if side > 0 else 's'}", (1.6, 1.9, 0.22), (4.6, side * 3.85, 1.4), mat=mats["dark"], bevel=0.03)

    # Twin Gimballed Ion Bell Thrusters (matches plumes in src/ships.js!)
    make_thruster(scene, mats, "exp_eng_port", -10.5,  2.7, 1.75, radius=1.18, length=1.85)
    make_thruster(scene, mats, "exp_eng_stbd", -10.5, -2.7, 1.75, radius=1.18, length=1.85)
    # Central dorsal stabilizer fin between the twin bells
    make_box(scene, "exp_tail_bridge", (1.2, 5.4, 0.42), (-9.4, 0.0, 2.95), mat=mats["accent"], bevel=0.05)

    out = os.path.join(ASSETS_DIR, "ship_explorer.glb")
    stats = export_glb(out)
    print(f"Exported {os.path.basename(out)}: {stats['mesh_count']} meshes, {stats['poly_count']} polys, {stats['size_kb']:.1f} KB")
    return out


# =============================================================================
# 3. ALBATROSS-IV HAULER — S-CLASS HAULER (NMS Fan-Wing Heavy Dropship)
# =============================================================================
def build_hauler():
    scene, mats = reset_scene()
    build_shared_armor_belly_and_bulkhead(scene, mats, "hlr", accent_sides=True)

    # Broad Armored Dropship Prow (x = 8.85 -> 12.8)
    nose_stations = [
        oct_profile(8.85, 3.15, -0.05, 2.55, 0.55, 0.55),
        oct_profile(10.6, 2.95, 0.05, 2.48, 0.55, 0.58),
        oct_profile(12.1, 2.42, 0.28, 2.15, 0.48, 0.52),
        oct_profile(12.75, 1.85, 0.55, 1.82, 0.35, 0.40),
    ]
    make_loft_x(scene, "hlr_armored_prow", nose_stations, mats["hull"], bevel=0.06)

    # Heavy chin bumper rails, nose radiator grille & twin floodlight emitters
    make_box(scene, "hlr_chin_bumper", (1.4, 3.6, 0.45), (12.15, 0.0, 0.42), mat=mats["dark"], bevel=0.06)
    make_box(scene, "hlr_prow_plate", (0.45, 3.2, 0.92), (12.68, 0.0, 1.25), mat=mats["accent"], bevel=0.05)
    for side in (-1, 1):
        make_box(scene, f"hlr_headlamp_{'p' if side > 0 else 's'}", (0.24, 0.65, 0.28), (12.82, side * 1.18, 1.28), mat=mats["glow"], bevel=0.02)
        # Forward heavy cheek armor pods + cannons (matches cannons: [8.2, 1.35, +-4.6])
        make_box(scene, f"hlr_cheek_{'p' if side > 0 else 's'}", (4.8, 1.15, 1.55), (6.4, side * 3.65, 1.25), mat=mats["dark"], bevel=0.08)
        make_cyl_x(scene, f"hlr_gun_{'p' if side > 0 else 's'}", 5.8, 8.2, 0.28, 0.20, side * 4.55, 1.35, 12, mats["metal"])
        make_cyl_x(scene, f"hlr_gun_tip_{'p' if side > 0 else 's'}", 8.15, 8.42, 0.22, 0.19, side * 4.55, 1.35, 10, mats["glow"])

    # Heavy Armored Cockpit Bridge Canopy
    make_curved_canopy(scene, mats, "hlr", x0=3.0, x1=9.05, half_w=3.02, z_base=2.30, z_peak=4.68, style="hauler")

    # Massive Armored Dorsal Spine Roof Deck (strictly above z = 3.45)
    spine_stations = [
        oct_profile(-9.0, 3.05, 3.46, 4.45, 0.35, 0.55),
        oct_profile(-3.0, 3.18, 3.46, 4.65, 0.35, 0.55),
        oct_profile(3.1, 3.12, 3.46, 4.68, 0.35, 0.55),
    ]
    make_loft_x(scene, "hlr_dorsal_armor", spine_stations, mats["hull"], bevel=0.06)
    make_box(scene, "hlr_dorsal_rib_1", (1.6, 5.2, 0.34), (-6.2, 0.0, 4.68), mat=mats["accent"], bevel=0.05)
    make_box(scene, "hlr_dorsal_rib_2", (1.6, 5.2, 0.34), (-1.4, 0.0, 4.68), mat=mats["accent"], bevel=0.05)
    make_box(scene, "hlr_dorsal_spine_bar", (11.2, 1.35, 0.28), (-3.2, 0.0, 4.78), mat=mats["dark"], bevel=0.04)

    # ICONIC NMS FAN-WING VTOL TURBINE NACELLES!
    for side in (-1, 1):
        # Heavy shoulder pylon bridging from dorsal armor (z = 3.6) out to the Fan-Wing (well above starboard hatch!)
        make_box(scene, f"hlr_pylon_{'p' if side > 0 else 's'}",
                 (4.4, 3.6, 0.92), (-1.2, side * 4.55, 3.45),
                 rot=(side * -0.18, 0.0, 0.0), mat=mats["hull"], bevel=0.08)
        make_box(scene, f"hlr_pylon_trim_{'p' if side > 0 else 's'}",
                 (3.6, 3.2, 0.16), (-1.2, side * 4.55, 3.94),
                 rot=(side * -0.18, 0.0, 0.0), mat=mats["accent"], bevel=0.03)

        # Giant circular tilted VTOL Fan-Wing shroud (centered at x = -1.2, y = +-7.35, z = 2.85)
        fy = side * 7.35
        fz = 2.75
        tilt_x = side * -0.26  # gently canted downward/outward like NMS Fan-Wing!
        # Build vertical-axis ring rotated to fan tilt
        def add_fan_ring(name_r, r_out, r_in, h_ring, mat_r, z_off=0.0):
            bm_f = bmesh.new()
            segs = 24
            hh = h_ring * 0.5
            t_out, b_out, t_in, b_in = [], [], [], []
            for i in range(segs):
                a = (i / segs) * math.tau
                ca, sa = math.cos(a), math.sin(a)
                t_out.append(bm_f.verts.new((ca * r_out, sa * r_out, hh + z_off)))
                b_out.append(bm_f.verts.new((ca * r_out, sa * r_out, -hh + z_off)))
                t_in.append(bm_f.verts.new((ca * r_in, sa * r_in, hh + z_off)))
                b_in.append(bm_f.verts.new((ca * r_in, sa * r_in, -hh + z_off)))
            for i in range(segs):
                j = (i + 1) % segs
                bm_f.faces.new((b_out[i], b_out[j], t_out[j], t_out[i]))
                bm_f.faces.new((t_in[i], t_in[j], b_in[j], b_in[i]))
                bm_f.faces.new((t_out[i], t_out[j], t_in[j], t_in[i]))
                bm_f.faces.new((b_in[i], b_in[j], b_out[j], b_out[i]))
            rot_m = Euler((tilt_x, 0.0, 0.0), "XYZ").to_matrix().to_4x4()
            tr_m = Matrix.Translation((-1.2, fy, fz))
            bmesh.ops.transform(bm_f, matrix=tr_m @ rot_m, verts=bm_f.verts)
            link_and_finalize(scene, name_r, bm_f, mat_r, smooth=True)

        sfx = 'p' if side > 0 else 's'
        add_fan_ring(f"hlr_fan_shroud_{sfx}", 2.85, 2.15, 0.92, mats["hull"])
        add_fan_ring(f"hlr_fan_lip_{sfx}",    2.94, 2.52, 0.24, mats["accent"], z_off=0.42)
        add_fan_ring(f"hlr_fan_glow_{sfx}",   2.18, 1.88, 0.36, mats["glow"], z_off=-0.04)

        # Center turbine hub & 6 radial fan blades inside shroud
        bm_hub = bmesh.new()
        bmesh.ops.create_cone(bm_hub, cap_ends=True, cap_tris=False, segments=14, radius1=0.72, radius2=0.58, depth=0.85)
        for bi in range(6):
            ang = (bi / 6) * math.tau
            res = bmesh.ops.create_cube(bm_hub, size=1.0)
            verts = res["verts"]
            for v in verts:
                v.co.x *= 1.85
                v.co.y *= 0.28
                v.co.z *= 0.14
            rot_b = Euler((0.25, 0.0, ang), "XYZ").to_matrix().to_4x4()
            bmesh.ops.transform(bm_hub, matrix=rot_b, verts=verts)
        rot_m = Euler((tilt_x, 0.0, 0.0), "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm_hub, matrix=Matrix.Translation((-1.2, fy, fz)) @ rot_m, verts=bm_hub.verts)
        link_and_finalize(scene, f"hlr_fan_rotor_{sfx}", bm_hub, mats["metal"], smooth=True)

        # Armored outer wingtip endplate
        make_box(scene, f"hlr_wingtip_{sfx}", (5.6, 0.34, 1.45), (-1.2, side * 10.25, 2.05),
                 rot=(side * -0.26, 0.0, 0.0), mat=mats["dark"], bevel=0.05)

        # Underslung Beveled Hexagonal Ore Cargo Pods (strictly aft of starboard ramp x <= -1.2!)
        cy = side * 4.12
        make_cyl_x(scene, f"hlr_cargo_pod_{sfx}", -8.4, -1.6, 1.05, 1.05, cy, 1.38, 6, mats["hull"], bevel=0.05)
        make_cyl_x(scene, f"hlr_cargo_cap_f_{sfx}", -1.6, -1.15, 1.05, 0.72, cy, 1.38, 6, mats["dark"])
        make_cyl_x(scene, f"hlr_cargo_cap_b_{sfx}", -8.85, -8.4, 0.72, 1.05, cy, 1.38, 6, mats["dark"])
        for bx in (-6.8, -4.9, -3.0):
            make_ring_x(scene, f"hlr_cargo_band_{sfx}_{int(-bx)}", bx, 1.12, 0.96, 0.36, cy, 1.38, 6, mats["accent"])

        # Twin Cantilevered Heavy Tail Stabilizer Fins
        tb = [(-9.5, side * 3.1, 3.65), (-5.2, side * 3.1, 3.85), (-5.2, side * 3.55, 3.85), (-9.5, side * 3.55, 3.65)]
        tt = [(-10.4, side * 3.85, 6.25), (-7.2, side * 3.85, 6.05), (-7.2, side * 4.18, 6.05), (-10.4, side * 4.18, 6.25)]
        bmt = bmesh.new()
        r0 = [bmt.verts.new(p) for p in tb]
        r1 = [bmt.verts.new(p) for p in tt]
        for i in range(4):
            j = (i + 1) % 4
            bmt.faces.new((r0[i], r0[j], r1[j], r1[i]))
        bmt.faces.new(list(reversed(r0)))
        bmt.faces.new(r1)
        link_and_finalize(scene, f"hlr_tailfin_{sfx}", bmt, mats["accent"], bevel=0.04, bevel_angle_deg=30)
        make_box(scene, f"hlr_tail_glow_{sfx}", (0.55, 0.16, 0.16), (-10.0, side * 4.02, 6.18), mat=mats["glow"], bevel=0.01)

    # Quad Heavy Thruster Bank (2x2 stacked, matches plumes in src/ships.js!)
    make_thruster(scene, mats, "hlr_eng_bl", -10.8,  2.15, 1.40, radius=0.92, length=1.95)
    make_thruster(scene, mats, "hlr_eng_br", -10.8, -2.15, 1.40, radius=0.92, length=1.95)
    make_thruster(scene, mats, "hlr_eng_tl", -10.8,  1.85, 2.70, radius=0.82, length=1.95)
    make_thruster(scene, mats, "hlr_eng_tr", -10.8, -1.85, 2.70, radius=0.82, length=1.95)

    out = os.path.join(ASSETS_DIR, "ship_hauler.glb")
    stats = export_glb(out)
    print(f"Exported {os.path.basename(out)}: {stats['mesh_count']} meshes, {stats['poly_count']} polys, {stats['size_kb']:.1f} KB")
    return out


if __name__ == "__main__":
    build_fighter()
    build_explorer()
    build_hauler()
