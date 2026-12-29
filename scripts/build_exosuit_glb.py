#!/usr/bin/env python3
"""
Build the Vibes survey suit in Blender 5.x.
Exports `src/assets/exosuit.glb` with articulated named parts (origins at exact
joint pivots), smooth subdivision + beveled hard-surface armor plates, and
semantic material slots so PlayerRig can apply cel-shading, ink edges, and
live color themes at runtime.

Coordinate note:
  Blender (+X right, +Y forward, +Z up) -> glTF (+X right, +Y up, -Z forward),
  matching Controls where -Z is forward and +Y is up.
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector

_SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, _SCRIPTS_DIR)

from blender_glb_helpers import export_glb, finalize_obj, link_and_finalize, make_mat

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

MAT_SAFETY = make_mat("suit_safety", (0.96, 0.24, 0.07, 1.0))
MAT_FOLD = make_mat("suit_fold", (0.44, 0.05, 0.06, 1.0))
MAT_INK = make_mat("suit_ink", (0.05, 0.04, 0.10, 1.0))
MAT_IVORY = make_mat("suit_ivory", (1.0, 0.91, 0.72, 1.0))
MAT_LENS = make_mat("suit_lens", (0.08, 0.18, 0.27, 1.0))


def create_loft(name, rings, mat, cap_bottom=True, cap_top=True, subdiv=1, smooth=True):
    """
    Create an organic or contoured hard-surface lofted mesh from ring specs.
    Each ring: (z, rx, ry, y_offset, x_offset, front_pinch)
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

def strip(name, rows, mat, closed=False, bevel=0, smooth=True):
    """Stitch polygon loops into a solid, or open arcs into a curved panel."""
    bm = bmesh.new()
    loops = [[bm.verts.new(v) for v in row] for row in rows]
    n = len(loops[0])
    for a, b in zip(loops, loops[1:]):
        for i in range(n if closed else n - 1):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    if closed:
        bm.faces.new(list(reversed(loops[0])))
        bm.faces.new(loops[-1])
    return link_and_finalize(scene, name, bm, mat, bevel=bevel, smooth=smooth)


def plate(name, sections, mat, bearing=0, thickness=0.009, cuts=10, bevel=0.002):
    """Wrap a tapered plate around a limb. Each arc gives height, radii,
    half-span, rise at the edges and optional fore/aft and lateral offsets.
    A bearing of zero looks straight ahead. Positive is the right side.
    """
    rows = []
    for z, rx, ry, span, rise, *offset in sections:
        cy, cx = (offset + [0, 0])[:2]
        arc = []
        for i in range(cuts + 1):
            t = 2 * i / cuts - 1
            a = bearing + span * t
            arc.append(Vector((rx * math.sin(a) + cx, ry * math.cos(a) + cy, z + rise * t * t)))
        inner = [p - (p - Vector((cx, cy, p.z))).normalized() * thickness for p in reversed(arc)]
        rows.append(arc + inner)
    return strip(name, rows, mat, closed=True, bevel=bevel)


def hose(name, path, mat, sides=8):
    """Sweep cross sections through a bend, keeping successive rings aligned."""
    points = [Vector(p[:3]) for p in path]
    rows = []
    tangent = (points[1] - points[0]).normalized()
    u = tangent.orthogonal().normalized()
    for i, p in enumerate(points):
        tangent = (points[min(len(points) - 1, i + 1)] - points[max(0, i - 1)]).normalized()
        v = tangent.cross(u).normalized()
        u = v.cross(tangent)
        r = path[i][3]
        rows.append([p + r * (math.cos(math.tau * j / sides) * u + math.sin(math.tau * j / sides) * v)
                     for j in range(sides)])
    return strip(name, rows, mat, closed=True)


