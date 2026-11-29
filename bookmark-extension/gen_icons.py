"""生成扩展图标（仅用标准库，生成蓝紫渐变 + 白色书签 PNG）。"""
import struct, zlib, os

def chunk(typ, data):
    return struct.pack('>I', len(data)) + typ + data + struct.pack('>I', zlib.crc32(typ + data) & 0xffffffff)

def make(size, path):
    raw = bytearray()
    cx = cy = (size - 1) / 2.0
    radius = size * 0.22
    for y in range(size):
        raw.append(0)  # filter: none
        for x in range(size):
            # 圆角矩形边界判断
            dx = max(abs(x - cx) - (cx - radius), 0)
            dy = max(abs(y - cy) - (cy - radius), 0)
            outside = dx * dx + dy * dy > radius * radius
            if outside:
                raw += bytes((0, 0, 0, 0))
                continue
            t = (x + y) / (2.0 * (size - 1))
            r = int(72 + 58 * (1 - t))
            g = int(108 + 34 * t)
            b = int(238 - 12 * t)
            nx = (x - cx) / size
            ny = (y - cy) / size
            # 书签主体
            if -0.17 <= nx <= 0.17 and -0.26 <= ny <= 0.10:
                r = g = b = 255
            # 书签下方尖角
            if 0.10 < ny <= 0.29:
                w = 0.17 * (1 - (ny - 0.10) / 0.19)
                if abs(nx) <= w:
                    r = g = b = 255
            raw += bytes((r, g, b, 255))
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)

base = os.path.dirname(os.path.abspath(__file__))
icons = os.path.join(base, 'icons')
os.makedirs(icons, exist_ok=True)
for s in (16, 48, 128):
    make(s, os.path.join(icons, 'icon%d.png' % s))
    print('generated icon%d.png' % s)
