#!/usr/bin/env python3
# Takes the game's pictures from Kye for Unity and adds those of the items it doesn't have: src/assets/sprites.png, and which
# picture each item shows (src/view/pictures.js).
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

# The pictures of the items that only this game has: cells 145 to 150.
INKS = {'k': (0, 0, 0), 'o': (255, 215, 0), 'g': (192, 192, 192), 'y': (255, 255, 0), 'G': (0, 255, 0)}
OWN = '''
................ gggggggggggggggg kkkkkkkkkkkkkkkk kkkkkkkkkkkkkkkk kkkkkk....kkkkkk kkkkkk....kkkkkk
................ gggggggggggggggg kggggggggggggggk kggggggggggggggk kyyyyk....kyyyyk kGGGGk....kGGGGk
................ ggkkkkkkkkkkkkgg kggggggggggggggk kggggggggggggggk kyyyyk....kyyyyk kGGGGk....kGGGGk
...kkk.......... ggkooooooooookgg kkkkkkkkkkkkkkkk kkkkkkkkkkkkkkkk kyykkk....kkkyyk kGGkkk....kkkGGk
..koook......... ggkooookkooookgg .kggk.kggk.kggk. .kkkk.kkkk.kkkk. kyyk........kyyk kGGk........kGGk
.koooookkkkkkkk. ggkoookkkkoookgg kkkkkkkkkkkkkkkk ................ kkkk........kkkk kkkk........kkkk
koookooooooooook ggkoookkkkoookgg kggggggggggggggk ................ ................ ................
kook.koooooooook ggkooookkooookgg kggggggggggggggk ................ ................ ................
koookookkkookook ggkooookkooookgg kkkkkkkkkkkkkkkk ................ ................ ................
.koooook.kookook ggkoookkkkoookgg .kggk.kggk.kggk. ................ ................ ................
..koook...kk.kk. ggkoookkkkoookgg kkkkkkkkkkkkkkkk ................ kkkk........kkkk kkkk........kkkk
...kkk.......... ggkooooooooookgg kggggggggggggggk ................ kyyk........kyyk kGGk........kGGk
................ ggkooooooooookgg kggggggggggggggk ................ kyykkk....kkkyyk kGGkkk....kkkGGk
................ ggkkkkkkkkkkkkgg kkkkkkkkkkkkkkkk ................ kyyyyk....kyyyyk kGGGGk....kGGGGk
................ gggggggggggggggg .kggk.kggk.kggk. ................ kyyyyk....kyyyyk kGGGGk....kGGGGk
................ gggggggggggggggg .kkkk.kkkk.kkkk. ................ kkkkkk....kkkkkk kkkkkk....kkkkkk
'''.split()
for n in range(6):
    for y in range(16):
        for x, ink in enumerate(OWN[y * 6 + n]):
            if ink != '.': image.putpixel(((n + 1) * 16 + x, 18 * 16 + y), INKS[ink] + (255,))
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
        if script == 'RotateEvery':
            entry['turn'] = [float(field('Timer')), float(field('RotateAmount'))]
            entry['axis'] = 'x' if field('RotateX') == '1' else 'y' if field('RotateY') == '1' else 'random' if field('RandomiseDirection') == '1' else 'z'
    # Doors are drawn turned; the other items that are have it in the rules.
    angle = re.search(r'm_LocalEulerAnglesHint: \{x: 0, y: 0, z: (-?\d+)\}', text.split('--- !u!4 ')[1])
    if 'door' in prefab.name and angle[1] != '0': entry['rot'] = int(angle[1])
    table[prefab.stem.lower().replace('blockround', 'blockrocky')] = entry

table = dict(sorted({**table, 'key': {'cells': [145]}, 'lock': {'cells': [146]}, 'gate': {'cells': [147, 148]}, 'plate': {'cells': [149, 150]}}.items()))

(here / 'src/view/pictures.js').write_text(
    '// Made by tools/pictures.py. cells: number in the sheet, eight to a row.\nexport const PICTURES = {\n'
    + ''.join(f'  {k}: {json.dumps(v)},\n' for k, v in table.items()) + '};\n')
print(len(table), 'items')
