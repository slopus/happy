#!/usr/bin/env python3
"""Writes Harness/model-fixture.glb: a small glTF 2.0 scene the model viewer's
harness opens (`-screen cluster -messaging -open channel:deck`).

Three nodes, each exercising a part of the reader: a teal metallic torus knot
(normals stated, 32-bit indices), a cube with an embedded checker picture
(texture coordinates, 16-bit indices, a TRS transform), and an orange sphere
with no normals, which the reader works out. Deterministic: the same bytes
every run. Pure Python, no dependencies.
"""

import json
import math
import struct
import sys
import zlib
from pathlib import Path


def png(width, height, pixel):
    rows = b"".join(b"\x00" + b"".join(bytes(pixel(x, y)) for x in range(width)) for y in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


def torus_knot(p=2, q=3, radius=0.62, tube=0.17, segments=180, sides=14):
    def point(t):
        r = radius * (2 + math.cos(q * t)) / 3
        return (r * math.cos(p * t), r * math.sin(p * t), radius * math.sin(q * t) / 3)

    positions, normals, indices = [], [], []
    for i in range(segments):
        t = i / segments * 2 * math.pi
        a, b = point(t), point(t + 0.01)
        tangent = [b[k] - a[k] for k in range(3)]
        n = [a[k] + b[k] for k in range(3)]
        binormal = [tangent[1] * n[2] - tangent[2] * n[1], tangent[2] * n[0] - tangent[0] * n[2], tangent[0] * n[1] - tangent[1] * n[0]]
        normal = [binormal[1] * tangent[2] - binormal[2] * tangent[1], binormal[2] * tangent[0] - binormal[0] * tangent[2], binormal[0] * tangent[1] - binormal[1] * tangent[0]]
        bl = math.sqrt(sum(v * v for v in binormal)) or 1
        nl = math.sqrt(sum(v * v for v in normal)) or 1
        binormal = [v / bl for v in binormal]
        normal = [v / nl for v in normal]
        for j in range(sides):
            angle = j / sides * 2 * math.pi
            cx, cy = -tube * math.cos(angle), tube * math.sin(angle)
            direction = [cx * normal[k] + cy * binormal[k] for k in range(3)]
            positions += [a[k] + direction[k] for k in range(3)]
            length = math.sqrt(sum(v * v for v in direction)) or 1
            normals += [v / length for v in direction]
    for i in range(segments):
        for j in range(sides):
            a = i * sides + j
            b = ((i + 1) % segments) * sides + j
            c = ((i + 1) % segments) * sides + (j + 1) % sides
            d = i * sides + (j + 1) % sides
            indices += [a, b, d, b, c, d]
    return positions, normals, indices


def cube():
    positions, uvs, indices = [], [], []
    faces = [((1, 0, 0), (0, 0, -1), (0, 1, 0)), ((-1, 0, 0), (0, 0, 1), (0, 1, 0)), ((0, 1, 0), (1, 0, 0), (0, 0, -1)),
             ((0, -1, 0), (1, 0, 0), (0, 0, 1)), ((0, 0, 1), (1, 0, 0), (0, 1, 0)), ((0, 0, -1), (-1, 0, 0), (0, 1, 0))]
    normals = []
    for normal, u, v in faces:
        base = len(positions) // 3
        for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            positions += [0.5 * (normal[k] + su * u[k] + sv * v[k]) for k in range(3)]
            normals += list(normal)
            uvs += [(su + 1) / 2, 1 - (sv + 1) / 2]
        indices += [base, base + 1, base + 2, base, base + 2, base + 3]
    return positions, normals, uvs, indices


def sphere(rings=18, segments=28):
    positions, indices = [], []
    for r in range(rings + 1):
        phi = r / rings * math.pi
        for s in range(segments + 1):
            theta = s / segments * 2 * math.pi
            positions += [math.sin(phi) * math.cos(theta) * 0.42, math.cos(phi) * 0.42, math.sin(phi) * math.sin(theta) * 0.42]
    for r in range(rings):
        for s in range(segments):
            a = r * (segments + 1) + s
            b = a + segments + 1
            indices += [a, b, a + 1, b, b + 1, a + 1]
    return positions, indices


def main(out):
    blob = bytearray()
    views, accessors = [], []

    def add(data, target=None):
        while len(blob) % 4:
            blob.append(0)
        view = {"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)}
        if target:
            view["target"] = target
        blob.extend(data)
        views.append(view)
        return len(views) - 1

    def floats(values, kind, bounds=False):
        view = add(struct.pack("<%df" % len(values), *values), 34962)
        width = {"VEC2": 2, "VEC3": 3}[kind]
        accessor = {"bufferView": view, "componentType": 5126, "count": len(values) // width, "type": kind}
        if bounds:
            accessor["min"] = [min(values[k::width]) for k in range(width)]
            accessor["max"] = [max(values[k::width]) for k in range(width)]
        accessors.append(accessor)
        return len(accessors) - 1

    def ints(values, wide):
        view = add(struct.pack("<%d%s" % (len(values), "I" if wide else "H"), *values), 34963)
        accessors.append({"bufferView": view, "componentType": 5125 if wide else 5123, "count": len(values), "type": "SCALAR"})
        return len(accessors) - 1

    kp, kn, ki = torus_knot()
    cp, cn, cu, ci = cube()
    sp, si = sphere()
    checker = png(64, 64, lambda x, y: (250, 250, 245) if (x // 8 + y // 8) % 2 == 0 else (43, 172, 204))
    picture = add(checker)
    meshes = [
        {"name": "Knot", "primitives": [{"attributes": {"POSITION": floats(kp, "VEC3", True), "NORMAL": floats(kn, "VEC3")}, "indices": ints(ki, True), "material": 0}]},
        {"name": "Cube", "primitives": [{"attributes": {"POSITION": floats(cp, "VEC3", True), "NORMAL": floats(cn, "VEC3"), "TEXCOORD_0": floats(cu, "VEC2")},
                                        "indices": ints(ci, False), "material": 1}]},
        {"name": "Ball", "primitives": [{"attributes": {"POSITION": floats(sp, "VEC3", True)}, "indices": ints(si, False), "material": 2}]},
    ]
    document = {
        "asset": {"version": "2.0", "generator": "happy-ios scripts/generate-model-fixture.py"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [
            {"name": "Desk", "children": [1, 2, 3]},
            {"name": "Knot", "mesh": 0, "translation": [0, 0.75, 0]},
            {"name": "Cube", "mesh": 1, "translation": [-1.15, 0.5, 0.3], "rotation": [0, 0.3826834, 0, 0.9238795]},
            {"name": "Ball", "mesh": 2, "translation": [1.15, 0.42, 0.2]},
        ],
        "meshes": meshes,
        "materials": [
            {"name": "Teal", "pbrMetallicRoughness": {"baseColorFactor": [0.17, 0.67, 0.8, 1], "metallicFactor": 0.6, "roughnessFactor": 0.3}},
            {"name": "Checker", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 0.7}},
            {"name": "Orange", "pbrMetallicRoughness": {"baseColorFactor": [0.95, 0.45, 0.15, 1], "metallicFactor": 0, "roughnessFactor": 0.55}},
        ],
        "textures": [{"source": 0}],
        "images": [{"bufferView": picture, "mimeType": "image/png"}],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    while len(blob) % 4:
        blob.append(0)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    Path(out).write_bytes(struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "Harness" / "model-fixture.glb")
