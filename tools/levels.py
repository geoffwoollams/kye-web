#!/usr/bin/env python3
# Turns the level list of Kye for Unity (Assets/Scripts/Levels.cs) into the files the web game uses.
# Usage: tools/levels.py KYE_UNITY_FOLDER
#
# src/data/levels.txt   every level, in order: the line "=key", name, hint, message, then 20 rows
# server/api/lib/levels.php   the keys the server accepts
import base64, pathlib, re, sys

here = pathlib.Path(__file__).resolve().parent.parent
source = pathlib.Path(sys.argv[1], 'Assets/Scripts/Levels.cs').read_text('utf-8-sig')
STR = r'"((?:[^"\\]|\\.)*)"'
unescape = lambda s: re.sub(r'\\(.)', r'\1', s)

keys, text = [], []
for line in source.split('\n'):  # not splitlines: a hint holds one of the rarer line separators
    m = re.match(r'\s*new Level\(' + ', '.join([STR] * 4) + r'\)', line)
    if not m:
        continue
    key, title, hint, data = map(unescape, m.groups())
    raw = base64.b64decode(data)
    try:
        raw = raw.decode('utf-8')
    except UnicodeDecodeError:  # older levels keep their accents in the Windows character set
        raw = raw.decode('cp1252')
    lines = re.split('\r\n|\r|\n', raw)
    name, hint, message = (s.strip() for s in lines[:3])
    assert name == title, key
    # Only the first 30 characters of a row are ever read. A missing one is an empty cell.
    rows = [(lines[3 + y] if 3 + y < len(lines) else '')[:30].ljust(30) for y in range(20)]
    if key == 'first':  # here the diamond is at the bottom, below Kye, and the way there leads past the stickers
        x = rows[1].index('K')
        rows[1] = rows[1].replace('*', ' ')
        rows[18] = rows[18][:x] + '*' + rows[18][x + 1:]
    keys.append(key)
    text.append('\n'.join(['=' + key, name, hint, message] + rows))
assert len(set(keys)) == len(keys)

(here / 'src/data/levels.txt').write_text('\n'.join(text) + '\n', 'utf-8')
q = lambda s: "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"
(here / 'server/api/lib/levels.php').write_text(
    '<?php\n// Made by tools/levels.py. The order is the order of the game.\nreturn [\n'
    + ''.join(f'    {q(k)},\n' for k in keys) + '];\n', 'utf-8')
print(len(keys), 'levels')
