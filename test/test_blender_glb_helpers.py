"""Unit tests for scripts/blender_glb_helpers.py using mocked bpy/bmesh modules."""
import importlib
import math
import os
import sys
import tempfile
import types
import unittest
from unittest.mock import MagicMock

SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "scripts"))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)


class FakeInput:
    def __init__(self):
        self.default_value = None


class FakeMaterial:
    def __init__(self, name, has_blend_method=True):
        self.name = name
        self.use_nodes = False
        if has_blend_method:
            self.blend_method = "OPAQUE"
        self._bsdf = types.SimpleNamespace(
            inputs={
                "Base Color": FakeInput(),
                "Metallic": FakeInput(),
                "Roughness": FakeInput(),
                "Alpha": FakeInput(),
                "Emission Color": FakeInput(),
                "Emission Strength": FakeInput(),
            }
        )
        self.node_tree = types.SimpleNamespace(
            nodes={"Principled BSDF": self._bsdf}
        )


class FakeModifier:
    def __init__(self, name, mod_type):
        self.name = name
        self.type = mod_type


class FakeModifiers(list):
    def new(self, name, mod_type):
        mod = FakeModifier(name, mod_type)
        self.append(mod)
        return mod


class FakePolygon:
    def __init__(self):
        self.use_smooth = False


class FakeMesh:
    def __init__(self, name, poly_count=2, materials=None):
        self.name = name
        self.materials = list(materials) if materials is not None else []
        self.polygons = [FakePolygon() for _ in range(poly_count)]


class FakeObject:
    def __init__(self, name, mesh, obj_type="MESH"):
        self.name = name
        self.data = mesh
        self.type = obj_type
        self.modifiers = FakeModifiers()


def build_fake_blender():
    bpy_mod = types.ModuleType("bpy")
    bmesh_mod = types.ModuleType("bmesh")

    created_materials = []
    created_meshes = []
    created_objects = []

    def new_material(name):
        mat = FakeMaterial(name)
        created_materials.append(mat)
        return mat

    def new_mesh(name):
        mesh = FakeMesh(name)
        created_meshes.append(mesh)
        return mesh

    def new_object(name, mesh):
        obj = FakeObject(name, mesh)
        created_objects.append(obj)
        return obj

    bpy_mod.data = types.SimpleNamespace(
        materials=types.SimpleNamespace(new=MagicMock(side_effect=new_material)),
        meshes=types.SimpleNamespace(new=MagicMock(side_effect=new_mesh)),
        objects=created_objects,
    )
    bpy_mod.data.objects = MagicMock(wraps=created_objects)
    bpy_mod.data.objects.__iter__ = lambda self: iter(created_objects)
    bpy_mod.data.objects.__len__ = lambda self: len(created_objects)
    bpy_mod.data.objects.new = MagicMock(side_effect=new_object)

    bpy_mod.context = types.SimpleNamespace(
        view_layer=types.SimpleNamespace(
            objects=types.SimpleNamespace(active=None)
        )
    )
    bpy_mod.ops = types.SimpleNamespace(
        object=types.SimpleNamespace(modifier_apply=MagicMock()),
        export_scene=types.SimpleNamespace(gltf=MagicMock()),
    )

    bmesh_mod.ops = types.SimpleNamespace(recalc_face_normals=MagicMock())
    return bpy_mod, bmesh_mod, created_objects


