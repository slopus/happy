#!/usr/bin/env python3
"""Writes the composer's emoji (app/src/main/assets/emoji/emoji.txt) from
Unicode's emoji-test.txt: python3 generate.py <emoji-test.txt>.

One line a category, its emoji in Unicode's order separated by spaces.
Skin tones are left out; what the phone's font lacks is dropped when read.
"""
import pathlib, re, sys

CATEGORIES = [
    ("people", ("Smileys & Emotion", "People & Body")),
    ("nature", ("Animals & Nature",)),
    ("food", ("Food & Drink",)),
    ("travel", ("Travel & Places",)),
    ("activities", ("Activities",)),
    ("objects", ("Objects",)),
    ("symbols", ("Symbols",)),
    ("flags", ("Flags",)),
]
TONES = range(0x1F3FB, 0x1F400)

groups, group = {}, None
for line in pathlib.Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
    if line.startswith("# group: "):
        group = line[len("# group: "):]
    match = re.match(r"([0-9A-F ]+?)\s*; fully-qualified", line)
    if match:
        points = [int(p, 16) for p in match.group(1).split()]
        if not any(p in TONES for p in points):
            groups.setdefault(group, []).append("".join(map(chr, points)))
out = pathlib.Path(__file__).resolve().parents[2] / "app/src/main/assets/emoji/emoji.txt"
out.write_text("".join(f"{name} {' '.join(e for g in names for e in groups[g])}\n" for name, names in CATEGORIES), encoding="utf-8")
