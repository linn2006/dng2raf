#!/usr/bin/env python3
"""Build a RAF whose sensor data is replaced by Lightroom's denoised result.

Usage: python3 -I raf_inject_denoise.py UNCOMPRESSED.RAF LR_ENHANCED.DNG OUT.RAF CURVE_SHAPE.npy

UNCOMPRESSED.RAF : the original shot as an uncompressed RAF (camera-made, or from raf_to_uncompressed.py)
LR_ENHANCED.DNG  : Lightroom Denoise DNG of the same shot. Its private block holds the denoised
                   6240x4160 camera-RGB image (JPEG XL, ~gamma 2.8 encoded).
CURVE_SHAPE      : common curve shape g(y) (knots, values). Per image and per colour, DN = offset + scale*g(y)
                   is calibrated against the original mosaic that the DNG itself carries (12x12 block means).
Only the active area is replaced; optical-black margins, clipped highlights and all metadata stay original.
"""
import io
import struct
import sys

import numpy as np
import tifffile


def denoised_rgb(dng_path):
    t = tifffile.TiffFile(dng_path)
    tags = t.pages[0].tags
    off, ln = tags[52541].value, tags[52542].value  # Adobe private: offset / length of the block
    with open(dng_path, "rb") as f:
        f.seek(off)
        blk = f.read(ln)
    i = blk.find(b"II*\0")
    rgb = tifffile.TiffFile(io.BytesIO(blk[i:])).pages[0].asarray()
    cfa_page = t.series[1].pages[0]
    pat = np.frombuffer(cfa_page.tags[33422].value, np.uint8).reshape(6, 6)
    mosaic = t.series[1].asarray()
    return rgb, pat, mosaic


def main():
    raf_in, dng, raf_out, shp = sys.argv[1:5]
    K, G = np.load(shp)
    d = bytearray(open(raf_in, "rb").read())
    if struct.unpack(">I", d[0x6C:0x70])[0] != 0:
        sys.exit("input RAF must be uncompressed")
    cfa_off = struct.unpack(">I", d[0x64:0x68])[0]
    meta_off = struct.unpack(">I", d[0x5C:0x60])[0]
    # geometry from the RAF meta container
    n = struct.unpack(">I", d[meta_off:meta_off + 4])[0]
    p, tags = meta_off + 4, {}
    for _ in range(n):
        t, s = struct.unpack(">HH", d[p:p + 4])
        tags[t] = bytes(d[p + 4:p + 4 + s])
        p += 4 + s
    H, W = struct.unpack(">HH", tags[0x100])
    top, left = struct.unpack(">HH", tags[0x110])
    ch, cw = struct.unpack(">HH", tags[0x111])
    strip = cfa_off + 2048
    raw = np.frombuffer(d, "<u2", H * W, strip).reshape(H, W).copy()

    rgb, pat, mosaic = denoised_rgb(dng)
    assert rgb.shape[:2] == (ch, cw), (rgb.shape, ch, cw)
    col = np.tile(pat, (ch // 6 + 1, cw // 6 + 1))[:ch, :cw]
    y = np.take_along_axis(rgb, col[..., None].astype(np.intp), 2)[..., 0] / 65535.0
    orig = raw[top:top + ch, left:left + cw]
    if not np.array_equal(orig, mosaic):
        sys.exit("the DNG was not made from this RAF (mosaic data differ)")
    B = 12
    hb, wb = ch // B, cw // B
    def bmean(a, m=None):
        a = a[:hb * B, :wb * B]
        if m is None:
            return a.reshape(hb, B, wb, B).mean((1, 3)).ravel()
        m = m[:hb * B, :wb * B]
        return (a * m).reshape(hb, B, wb, B).sum((1, 3)).ravel() / m.reshape(hb, B, wb, B).sum((1, 3)).ravel()
    of = orig.astype(np.float64)
    T = np.stack([bmean(of, col == c) for c in range(3)], -1)
    ok = T.max(1) < 14000
    new = np.empty((ch, cw))
    for c in range(3):
        g = np.interp(rgb[..., c] / 65535.0, K, G)
        Gb = bmean(g)
        (a, b), *_ = np.linalg.lstsq(np.stack([np.ones(ok.sum()), Gb[ok]], 1), T[ok, c], rcond=None)
        print(f"  {'RGB'[c]}: offset {a:.1f} scale {b:.1f}")
        m = col == c
        new[m] = a + b * np.interp(y[m], K, G)
    clipped = orig >= 16000                       # keep sensor clipping exactly as shot
    new = np.where(clipped, orig, np.clip(np.rint(new), 0, 16383)).astype("<u2")
    raw[top:top + ch, left:left + cw] = new
    d[strip:strip + H * W * 2] = raw.tobytes()
    open(raf_out, "wb").write(d)
    print(f"replaced {ch}x{cw} at ({top},{left}); kept {clipped.sum():,} clipped px -> {raf_out}")


if __name__ == "__main__":
    main()