def build_hips():
    parts = [
        create_loft("hip_core", [
            (-0.113, 0.088, 0.084), (-0.077, 0.148, 0.107), (0.038, 0.180, 0.119),
            (0.10, 0.155, 0.108)
        ], MAT_DARK),
        plate("saddle", [(-0.09, 0.15, 0.096, 0.38, 0.028),
                         (0.023, 0.172, 0.122, 0.96, 0.018)], MAT_METAL),
        create_loft("belt", [(0.04, 0.177, 0.128), (0.06, 0.181, 0.134),
                             (0.108, 0.176, 0.123)], MAT_INK, subdiv=0),
        create_box("buckle", (0.092, 0.035, 0.056), (0, 0.128, 0.073), mat=MAT_METAL),
        create_box("buckle_catch", (0.054, 0.012, 0.021), (0, 0.145, 0.073), mat=MAT_SAFETY, bevel=0.002)
    ]
    for s in (-1, 1):
        parts.extend([
            create_box("pouch", (0.069, 0.10, 0.103), (s * 0.171, -0.027, 0.032),
                       rot=(0, s * -0.12, 0), mat=MAT_DARK, bevel=0.012),
            create_box("pouch_cap", (0.076, 0.105, 0.032), (s * 0.167, -0.027, 0.077),
                       mat=MAT_PRIMARY, bevel=0.007),
            create_box("tab", (0.012, 0.028, 0.043), (s * 0.205, -0.027, 0.056),
                       mat=MAT_ACCENT, bevel=0.003),
        ])
    return join_into_part("suit_hips", parts)


def build_torso():
    parts = [
        create_loft("torso", [
            (-0.06, 0.145, 0.104), (0.12, 0.157, 0.113), (0.23, 0.179, 0.121),
            (0.34, 0.220, 0.146), (0.432, 0.237, 0.134), (0.494, 0.201, 0.120),
            (0.539, 0.104, 0.085)
        ], MAT_DARK),
        create_cyl("neck", 0.086, 0.077, 0.16, (0, 0, 0.533), mat=MAT_INK),
    ]
    for i in range(3):
        z, r = 0.025 + i * 0.072, 0.16 + 0.015 * i
        parts.append(plate("plastron", [(z, r, 0.122 + 0.01 * i, 0.91, 0.045),
                                        (z + 0.07, r, 0.126 + 0.01 * i, 1.06, 0.042)],
                           MAT_METAL if i == 0 else MAT_PRIMARY, thickness=0.014))
    parts.extend([
        plate("cuirass", [(0.238, 0.194, 0.158, 1.08, 0.050),
                          (0.331, 0.221, 0.176, 1.25, 0.007),
                          (0.421, 0.225, 0.161, 1.21, -0.006),
                          (0.485, 0.197, 0.135, 1.28, -0.025)],
              MAT_PRIMARY, thickness=0.024, cuts=16, bevel=0.005),
        plate("yoke", [(0.359, 0.223, 0.177, 1.14, 0.045),
                       (0.411, 0.226, 0.173, 1.23, 0.032),
                       (0.48, 0.197, 0.141, 1.23, -0.009)],
              MAT_ACCENT, thickness=0.01, cuts=16),
        create_cyl("core_seat", 0.059, 0.064, 0.038, (0, 0.172, 0.357),
                   rot=(math.pi / 2 - 0.10, 0, 0), mat=MAT_INK),
        create_torus("core", 0.043, 0.007, (0, 0.192, 0.355),
                     rot=(math.pi / 2 - 0.10, 0, 0), major_seg=20, minor_seg=6),
        create_sphere("sun", 0.019, (1, 0.53, 1), (0, 0.193, 0.355), mat=MAT_SAFETY, u_segs=12, v_segs=8),
        create_box("back", (0.27, 0.078, 0.31), (0, -0.101, 0.338), mat=MAT_PRIMARY, bevel=0.018)
    ])
    for s in (-1, 1):
        parts.append(hose("breather", [(s * 0.164, 0.076, 0.305, 0.016),
                                       (s * 0.172, 0.074, 0.213, 0.019),
                                       (s * 0.185, -0.031, 0.153, 0.017),
                                       (s * 0.152, -0.104, 0.175, 0.016)], MAT_ACCENT))
        parts.append(create_box("clasp", (0.047, 0.036, 0.078), (s * 0.143, 0.132, 0.412),
                                rot=(0, -s * 0.27, -s * 0.51), mat=MAT_INK))
        parts.append(create_box("clasp_tab", (0.026, 0.011, 0.045), (s * 0.151, 0.148, 0.414),
                                rot=(0, -s * 0.27, -s * 0.51), mat=MAT_SAFETY, bevel=0.003))

    # An asymmetrical coiled dust scarf. Low folds tuck under the chin.
    for i in range(3):
        z = 0.477 + 0.032 * i
        loop = create_torus("scarf", 0.142 - 0.014 * i, 0.034, (0, 0.008, z),
                            rot=(-0.16, 0.15 - 0.12 * i, 0),
                            major_seg=24, minor_seg=8, mat=MAT_FOLD if i == 0 else MAT_SAFETY)
        loop.scale.x = 1.20
        parts.append(loop)
    parts.append(plate("kerchief", [(0.404, 0.174, 0.182, 0.123, 0.009),
                                    (0.451, 0.184, 0.165, 0.659, 0.025),
                                    (0.525, 0.172, 0.156, 0.977, 0.009)], MAT_SAFETY, bearing=-0.22))
    return join_into_part("suit_torso", parts)