class TestBlenderGlbHelpers(unittest.TestCase):
    def setUp(self):
        self.bpy_mod, self.bmesh_mod, self.objects = build_fake_blender()
        self._orig_bpy = sys.modules.get("bpy")
        self._orig_bmesh = sys.modules.get("bmesh")
        sys.modules["bpy"] = self.bpy_mod
        sys.modules["bmesh"] = self.bmesh_mod
        if "blender_glb_helpers" in sys.modules:
            self.helpers = importlib.reload(sys.modules["blender_glb_helpers"])
        else:
            self.helpers = importlib.import_module("blender_glb_helpers")

    def tearDown(self):
        if self._orig_bpy is None:
            sys.modules.pop("bpy", None)
        else:
            sys.modules["bpy"] = self._orig_bpy
        if self._orig_bmesh is None:
            sys.modules.pop("bmesh", None)
        else:
            sys.modules["bmesh"] = self._orig_bmesh

    def test_make_mat_opaque_and_emissive_strengths(self):
        visor = self.helpers.make_mat(
            "suit_visor",
            (0.49, 0.96, 1.0, 1.0),
            metallic=0.05,
            roughness=0.12,
            emission=(0.49, 0.96, 1.0, 1.0),
            emission_strength=2.5,
        )
        bsdf = visor.node_tree.nodes["Principled BSDF"]
        self.assertTrue(visor.use_nodes)
        self.assertEqual(bsdf.inputs["Base Color"].default_value, (0.49, 0.96, 1.0, 1.0))
        self.assertEqual(bsdf.inputs["Metallic"].default_value, 0.05)
        self.assertEqual(bsdf.inputs["Roughness"].default_value, 0.12)
        self.assertIsNone(bsdf.inputs["Alpha"].default_value)
        self.assertEqual(visor.blend_method, "OPAQUE")
        self.assertEqual(bsdf.inputs["Emission Color"].default_value, (0.49, 0.96, 1.0, 1.0))
        self.assertEqual(bsdf.inputs["Emission Strength"].default_value, 2.5)

        glow = self.helpers.make_mat(
            "ship_glow",
            (0.49, 0.96, 1.0, 1.0),
            metallic=0.0,
            roughness=0.1,
            emission=(0.49, 0.96, 1.0, 1.0),
            emission_strength=3.0,
        )
        glow_bsdf = glow.node_tree.nodes["Principled BSDF"]
        self.assertEqual(glow_bsdf.inputs["Emission Strength"].default_value, 3.0)

    def test_make_mat_alpha_blending(self):
        canopy = self.helpers.make_mat(
            "ship_canopy",
            (0.38, 0.85, 0.96, 0.24),
            metallic=0.10,
            roughness=0.08,
        )
        bsdf = canopy.node_tree.nodes["Principled BSDF"]
        self.assertEqual(bsdf.inputs["Alpha"].default_value, 0.24)
        self.assertEqual(canopy.blend_method, "BLEND")
        self.assertIsNone(bsdf.inputs["Emission Strength"].default_value)

    def test_finalize_obj_replaces_existing_material_and_applies_bevel_angle(self):
        old_mat = FakeMaterial("old")
        new_mat = FakeMaterial("suit_primary")
        mesh = FakeMesh("torus", poly_count=3, materials=[old_mat])
        obj = FakeObject("torus", mesh)

        result = self.helpers.finalize_obj(
            obj, new_mat, bevel=0.01, subdiv=2, smooth=True, bevel_angle_deg=32
        )

        self.assertIs(result, obj)
        self.assertEqual(obj.data.materials, [new_mat])
        self.assertEqual(len(obj.modifiers), 2)
        bevel_mod, subsurf_mod = obj.modifiers
        self.assertEqual(bevel_mod.type, "BEVEL")
        self.assertEqual(bevel_mod.width, 0.01)
        self.assertEqual(bevel_mod.segments, 2)
        self.assertEqual(bevel_mod.limit_method, "ANGLE")
        self.assertAlmostEqual(bevel_mod.angle_limit, math.radians(32))
        self.assertEqual(subsurf_mod.type, "SUBSURF")
        self.assertEqual(subsurf_mod.levels, 2)
        self.assertEqual(subsurf_mod.render_levels, 2)
        self.assertIs(self.bpy_mod.context.view_layer.objects.active, obj)
        self.assertEqual(self.bpy_mod.ops.object.modifier_apply.call_count, 2)
        self.assertTrue(all(p.use_smooth for p in obj.data.polygons))

    def test_link_and_finalize_forwards_bevel_angle_and_frees_bmesh(self):
        scene = types.SimpleNamespace(
            collection=types.SimpleNamespace(objects=types.SimpleNamespace(link=MagicMock()))
        )
        bm = MagicMock()
        bm.faces = ["f0", "f1"]
        mat = FakeMaterial("ship_hull")

        obj = self.helpers.link_and_finalize(
            scene,
            "ftr_wing_p",
            bm,
            mat,
            bevel=0.04,
            subdiv=1,
            smooth=False,
            bevel_angle_deg=30,
        )

        self.bmesh_mod.ops.recalc_face_normals.assert_called_once_with(bm, faces=bm.faces)
        bm.to_mesh.assert_called_once_with(obj.data)
        bm.free.assert_called_once_with()
        scene.collection.objects.link.assert_called_once_with(obj)
        self.assertEqual(obj.data.materials, [mat])
        self.assertAlmostEqual(obj.modifiers[0].angle_limit, math.radians(30))
        self.assertTrue(all(not p.use_smooth for p in obj.data.polygons))

    def test_export_glb_flags_and_stats(self):
        self.objects.append(FakeObject("m1", FakeMesh("m1", poly_count=12), obj_type="MESH"))
        self.objects.append(FakeObject("m2", FakeMesh("m2", poly_count=8), obj_type="MESH"))
        self.objects.append(FakeObject("cam", None, obj_type="CAMERA"))

        with tempfile.TemporaryDirectory() as tmpdir:
            out_path = os.path.join(tmpdir, "test_out.glb")
            with open(out_path, "wb") as fh:
                fh.write(b"\x00" * 2048)

            stats = self.helpers.export_glb(out_path)

        self.bpy_mod.ops.export_scene.gltf.assert_called_once_with(
            filepath=out_path,
            export_format="GLB",
            export_yup=True,
            export_normals=True,
            export_materials="EXPORT",
            export_apply=True,
        )
        self.assertAlmostEqual(stats["size_kb"], 2.0)
        self.assertEqual(stats["object_count"], 3)
        self.assertEqual(stats["mesh_count"], 2)
        self.assertEqual(stats["poly_count"], 20)


if __name__ == "__main__":
    unittest.main()
