#!/usr/bin/env python3
# Takes the game's pictures from Kye for Unity: src/assets/sprites.png, and which picture each item shows (src/view/pictures.js).
# Usage: tools/pictures.py KYE_UNITY_FOLDER          (needs Pillow)
import json, pathlib, re, sys
from PIL import Image

here = pathlib.Path(__file__).resolve().parent.parent
assets = pathlib.Path(sys.argv[1], 'Assets')
guid = lambda p: re.search(r'guid: (\w+)', p.read_text(errors='replace'))[1]
scripts = {guid(p): p.name[:-8] for p in (assets / 'Scripts').glob('*.cs.meta')}
meta = (assets / 'Sprites/orig.png.meta').read_text()
sheet, sploder = guid(assets / 'Sprites/orig.png.meta'), guid(assets / 'Sprites/sploder.png.meta')

image = Image.open(assets / 'Sprites/orig.png').convert('RGBA')
FREE = (5, 0)  # an empty cell of the sheet, for the sploder
box = (FREE[0] * 16, FREE[1] * 16, FREE[0] * 16 + 16, FREE[1] * 16 + 16)
image.paste(Image.open(assets / 'Sprites/sploder.png').convert('RGBA'), box)
image.save(here / 'src/assets/sprites.png', optimize=True)

names = dict(re.findall(r'^      (\w+): (-?\d+)$', meta[meta.index('nameFileIdTable:'):], re.M))
cells = {}
for name, x, y in re.findall(r'name: (\S+)\n\s+rect:\n\s+serializedVersion: \d+\n\s+x: (\d+)\n\s+y: (\d+)', meta):
    cells[names[name]] = int(x) // 16 + (image.height - 16 - int(y)) // 16 * 8

def picture(ref):
    ident, owner = re.search(r'fileID: (-?\d+), guid: (\w+)', ref).groups()
    if owner == sploder: return FREE[0] + FREE[1] * 8
    assert owner == sheet, ref
    return cells[ident]

table = {}
for prefab in sorted((assets / 'Prefabs/Items').glob('*.prefab')):
    text = re.sub(r',\n\s+type:', ', type:', prefab.read_text())
    entry = {}
    for block in re.split(r'^--- ', text, flags=re.M):
        script = re.search(r'm_Script: \{.*guid: (\w+)', block)
        script = scripts.get(script[1]) if script and 'm_Enabled: 1' in block else None
        field = lambda n: (re.search(rf'^  {n}: (.*)$', block, re.M) or [0, '0'])[1]
        if 'SpriteRenderer:' in block and 'm_Enabled: 1' in block:
            ref = field('m_Sprite')
            if sheet in ref or sploder in ref:
                entry.setdefault('cells', [picture(ref)])
            if field('m_SortingOrder') == '2': entry['above'] = True
        if script in ('SpriteLoop', 'Blackhole'):
            entry['cells'] = [picture(r) for r in re.findall(r'^  - (.*)$', block, re.M)]
            if script == 'SpriteLoop': entry['delay'] = float(field('Delay'))
        if script == 'SmoothMover': entry['smooth'] = True
        if script == 'RotateEvery':
            entry['turn'] = [float(field('Timer')), float(field('RotateAmount'))]
            entry['axis'] = 'x' if field('RotateX') == '1' else 'y' if field('RotateY') == '1' else 'random' if field('RandomiseDirection') == '1' else 'z'
    # Doors are drawn turned; the other items that are have it in the rules.
    angle = re.search(r'm_LocalEulerAnglesHint: \{x: 0, y: 0, z: (-?\d+)\}', text.split('--- !u!4 ')[1])
    if 'door' in prefab.name and angle[1] != '0': entry['rot'] = int(angle[1])
    table[prefab.stem.lower().replace('blockround', 'blockrocky')] = entry

(here / 'src/view/pictures.js').write_text(
    '// Made by tools/pictures.py. cells: number in the sheet, eight to a row.\nexport const PICTURES = {\n'
    + ''.join(f'  {k}: {json.dumps(v)},\n' for k, v in table.items()) + '};\n')
print(len(table), 'items')