def build_backpack():
    # The pack sits against the back, with a recessed eclipse beacon and twin
    # bell nozzles. The outer rails leave room for the live fuel / shield bars.
    parts = [
        create_loft("tank", [(-0.188, 0.092, 0.068, -0.072), (-0.122, 0.148, 0.081, -0.080),
                             (0.130, 0.156, 0.091, -0.082), (0.212, 0.115, 0.074, -0.073)], MAT_PRIMARY),
        create_box("frame", (0.248, 0.118, 0.281), (0, -0.108, 0.017),
                   mat=MAT_DARK, bevel=0.029, taper_top=0.88),
        create_loft("hood", [(0.128, 0.146, 0.081, -0.093), (0.165, 0.153, 0.092, -0.091),
                             (0.211, 0.115, 0.082, -0.083), (0.221, 0.095, 0.061, -0.083)],
                    MAT_PRIMARY, subdiv=0),
        plate("hood_band", [(0.153, 0.152, 0.092, 1.48, -0.016, -0.092),
                            (0.182, 0.147, 0.093, 1.42, -0.003, -0.091)], MAT_ACCENT, bearing=math.pi),
        create_cyl("bezel", 0.104, 0.095, 0.038, (0, -0.164, 0.031),
                   rot=(math.pi / 2, 0, 0), segs=24, mat=MAT_METAL),
        create_cyl("socket", 0.090, 0.086, 0.026, (0, -0.181, 0.031),
                   rot=(math.pi / 2, 0, 0), segs=24, mat=MAT_INK),
        create_torus("halo", 0.068, 0.007, (0, -0.196, 0.031),
                     rot=(math.pi / 2, 0, 0), minor_seg=6),
        create_sphere("sun", 0.041, (1, 0.31, 1), (0, -0.193, 0.035), mat=MAT_SAFETY, u_segs=16, v_segs=8),
        create_box("horizon", (0.153, 0.015, 0.016), (0, -0.208, 0.013),
                   mat=MAT_INK, bevel=0.002),
        create_box("glint", (0.099, 0.017, 0.007), (0, -0.209, -0.004),
                   mat=MAT_VISOR, bevel=0.001),
    ]
    for i in range(3):
        parts.append(create_box("louvre", (0.104 - i * 0.016, 0.032, 0.011), (0, -0.165, -0.083 - 0.018 * i),
                                rot=(-0.24, 0, 0), mat=MAT_METAL, bevel=0.002))
    for s in (-1, 1):
        parts.extend([
            create_loft("thruster", [(-0.188, 0.040, 0.045, -0.108, s * 0.171),
                                     (-0.145, 0.052, 0.056, -0.105, s * 0.166),
                                     (0.079, 0.069, 0.074, -0.090, s * 0.160),
                                     (0.140, 0.048, 0.051, -0.085, s * 0.158)],
                        MAT_DARK, subdiv=0),
            create_loft("cowl", [(-0.063, 0.060, 0.065, -0.098, s * 0.162),
                                 (0.065, 0.074, 0.082, -0.092, s * 0.160),
                                 (0.123, 0.061, 0.062, -0.087, s * 0.157),
                                 (0.146, 0.039, 0.045, -0.085, s * 0.151)],
                        MAT_ACCENT, subdiv=0),
            create_cyl("mask", 0.055, 0.057, 0.021, (s * 0.167, -0.104, -0.107), mat=MAT_SAFETY),
            create_cyl("nozzle", 0.054, 0.038, 0.085, (s * 0.174, -0.112, -0.205),
                       rot=(-0.18, -s * 0.10, 0), segs=14, mat=MAT_METAL),
            create_torus("nozzle_glow", 0.040, 0.007, (s * 0.178, -0.120, -0.244),
                         rot=(-0.18, -s * 0.10, 0), major_seg=18, minor_seg=6),
            hose("return", [(s * 0.161, -0.099, 0.132, 0.012), (s * 0.163, -0.122, 0.186, 0.012),
                            (s * 0.125, -0.137, 0.210, 0.011), (s * 0.082, -0.130, 0.176, 0.011)], MAT_SAFETY)
        ])
    parts.extend([
        create_cyl("mast", 0.015, 0.009, 0.093, (-0.137, -0.075, 0.197), mat=MAT_DARK),
        hose("aerial", [(-0.137, -0.075, 0.230, 0.006), (-0.170, -0.091, 0.432, 0.003)], MAT_METAL),
        create_sphere("tip", 0.011, (1, 1, 1), (-0.170, -0.091, 0.432), mat=MAT_VISOR, u_segs=10, v_segs=6),
        create_cyl("scanner_mount", 0.041, 0.031, 0.065, (0.159, -0.083, 0.159), mat=MAT_METAL)
    ])
    return join_into_part("suit_backpack", parts)


