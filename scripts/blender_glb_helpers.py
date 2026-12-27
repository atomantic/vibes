"""Shared Blender material, mesh finalization, and GLB export helpers."""
import math
import os
import bpy
import bmesh


def make_mat(name, rgba, metallic=0.0, roughness=0.45, emission=None, emission_strength=2.5):
    """Create a Principled BSDF material with optional alpha blending and emission."""
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if rgba[3] < 0.99:
        bsdf.inputs["Alpha"].default_value = rgba[3]
        if hasattr(m, "blend_method"):
            m.blend_method = "BLEND"
    if emission:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


def finalize_obj(obj, mat, bevel=0.0, subdiv=0, smooth=True, bevel_angle_deg=30):
    """Assign material, apply optional bevel/subsurf modifiers, and set shading."""
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(bevel_angle_deg)
    if subdiv > 0:
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = subdiv
        mod.render_levels = subdiv
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def link_and_finalize(scene, name, bm, mat, bevel=0.0, subdiv=0, smooth=True, bevel_angle_deg=30):
    """Convert a bmesh into a linked Blender object and run finalize_obj on it."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return finalize_obj(
        obj,
        mat,
        bevel=bevel,
        subdiv=subdiv,
        smooth=smooth,
        bevel_angle_deg=bevel_angle_deg,
    )


def export_glb(path):
    """Export the active Blender scene to a Y-up binary GLB and return summary stats."""
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
        export_apply=True,
    )
    size_kb = os.path.getsize(path) / 1024.0
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    poly_count = sum(len(o.data.polygons) for o in mesh_objs)
    return {
        "size_kb": size_kb,
        "object_count": len(bpy.data.objects),
        "mesh_count": len(mesh_objs),
        "poly_count": poly_count,
    }
