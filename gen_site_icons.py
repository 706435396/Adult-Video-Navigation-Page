# -*- coding: utf-8 -*-
"""生成站点 apple-touch-icon.png（仅用 Python 标准库，蓝紫渐变圆角 + 白色 N）。"""
import os
import struct
import zlib

BASE = os.path.dirname(os.path.abspath(__file__))


def chunk(typ, data):
    return struct.pack('>I', len(data)) + typ + data + struct.pack('>I', zlib.crc32(typ + data) & 0xffffffff)


def make(size, path):
    raw = bytearray()
    cx = cy = (size - 1) / 2.0
    radius = size * 0.22
    for y in range(size):
        raw.append(0)  # filter: none
        for x in range(size):
            dx = max(abs(x - cx) - (cx - radius), 0)
            dy = max(abs(y - cy) - (cy - radius), 0)
            if dx * dx + dy * dy > radius * radius:
                raw += bytes((0, 0, 0, 0))
                continue
            t = (x + y) / (2.0 * (size - 1))
            r = int(72 + 58 * (1 - t))
            g = int(108 + 34 * t)
            b = int(238 - 12 * t)
            # 简易白色 N：左竖、右竖、对角线
            nx, ny = (x - cx) / size, (y - cy) / size
            if (-0.24 <= nx <= -0.13 or 0.13 <= nx <= 0.24) and -0.25 <= ny <= 0.25:
                r = g = b = 255
            if abs(nx - ny) <= 0.035 and -0.25 <= ny <= 0.25:
                r = g = b = 255
            raw += bytes((r, g, b, 255))
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


if __name__ == '__main__':
    out = os.path.join(BASE, 'apple-touch-icon.png')
    make(180, out)
    print('generated', out)