def build_head():
    parts = [
        create_loft("crown", [
            (0.00, 0.084, 0.093, 0.005), (0.038, 0.109, 0.134, 0.010),
            (0.115, 0.132, 0.147), (0.175, 0.129, 0.145, -0.005),
            (0.227, 0.104, 0.12, -0.011), (0.267, 0.056, 0.062, -0.006),
        ], MAT_PRIMARY),
        plate("gasket", [(0.054, 0.109, 0.165, 0.74, 0.017),
                         (0.127, 0.136, 0.178, 1.37, -0.008),
                         (0.189, 0.134, 0.172, 1.34, -0.015),
                         (0.211, 0.112, 0.157, 1.15, -0.014)], MAT_INK, cuts=22, thickness=0.035),
        plate("windshield", [(0.079, 0.110, 0.173, 0.73, 0.011),
                             (0.114, 0.133, 0.184, 1.10, -0.004),
                             (0.151, 0.137, 0.186, 1.25, -0.011),
                             (0.181, 0.132, 0.178, 1.25, -0.016),
                             (0.198, 0.118, 0.169, 1.07, -0.012)], MAT_LENS, cuts=24, thickness=0.016),
        plate("brow", [(0.196, 0.128, 0.189, 1.16, -0.019),
                       (0.211, 0.120, 0.176, 1.15, -0.017),
                       (0.246, 0.087, 0.096, 1.02, -0.010)], MAT_PRIMARY, thickness=0.036, cuts=16),
        plate("mask", [(0.024, 0.100, 0.146, 0.47, 0.002),
                       (0.058, 0.119, 0.174, 0.68, 0.033),
                       (0.084, 0.119, 0.182, 0.38, -0.011)], MAT_DARK, thickness=0.035),
        plate("chin", [(0.016, 0.100, 0.147, 0.42, 0.003),
                       (0.037, 0.121, 0.168, 0.48, 0.008)], MAT_ACCENT, thickness=0.042),
        plate("nape", [(0.042, 0.115, 0.145, 0.81, 0.018),
                       (0.137, 0.138, 0.158, 0.96, 0.001),
                       (0.197, 0.130, 0.151, 0.73, -0.012)], MAT_DARK, bearing=math.pi, thickness=0.024),
        plate("nape_trace", [(0.077, 0.135, 0.158, 0.44, 0.011),
                             (0.087, 0.136, 0.159, 0.43, 0.011)], MAT_VISOR, bearing=math.pi),
        plate("keel", [(0.131, 0.136, 0.166, 0.17, -0.004),
                       (0.204, 0.123, 0.154, 0.30, -0.008),
                       (0.254, 0.078, 0.077, 0.31, -0.003)], MAT_ACCENT, bearing=math.pi, thickness=0.026)
    ]
    for i in range(3):
        parts.append(create_box("grill", (0.060 - i * 0.009, 0.010, 0.004), (0, 0.182 - 0.004 * i, 0.071 - 0.009 * i),
                                mat=MAT_METAL, bevel=0.001))
    for s in (-1, 1):
        parts.extend([
            create_cyl("filter", 0.024, 0.020, 0.031, (s * 0.081, 0.120, 0.067),
                       rot=(math.pi / 2, 0, -s * 0.55), segs=12, mat=MAT_METAL),
            create_cyl("comm", 0.050, 0.040, 0.038, (s * 0.129, -0.003, 0.128),
                       rot=(0, s * math.pi / 2, 0), mat=MAT_INK),
            create_torus("ear_ring", 0.027, 0.006, (s * 0.148, -0.003, 0.128),
                         rot=(0, math.pi / 2, 0), major_seg=16, minor_seg=6, mat=MAT_ACCENT),
            create_cyl("stud", 0.013, 0.012, 0.008, (s * 0.149, -0.003, 0.128),
                       rot=(0, math.pi / 2, 0), segs=10, mat=MAT_SAFETY, bevel=0.002),
            plate("temple", [(0.164, 0.139, 0.151, 0.44, -0.007),
                             (0.191, 0.131, 0.151, 0.49, -0.006)], MAT_ACCENT,
                  bearing=s * 1.75, thickness=0.021, cuts=6),
        ])
    return join_into_part("suit_head", parts)


