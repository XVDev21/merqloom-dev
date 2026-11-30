"""Render UX-003 fictional products and export the editable tray source and GLB.

Run: blender -b --factory-startup --python scripts/ux003-render.py
The 3D source uses metres. Catalog scenes are proportionally normalized for framing.
"""
from pathlib import Path
import math
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
RENDERS = ROOT / '.cache/ux003/renders'
PROOF = ROOT / 'docs/design/ux003-3d'
RENDERS.mkdir(parents=True, exist_ok=True)
PROOF.mkdir(parents=True, exist_ok=True)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'METRIC'


def material(name, color, roughness=.7, texture=False):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = roughness
    if texture:
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        coords = nodes.new('ShaderNodeTexCoord')
        mapping = nodes.new('ShaderNodeVectorMath')
        mapping.operation = 'MULTIPLY'
        mapping.inputs[1].default_value = (9.0, 9.0, 8.0) if texture == 'fabric' else (2.0, 35.0, 4.0)
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 3.0
        noise.inputs['Detail'].default_value = 2.0
        ramp = nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].position = .18
        ramp.color_ramp.elements[0].color = (*(v * (.72 if texture == 'fabric' else .75) for v in color), 1)
        ramp.color_ramp.elements[1].position = .82
        ramp.color_ramp.elements[1].color = (*(min(1, v * (1.22 if texture == 'fabric' else 1.15)) for v in color), 1)
        links.new(coords.outputs['Generated'], mapping.inputs[0])
        links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
        links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
        links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
        if texture == 'fabric':
            bump = nodes.new('ShaderNodeBump')
            bump.inputs['Strength'].default_value = .16
            bump.inputs['Distance'].default_value = .015
            links.new(noise.outputs['Fac'], bump.inputs['Height'])
            links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def box(name, dimensions, location, mat, bevel=.035):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        modifier = obj.modifiers.new('Soft edges', 'BEVEL')
        modifier.width = bevel
        modifier.segments = 3
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    obj.data.materials.append(mat)
    return obj


def groove(obj, location, radius, depth, axis):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=radius, depth=depth, location=location)
    cutter = bpy.context.object
    cutter.rotation_euler[0 if axis == 'y' else 1] = math.pi / 2
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new('Carved channel', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.object = cutter
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def aim(obj, point):
    obj.rotation_euler = (Vector(point) - obj.location).to_track_quat('-Z', 'Y').to_euler()


def setup(size=2, height=.3, view=(3.4, -5, 4.4)):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 960, 720, 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new('Soft studio')
    scene.world.color = (.22, .22, .22)
    ground = material('Warm backdrop', (.68, .64, .56), .9)
    bpy.ops.mesh.primitive_plane_add(size=size * 20, location=(0, 0, -.002 * size))
    bpy.context.object.name = 'Backdrop'
    bpy.context.object.data.materials.append(ground)
    bpy.ops.object.camera_add(location=tuple(v * size for v in view))
    camera = bpy.context.object
    camera.name = 'Camera'
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = size * 1.62
    aim(camera, (0, 0, height * .35))
    scene.camera = camera
    for name, position, energy, scale in [
        ('Key softbox', (-3.5, -4.0, 6.0), 700, 4.5),
        ('Fill softbox', (4.0, 1.5, 4.0), 330, 5.0),
    ]:
        bpy.ops.object.light_add(type='AREA', location=tuple(v * size for v in position))
        light = bpy.context.object
        light.name = name
        light.data.energy = energy * size * size
        light.data.shape = 'DISK'
        light.data.size = scale * size
        aim(light, (0, 0, height * .3))
    scene.view_settings.view_transform = 'AgX'
    return camera


def render(path):
    bpy.context.scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def round_loop(width, depth, radius, z, steps=6):
    points = []
    for cx, cy, start in [(width-radius,depth-radius,0),(-width+radius,depth-radius,90),
                          (-width+radius,-depth+radius,180),(width-radius,-depth+radius,270)]:
        for n in range(steps + 1):
            angle = math.radians(start + 90 * n / steps)
            points.append((cx + radius * math.cos(angle), cy + radius * math.sin(angle), z))
    return points


def tray_mesh():
    loops = [round_loop(.12,.08,.014,0), round_loop(.12,.08,.014,.025),
             round_loop(.106,.066,.008,.025), round_loop(.106,.066,.008,.006)]
    count = len(loops[0])
    vertices = [v for loop in loops for v in loop]
    faces = []
    for ring in range(3):
        for i in range(count):
            j = (i + 1) % count
            faces.append((ring*count+i, ring*count+j, (ring+1)*count+j, (ring+1)*count+i))
    faces.append(tuple(reversed(range(count))))
    faces.append(tuple(3*count+i for i in range(count)))
    mesh = bpy.data.meshes.new('Desk tray 240 × 160 × 25 mm')
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('Desk Tray', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bevel = obj.modifiers.new('Rounded rim', 'BEVEL')
    bevel.width, bevel.segments = .0016, 3
    bpy.ops.object.modifier_apply(modifier=bevel.name)
    return obj


def main():
    for kind in ('cable-keeper', 'felt-desk-mat', 'pen-rest', 'monitor-riser'):
        reset()
        ash = material('Natural ash', (.48,.32,.17), texture=True)
        walnut = material('Walnut finish birch', (.18,.078,.035), texture=True)
        felt = material('Charcoal felt', (.075,.085,.082), .96, texture='fabric')
        if kind == 'cable-keeper':
            obj = box('Ash cable keeper', (2,.56,.3), (0,0,.15), ash)
            for x in (-.57,0,.57): groove(obj, (x,0,.29), .10, .8, 'y')
            height = .3
        elif kind == 'felt-desk-mat':
            box('Charcoal felt mat', (2,1,.01), (0,0,.005), felt, bevel=.004)
            height = .01
        elif kind == 'pen-rest':
            obj = box('Walnut finish pen rest', (2,.356,.189), (0,0,.0945), walnut, bevel=.025)
            groove(obj, (0,0,.185), .085, 2.2, 'x')
            height = .189
        else:
            box('Birch riser top', (2,.88,.07), (0,0,.325), ash, bevel=.025)
            for x in (-.84,.84): box('Birch riser support', (.12,.79,.29), (x,0,.145), ash, bevel=.02)
            height = .36
        setup(height=height)
        render(RENDERS / f'{kind}.png')

    reset()
    natural = material('Natural birch', (.50,.33,.17), .72)
    walnut = material('Walnut finish', (.18,.078,.035), .72)
    tray = tray_mesh()
    tray.data.materials.append(natural)
    tray.data.materials.append(walnut)
    camera = setup(size=.24, height=.025)
    bpy.ops.object.select_all(action='DESELECT')
    tray.select_set(True)
    bpy.context.view_layer.objects.active = tray
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(PROOF / 'desk-tray.blend'))
    bpy.ops.export_scene.gltf(filepath=str(PROOF / 'desk-tray.glb'), export_format='GLB', use_selection=True)
    for finish, index in [('natural',0),('walnut',1)]:
        for polygon in tray.data.polygons: polygon.material_index = index
        for angle, position in [('angle',(3.4,-5,4.4)),('side',(5,-3,2.2))]:
            camera.location = tuple(v * .24 for v in position)
            aim(camera, (0,0,.008))
            render(RENDERS / f'tray-{finish}-{angle}.png')
    print('UX003_RENDER_COMPLETE')


main()
