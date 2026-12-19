#!/usr/bin/env python3
"""Rewrite a lossless-compressed Fujifilm RAF as an uncompressed RAF (pass-through test).

Usage: python3 -I raf_to_uncompressed.py IN.RAF OUT.RAF [--mn1025 HEX8]

What changes (everything else is copied byte for byte):
  * CFA strip: decoded with LibRaw (rawpy) and written as raw little-endian uint16,
    raw_height x raw_width, exactly like a camera-made uncompressed RAF.
  * header 0x68 (CFA length) and 0x70 (CFA length copy) -> new length
  * header 0x6C (compression indicator, 2 = lossless) -> 0
  * CFA sub-IFD tag 0xF008 (strip byte count) -> new byte count
  * meta tag 0xC000, byte +1396 (1 in lossless files, 0 in uncompressed) -> 0
  * optional: MakerNote tag 0x1025 value replaced (it differed between the samples)
"""
import struct
import sys

import numpy as np
import rawpy

RAFDATA_FLAG_OFFSET = 1396


def find_meta_tag(d, meta_off, tag):
    n = struct.unpack(">I", d[meta_off:meta_off + 4])[0]
    p = meta_off + 4
    for _ in range(n):
        t, s = struct.unpack(">HH", d[p:p + 4])
        if t == tag:
            return p + 4, s
        p += 4 + s
    raise KeyError(hex(tag))


def find_cfa_subifd_entry(d, cfa_off, tag):
    first = struct.unpack("<I", d[cfa_off + 4:cfa_off + 8])[0]
    p = cfa_off + first
    n = struct.unpack("<H", d[p:p + 2])[0]
    for i in range(n):
        t, ty, c, v = struct.unpack("<HHII", d[p + 2 + 12 * i:p + 14 + 12 * i])
        if t == 0xF000:
            sp = cfa_off + v
            m = struct.unpack("<H", d[sp:sp + 2])[0]
            for k in range(m):
                e = sp + 2 + 12 * k
                if struct.unpack("<H", d[e:e + 2])[0] == tag:
                    return e
    raise KeyError(hex(tag))


def find_makernote_entry(d, jpeg_off, jpeg_len, tag):
    i = d.find(b"FUJIFILM\x0c", jpeg_off, jpeg_off + min(jpeg_len, 0x20000))
    if i < 0:
        raise KeyError("MakerNote")
    p = i + struct.unpack("<I", d[i + 8:i + 12])[0]
    n = struct.unpack("<H", d[p:p + 2])[0]
    for k in range(n):
        e = p + 2 + 12 * k
        if struct.unpack("<H", d[e:e + 2])[0] == tag:
            return e
    raise KeyError(hex(tag))


def main():
    src, dst = sys.argv[1], sys.argv[2]
    mn1025 = None
    if "--mn1025" in sys.argv:
        mn1025 = bytes.fromhex(sys.argv[sys.argv.index("--mn1025") + 1])

    d = bytearray(open(src, "rb").read())
    if d[:16] != b"FUJIFILMCCD-RAW ":
        sys.exit("not a RAF")
    jpeg_off, jpeg_len, meta_off, meta_len, cfa_off, cfa_len = struct.unpack(">6I", d[0x54:0x6C])
    comp = struct.unpack(">I", d[0x6C:0x70])[0]
    if comp == 0:
        sys.exit("already uncompressed (header 0x6C == 0)")
    strip_off = struct.unpack("<I", d[find_cfa_subifd_entry(d, cfa_off, 0xF007) + 8:][:4])[0]
    if cfa_off + cfa_len != len(d):
        sys.exit("unexpected layout: CFA section is not the last block")

    raw = rawpy.imread(src).raw_image.astype("<u2", copy=True)
    h, w = raw.shape
    strip = raw.tobytes()

    out = bytearray(d[:cfa_off + strip_off])  # header + JPEG + meta + CFA header, untouched
    out += strip
    new_cfa_len = strip_off + len(strip)

    struct.pack_into(">I", out, 0x68, new_cfa_len)
    struct.pack_into(">I", out, 0x6C, 0)
    struct.pack_into(">I", out, 0x70, new_cfa_len)
    e = find_cfa_subifd_entry(out, cfa_off, 0xF008)
    struct.pack_into("<I", out, e + 8, len(strip))
    c0, c0len = find_meta_tag(out, meta_off, 0xC000)
    print(f"0xC000[+{RAFDATA_FLAG_OFFSET}] was {out[c0 + RAFDATA_FLAG_OFFSET]}")
    out[c0 + RAFDATA_FLAG_OFFSET] = 0
    if mn1025 is not None:
        e = find_makernote_entry(out, jpeg_off, jpeg_len, 0x1025)
        print(f"MakerNote 0x1025 {bytes(out[e + 8:e + 12]).hex()} -> {mn1025.hex()}")
        out[e + 8:e + 12] = mn1025

    open(dst, "wb").write(out)
    print(f"{src}: {len(d):,} bytes (header 0x6C={comp}) -> {dst}: {len(out):,} bytes, strip {w}x{h}x16bit")


if __name__ == "__main__":
    main()