def berth_tag():
    """Flat, inset enamel '05' on the surveyor's right shoulder. The paint
    sits on one plane to avoid a normal outline around each pen stroke.
    """
    badge = [create_box("berth", (0.019, 0.089, 0.082), (0.109, 0, -0.017),
                        mat=MAT_IVORY, bevel=0.008, smooth=False)]
    bm = bmesh.new()

    def stroke(x0, y0, x1, y1):
        points = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        bm.faces.new([bm.verts.new((0.1195, x / 1000, -0.014 + y / 1000)) for x, y in points])

    for x in (-16, 16):
        stroke(x - 12, 14, x + 12, 21)
        stroke(x - 12, -21, x + 12, -14)
        stroke(x - 12, -14 if x < 0 else 4, x - 5, 14)
        stroke(x + 5, -14, x + 12, 14 if x < 0 else -3)
    stroke(4, -3, 28, 4)
    # These are open quads with explicit +X winding. A solid's normal
    # recalculation could turn an isolated pen stroke toward the arm.
    mesh = bpy.data.meshes.new("digits")
    bm.to_mesh(mesh)
    bm.free()
    digits = bpy.data.objects.new("digits", mesh)
    scene.collection.objects.link(digits)
    badge.append(finalize_obj(digits, MAT_INK, smooth=False))
    badge.append(create_box("underline", (0.002, 0.056, 0.004), (0.119, 0, -0.043),
                            mat=MAT_SAFETY, bevel=0))
    return badge


