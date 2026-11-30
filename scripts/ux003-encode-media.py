"""Encode Blender renders as WebP and add the two finish variants to the tray GLB."""
from copy import deepcopy
from pathlib import Path
import json
import struct
from PIL import Image

root = Path(__file__).resolve().parents[1]
renders = root / '.cache/ux003/renders'
catalog = root / 'apps/storefront/public/catalog'
proof = root / 'docs/design/ux003-3d'
for name in ('cable-keeper', 'felt-desk-mat', 'pen-rest', 'monitor-riser'):
    Image.open(renders / f'{name}.png').convert('RGB').save(catalog / f'{name}.webp', 'WEBP', quality=82, method=6)
for finish in ('natural', 'walnut'):
    for angle in ('angle', 'side'):
        name = f'tray-{finish}-{angle}'
        Image.open(renders / f'{name}.png').convert('RGB').save(proof / f'{name}.webp', 'WEBP', quality=82, method=6)

path = proof / 'desk-tray.glb'
raw = path.read_bytes()
magic, version, length = struct.unpack_from('<4sII', raw)
json_size, chunk_type = struct.unpack_from('<I4s', raw, 12)
if (magic, version, length, chunk_type) != (b'glTF', 2, len(raw), b'JSON'):
    raise ValueError('Expected an unmodified Blender glTF 2.0 binary')
doc = json.loads(raw[20:20 + json_size])
if len(doc.get('materials', [])) != 1:
    raise ValueError('Expected one Blender-exported Natural material')
walnut = deepcopy(doc['materials'][0])
walnut['name'] = 'Walnut finish'
walnut['pbrMetallicRoughness']['baseColorFactor'] = [.18, .078, .035, 1]
doc['materials'].append(walnut)
doc.setdefault('extensionsUsed', []).append('KHR_materials_variants')
doc.setdefault('extensions', {})['KHR_materials_variants'] = {'variants': [{'name':'Natural'}, {'name':'Walnut'}]}
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        natural = primitive['material']
        primitive.setdefault('extensions', {})['KHR_materials_variants'] = {'mappings': [
            {'material':natural, 'variants':[0]}, {'material':1, 'variants':[1]},
        ]}
encoded = json.dumps(doc, separators=(',', ':')).encode('utf8')
encoded += b' ' * (-len(encoded) % 4)
remaining = raw[20 + json_size:]
output = struct.pack('<4sII', b'glTF', 2, 20 + len(encoded) + len(remaining))
output += struct.pack('<I4s', len(encoded), b'JSON') + encoded + remaining
path.write_bytes(output)
for path in sorted([*catalog.glob('*.webp'), *proof.glob('*.webp'), proof / 'desk-tray.glb']):
    print(path.relative_to(root), path.stat().st_size)