def build_arm(side):
    tag = "R" if side > 0 else "L"
    parts = [
        create_loft("arm", [(-0.315, 0.045, 0.045), (-0.244, 0.058, 0.056),
                            (-0.110, 0.070, 0.069), (0.019, 0.082, 0.083),
                            (0.068, 0.045, 0.055)], MAT_DARK),
        create_loft("pauldron", [(-0.086, 0.078, 0.083, 0, side * 0.013),
                                 (-0.055, 0.091, 0.101, 0, side * 0.010),
                                 (0.028, 0.101, 0.109), (0.076, 0.075, 0.087),
                                 (0.093, 0.038, 0.053)], MAT_PRIMARY),
        plate("shoulder_band", [(-0.077, 0.101, 0.099, 1.12, 0.016),
                                (-0.011, 0.111, 0.114, 1.36, -0.011),
                                (0.029, 0.102, 0.106, 1.30, -0.012)],
              MAT_SAFETY if side < 0 else MAT_ACCENT, bearing=side * math.pi / 2, thickness=0.025),
        plate("bicep", [(-0.220, 0.070, 0.067, 1.37, 0.024),
                        (-0.104, 0.079, 0.077, 1.49, -0.015)],
              MAT_PRIMARY, bearing=side * 1.39, thickness=0.019),
    ]
    if side > 0:
        parts.extend(berth_tag())
    else:
        parts.extend([
            create_cyl("shoulder_badge", 0.031, 0.027, 0.015, (side * 0.108, 0, -0.018),
                       rot=(0, side * math.pi / 2, 0), mat=MAT_INK),
            create_cyl("badge_sun", 0.014, 0.012, 0.009, (side * 0.116, 0, -0.018),
                       rot=(0, side * math.pi / 2, 0), mat=MAT_PRIMARY, bevel=0.002),
        ])
    join_into_part(f"suit_arm{tag}", parts)

    # Origin at the elbow instead of the shoulder. Both flexion surfaces
    # overlap the joint, so a bent elbow always has a continuous silhouette.
    parts = [
        create_sphere("bellows", 0.059, (1, 1.04, 1), (0, 0, 0), mat=MAT_DARK, u_segs=14, v_segs=8),
        plate("elbow", [(-0.057, 0.064, 0.069, 1.06, 0.018),
                        (0.009, 0.066, 0.074, 1.32, 0.008),
                        (0.044, 0.045, 0.054, 0.76, -0.006)], MAT_METAL, bearing=math.pi),
        create_loft("bracer", [(-0.263, 0.042, 0.041), (-0.206, 0.049, 0.047),
                               (-0.100, 0.065, 0.060), (-0.026, 0.051, 0.051)], MAT_DARK),
        plate("forearm", [(-0.210, 0.053, 0.052, 1.74, 0.011),
                          (-0.094, 0.070, 0.068, 1.88, -0.012),
                          (-0.044, 0.062, 0.058, 1.31, -0.021)],
              MAT_PRIMARY, bearing=side * 1.82, thickness=0.015),
        plate("bracer_channel", [(-0.192, 0.059, 0.060, 0.14, 0.004),
                                 (-0.078, 0.072, 0.071, 0.29, -0.006)], MAT_INK,
              bearing=side * 1.84, cuts=5),
        create_cyl("wrist", 0.049, 0.055, 0.029, (0, 0, -0.229), mat=MAT_ACCENT),
        create_cyl("seal", 0.051, 0.052, 0.010, (0, 0, -0.211), mat=MAT_SAFETY, bevel=0.002),
    ]
    for i in range(3):
        z, r = -0.151 + 0.021 * i, 0.069 + 0.003 * i
        parts.append(plate("telemetry", [(z, r, r, 0.16, 0),
                                         (z + 0.009, r, r, 0.16, 0)], MAT_VISOR if side < 0 else MAT_ACCENT,
                           bearing=side * 1.84, cuts=4, bevel=0))
    join_into_part(f"suit_forearm{tag}", parts)

    # A closed pressure glove. The flexible finger tubes curve around the
    # handle and double back under the palm.
    parts = [
        create_loft("palm", [(-0.094, 0.026, 0.043, 0, side * 0.014),
                             (-0.076, 0.032, 0.055, 0, side * 0.014),
                             (-0.031, 0.039, 0.053, 0, side * 0.007),
                             (0.019, 0.036, 0.036)], MAT_DARK),
        plate("gauntlet", [(-0.082, 0.049, 0.057, 0.83, 0.009),
                           (-0.030, 0.052, 0.057, 0.81, 0.003),
                           (-0.013, 0.045, 0.044, 0.63, -0.004)], MAT_PRIMARY, bearing=side * 1.57),
        hose("thumb", [(-side * 0.008, 0.023, -0.014, 0.022), (-side * 0.029, 0.037, -0.042, 0.019),
                       (-side * 0.033, 0.029, -0.071, 0.016), (-side * 0.038, 0.016, -0.079, 0.008)], MAT_DARK)
    ]
    for i in range(4):
        y = 0.033 - i * 0.022
        h = -0.102 + abs(i - 1) * 0.004
        parts.append(hose("finger", [(side * 0.030, y, -0.066, 0.013), (side * 0.028, y, h + 0.014, 0.012),
                                     (side * 0.015, y, h, 0.012), (-side * 0.012, y, h, 0.011),
                                     (-side * 0.024, y, h + 0.017, 0.008)], MAT_DARK))
        parts.append(create_cyl("finger_band", 0.013, 0.013, 0.006, (side * 0.028, y, h + 0.014),
                                rot=(0, side * 0.39, 0), segs=8, mat=MAT_SAFETY, bevel=0))
        parts.append(create_sphere("knuckle", 0.011, (0.9, 0.88, 1.06), (side * 0.033, y, h + 0.014),
                                   mat=MAT_METAL, u_segs=8, v_segs=6))
    join_into_part(f"suit_hand{tag}", parts)


def build_leg(s):
    tag = "R" if s > 0 else "L"
    parts = [
        create_loft("thigh", [(-0.454, 0.066, 0.066), (-0.346, 0.075, 0.086),
                              (-0.192, 0.099, 0.111), (-0.058, 0.108, 0.106), (0.054, 0.080, 0.084)], MAT_DARK),
        plate("thigh_plate", [(-0.354, 0.082, 0.093, 0.70, 0.025),
                              (-0.242, 0.104, 0.117, 1.39, -0.016),
                              (-0.122, 0.110, 0.124, 1.62, -0.021),
                              (-0.072, 0.108, 0.117, 1.37, -0.021)], MAT_PRIMARY,
              bearing=s * 0.53, thickness=0.018, cuts=14, bevel=0.004),
        plate("thigh_stripe", [(-0.299, 0.100, 0.110, 0.12, 0),
                               (-0.166, 0.115, 0.128, 0.30, 0),
                               (-0.118, 0.112, 0.126, 0.27, 0)], MAT_ACCENT, bearing=s * 1.40, cuts=5),
        create_cyl("strap", 0.086, 0.092, 0.032, (0, 0, -0.303), mat=MAT_INK),
        create_box("lock", (0.032, 0.052, 0.043), (s * 0.087, -0.012, -0.303), mat=MAT_SAFETY),
    ]
    join_into_part(f"suit_thigh{tag}", parts)
    parts = [
        create_sphere("knee", 0.075, (1, 1.07, 1.03), (0, 0, 0), mat=MAT_DARK, u_segs=14, v_segs=8),
        plate("patella", [(-0.078, 0.070, 0.086, 0.81, 0.025), (-0.003, 0.078, 0.101, 1.24, 0),
                          (0.063, 0.071, 0.083, 0.90, -0.022)], MAT_PRIMARY, thickness=0.026),
        create_cyl("hinge", 0.043, 0.040, 0.016, (s * 0.075, 0, 0),
                   rot=(0, s * math.pi / 2, 0), mat=MAT_METAL),
        create_loft("shin", [(-0.431, 0.059, 0.067), (-0.303, 0.056, 0.066, -0.007),
                             (-0.138, 0.078, 0.090, -0.014), (-0.022, 0.069, 0.072)], MAT_DARK),
        plate("greave", [(-0.347, 0.062, 0.074, 1.15, 0.027), (-0.159, 0.086, 0.088, 1.34, -0.011),
                         (-0.083, 0.078, 0.077, 1.19, -0.007)], MAT_PRIMARY, thickness=0.020),
        plate("shin_flute", [(-0.289, 0.076, 0.083, 0.12, 0.003), (-0.155, 0.091, 0.096, 0.26, 0.005),
                             (-0.105, 0.084, 0.088, 0.31, 0.004)], MAT_ACCENT, cuts=6),
        plate("calf", [(-0.282, 0.069, 0.085, 0.57, 0.024), (-0.141, 0.087, 0.108, 1.30, 0.001),
                       (-0.085, 0.080, 0.098, 1.20, -0.015)], MAT_PRIMARY, bearing=math.pi, thickness=0.022),
        create_cyl("boot_ring", 0.074, 0.070, 0.047, (0, 0, -0.354), mat=MAT_INK),
        create_cyl("boot_trim", 0.072, 0.071, 0.016, (0, 0, -0.336), mat=MAT_SAFETY),
    ]
    join_into_part(f"suit_shin{tag}", parts)

    # Independent ankle allows a flat sole on the ground during the stride.
    parts = [
        create_loft("boot_upper", [(-0.080, 0.079, 0.141, 0.055), (-0.046, 0.077, 0.138, 0.052),
                                   (-0.013, 0.069, 0.098, 0.028), (0.056, 0.066, 0.068)], MAT_PRIMARY),
        create_loft("sole", [(-0.10, 0.074, 0.142, 0.054), (-0.087, 0.078, 0.150, 0.055),
                             (-0.066, 0.076, 0.147, 0.055)], MAT_INK, subdiv=0),
        create_loft("bumper", [(-0.076, 0.074, 0.074, 0.128), (-0.034, 0.068, 0.071, 0.128),
                               (-0.022, 0.051, 0.058, 0.114)], MAT_DARK),
        create_box("heel", (0.107, 0.065, 0.068), (0, -0.054, -0.037), mat=MAT_METAL, bevel=0.014),
        create_box("heel_light", (0.054, 0.014, 0.009), (0, -0.087, -0.035), mat=MAT_VISOR, bevel=0.002)
    ]
    join_into_part(f"suit_boot{tag}", parts)


def build_fp_arms():
    # Tool socket coordinates are in glTF axes (+x right, +y up, -z forward).
    def pt(x, y, z):
        return Vector((x, -z, y))

    def glove(name, path, mat=MAT_DARK):
        parts.append(hose(name, [(*pt(*p[:3]), p[3]) for p in path], mat, sides=10))

    parts = []
    for side in (-1, 1):
        # Model sleeves along local +Z from the wrist, then orient the whole
        # stack down the natural forearm axis. No flattened end caps in frame.
        if side < 0:
            wrist, elbow = pt(-0.050, -0.076, -0.123), pt(-0.370, -0.309, 0.268)
        else:
            wrist, elbow = pt(0.016, -0.089, 0.105), pt(0.181, -0.247, 0.541)
        axis = (elbow - wrist).normalized()
        basis = Vector((0, 0, 1)).rotation_difference(axis)
        sleeve = [
            create_loft("sleeve", [(-0.032, 0.034, 0.036), (0.058, 0.047, 0.044),
                                   (0.205, 0.056, 0.058), (0.52, 0.070, 0.069)], MAT_DARK),
            create_loft("vambrace", [(0.065, 0.053, 0.051), (0.081, 0.056, 0.055),
                                     (0.229, 0.065, 0.065), (0.286, 0.062, 0.063)],
                        MAT_PRIMARY, subdiv=0),
            create_cyl("cuff", 0.047, 0.054, 0.034, (0, 0, 0.042), mat=MAT_ACCENT),
            create_cyl("piping", 0.053, 0.054, 0.010, (0, 0, 0.067), mat=MAT_SAFETY, bevel=0.002),
            create_cyl("seal", 0.056, 0.057, 0.008, (0, 0, 0.082), mat=MAT_INK, bevel=0.001),
            create_cyl("band", 0.065, 0.067, 0.033, (0, 0, 0.202), mat=MAT_ACCENT),
        ]
        for i in range(3):
            sleeve.append(create_cyl("flex", 0.043 + i * 0.002, 0.044 + i * 0.002,
                                     0.007, (0, 0, 0.003 + 0.008 * i), mat=MAT_METAL, bevel=0.002))
        for part in sleeve:
            part.location = wrist + axis * part.location.z
            part.rotation_euler = basis.to_euler()
        parts.extend(sleeve)

    # Trigger hand. Keep the index at the guard while the other three
    # fingers curl below it around the grip's raked leading edge.
    parts.append(create_sphere("palm_r", 0.043, (0.86, 0.75, 1.16), pt(0.017, -0.087, 0.074), mat=MAT_DARK))
    glove("thumb_r", [(0.012, -0.074, 0.092, 0.028), (-0.018, -0.061, 0.075, 0.021),
                      (-0.033, -0.048, 0.051, 0.018), (-0.035, -0.046, 0.019, 0.015),
                      (-0.028, -0.047, 0.006, 0.007)])
    glove("ring_r", [(-0.034, -0.047, 0.043, 0.019), (-0.034, -0.047, 0.034, 0.018)], MAT_SAFETY)
    glove("armor_r", [(-0.032, -0.054, 0.081, 0.010), (-0.036, -0.048, 0.069, 0.014),
                      (-0.043, -0.043, 0.053, 0.010)], MAT_PRIMARY)
    for i in range(4):
        y, z = -0.054 - i * 0.022, 0.015 + i * 0.007
        glove("finger_r", [(0.037, y, z + 0.048, 0.016), (0.035, y, z + 0.011, 0.013),
                           (0.024, y, z - 0.011, 0.012), (-0.009, y, z - 0.012, 0.011),
                           (-0.024, y, z + 0.002, 0.006)])
    # Support hand beneath the jacket. Its thumb is visible against the left
    # cheek of the receiver, with an armored metacarpal and individual pads.
    glove("palm_l", [(-0.054, -0.076, -0.110, 0.034), (-0.035, -0.070, -0.136, 0.043),
                     (-0.023, -0.069, -0.175, 0.038), (-0.020, -0.066, -0.190, 0.028)])
    glove("thumb_l", [(-0.058, -0.059, -0.116, 0.026), (-0.068, -0.030, -0.131, 0.023),
                      (-0.066, -0.006, -0.155, 0.018), (-0.061, 0.001, -0.181, 0.015),
                      (-0.054, 0.000, -0.191, 0.007)])
    glove("thumb_plate", [(-0.080, -0.035, -0.128, 0.007), (-0.082, -0.021, -0.141, 0.010),
                          (-0.079, -0.008, -0.153, 0.006)], MAT_PRIMARY)
    glove("orange_band", [(-0.066, -0.006, -0.155, 0.019), (-0.064, -0.004, -0.163, 0.019)], MAT_SAFETY)
    glove("thumb_tip", [(-0.078, -0.005, -0.162, 0.007), (-0.074, 0.001, -0.177, 0.007),
                        (-0.066, 0.003, -0.183, 0.005)], MAT_ACCENT)
    for i in range(4):
        z = -0.118 - i * 0.022
        glove("finger_l", [(-0.022, -0.077, z, 0.014), (0.022, -0.061, z, 0.013),
                           (0.042, -0.052, z, 0.012), (0.052, -0.031, z, 0.011),
                           (0.050, -0.013, z, 0.006)])
    join_into_part("suit_fp_arms", parts)


build_hips()
build_torso()
build_backpack()
build_head()
for side in (-1, 1):
    build_arm(side)
    build_leg(side)
build_fp_arms()

stats = export_glb(OUT_PATH)
print(f"Exported {OUT_PATH} ({stats['size_kb']:.1f} KB), {stats['object_count']} articulated parts")
