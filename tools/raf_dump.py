#!/usr/bin/env python3
"""RAF (Fujifilm raw) structure dumper.

Usage: python3 -I raf_dump.py FILE.RAF [FILE2.RAF ...]

Prints:
  1. The fixed RAF header (magic, version, camera ID, model, section offsets)
  2. The "meta" container (big-endian tag list: raw size, crop, X-Trans layout, WB ...)
  3. The CFA section (TIFF-like IFD with 0xF0xx tags: width, height, bps, strip offset ...)
  4. Embedded JPEG / EXIF location (where the Fujifilm MakerNote lives)
Unknown tags are printed raw so that two files (e.g. uncompressed vs lossless) can be diffed.
"""
import struct
import sys

META_TAGS = {
    0x0100: "RawImageFullSize (H,W)",
    0x0110: "RawImageCropTopLeft (T,L)",
    0x0111: "RawImageCroppedSize (H,W)",
    0x0115: "RawImageAspectRatio",
    0x0121: "RawImageSize (H,W)",
    0x0130: "FujiLayout",
    0x0131: "XTransLayout (6x6)",
    0x2000: "WB_GRBLevelsAuto",
    0x2100: "WB_GRBLevelsDaylight",
    0x2F00: "WB_GRBLevels (multi)",
    0x2FF0: "WB_GRBLevels (as shot)",
    0x9200: "RelativeExposure",
    0x9650: "RawExposureBias",
    0xC000: "RAFData",
}

CFA_TAGS = {
    0xF000: "FujiIFD",
    0xF001: "RawImageFullWidth",
    0xF002: "RawImageFullHeight",
    0xF003: "BitsPerSample",
    0xF007: "StripOffsets",
    0xF008: "StripByteCounts",
    0xF00A: "BlackLevel",
    0xF00B: "GeometricDistortionParams",
    0xF00C: "WB_GRBLevelsStandard",
    0xF00D: "WB_GRBLevelsAuto",
    0xF00E: "WB_GRBLevels",
    0xF00F: "ChromaticAberrationParams",
    0xF010: "VignettingParams",
}

TIFF_TYPES = {1: (1, "B"), 2: (1, "s"), 3: (2, "H"), 4: (4, "I"), 5: (8, "II"),
              6: (1, "b"), 7: (1, "B"), 8: (2, "h"), 9: (4, "i"), 10: (8, "ii"),
              11: (4, "f"), 12: (8, "d"), 13: (4, "I")}


def hexs(b, n=48):
    s = b[:n].hex(" ")
    return s + (" ..." if len(b) > n else "")


def cstr(b):
    return b.split(b"\0", 1)[0].decode("ascii", "replace")


def dump_header(d):
    print("== 1. RAF header ==")
    if d[:16] != b"FUJIFILMCCD-RAW ":
        print("  !! magic mismatch:", d[:16])
    print(f"  magic          : {d[0:16]!r}")
    print(f"  format version : {d[16:20]!r}")
    print(f"  camera ID      : {d[20:28]!r}")
    print(f"  model          : {cstr(d[28:60])!r}")
    print(f"  dir version    : {d[60:64]!r}")
    print(f"  0x40-0x53      : {hexs(d[64:84])}")
    names = ["JPEG", "Meta(CFA header)", "CFA"]
    secs = {}
    for i, name in enumerate(names):
        off, ln = struct.unpack(">II", d[84 + i * 8: 92 + i * 8])
        secs[name] = (off, ln)
        print(f"  {name:<17}: offset 0x{off:08X} ({off}), length {ln}")
    # Newer bodies may carry extra offset pairs after 0x6C; show them raw.
    hdr_end = min(off for off, _ in secs.values() if off) if any(o for o, _ in secs.values()) else 0x94
    ext = d[0x6C:hdr_end]
    print(f"  header size    : 0x{hdr_end:X} ({hdr_end} bytes)")
    for i in range(0, len(ext) - 3, 4):
        v = struct.unpack(">I", ext[i:i + 4])[0]
        if v:
            print(f"  0x{0x6C + i:02X} (u32 BE)  : 0x{v:08X} ({v})")
    return secs


def dump_meta(d, off, ln):
    print("\n== 2. Meta container (big-endian) ==")
    if not off:
        print("  (none)")
        return
    n = struct.unpack(">I", d[off:off + 4])[0]
    p = off + 4
    print(f"  entries: {n}")
    for _ in range(n):
        if p + 4 > len(d):
            break
        tag, size = struct.unpack(">HH", d[p:p + 4])
        val = d[p + 4:p + 4 + size]
        name = META_TAGS.get(tag, "?")
        extra = ""
        if size % 2 == 0 and size <= 16 and size:
            extra = " -> u16 " + str(list(struct.unpack(f">{size // 2}H", val)))
        if tag == 0x0131 and size == 36:
            extra = "\n" + "\n".join("        " + " ".join("RGB"[c] if c < 3 else "?" for c in val[r * 6:r * 6 + 6]) for r in range(6))
        print(f"  0x{tag:04X} {name:<28} size {size:4}: {hexs(val, 24)}{extra}")
        p += 4 + size


def read_ifd(d, base, ifd_off, endian, depth=0, label="IFD"):
    ind = "  " * (depth + 1)
    p = base + ifd_off
    if p + 2 > len(d):
        print(ind + "!! IFD out of range")
        return
    n = struct.unpack(endian + "H", d[p:p + 2])[0]
    print(f"{ind}{label} @0x{p:X}: {n} entries")
    p += 2
    for _ in range(n):
        tag, typ, cnt, vo = struct.unpack(endian + "HHI4s", d[p:p + 12])
        p += 12
        sz, fmt = TIFF_TYPES.get(typ, (1, "B"))
        total = sz * cnt
        raw = vo[:total] if total <= 4 else d[base + struct.unpack(endian + "I", vo)[0]: base + struct.unpack(endian + "I", vo)[0] + total]
        if typ == 2:
            val = repr(cstr(raw))
        elif typ in (5, 10):
            val = str(struct.unpack(endian + fmt[0] * (2 * cnt), raw[:8 * cnt])[:16])
        else:
            k = min(cnt, 16)
            try:
                val = str(list(struct.unpack(endian + fmt * k, raw[:sz * k]))) + (" ..." if cnt > 16 else "")
            except struct.error:
                val = hexs(raw)
        name = CFA_TAGS.get(tag, "")
        print(f"{ind}  0x{tag:04X} {name:<26} type {typ:2} count {cnt:6}: {val}")
        if tag == 0xF000 or typ == 13:
            sub = struct.unpack(endian + "I", vo)[0]
            read_ifd(d, base, sub, endian, depth + 1, "SubIFD")
    nxt = struct.unpack(endian + "I", d[p:p + 4])[0] if p + 4 <= len(d) else 0
    if nxt and depth < 3:
        read_ifd(d, base, nxt, endian, depth, "next IFD")


def dump_cfa(d, off, ln):
    print("\n== 3. CFA section ==")
    head = d[off:off + 8]
    print(f"  first bytes: {hexs(d[off:off + 32])}")
    if head[:4] in (b"II*\0", b"MM\0*"):
        endian = "<" if head[:2] == b"II" else ">"
        first = struct.unpack(endian + "I", head[4:8])[0]
        print(f"  TIFF container ({'little' if endian == '<' else 'big'}-endian), first IFD +0x{first:X}")
        read_ifd(d, off, first, endian)
    else:
        print("  (not TIFF-wrapped: legacy layout; raw data presumably starts here)")
    print(f"  section ends at 0x{off + ln:X}, file size 0x{len(d):X}")


def dump_jpeg(d, off, ln):
    print("\n== 4. Embedded JPEG / EXIF ==")
    j = d[off:off + ln]
    print(f"  starts with {hexs(j, 4)} (expect ff d8)")
    p = 2
    while p + 4 < len(j) and j[p] == 0xFF:
        mk, sl = j[p + 1], struct.unpack(">H", j[p + 2:p + 4])[0]
        seg = j[p + 4:p + 2 + sl]
        tagname = {0xE1: "APP1", 0xE2: "APP2", 0xDB: "DQT", 0xC0: "SOF0", 0xC4: "DHT", 0xDA: "SOS"}.get(mk, f"FF{mk:02X}")
        print(f"  {tagname:<5} @file 0x{off + p:X} len {sl}: {seg[:6]!r}")
        if seg.startswith(b"Exif\0\0"):
            mn = seg.find(b"FUJIFILM")
            if mn >= 0:
                print(f"        Fujifilm MakerNote at file 0x{off + p + 4 + mn:X}")
        if mk == 0xDA:
            break
        p += 2 + sl


def main():
    for fn in sys.argv[1:]:
        with open(fn, "rb") as f:
            d = f.read()
        print("#" * 70 + f"\n# {fn}  ({len(d):,} bytes)\n" + "#" * 70)
        secs = dump_header(d)
        dump_meta(d, *secs["Meta(CFA header)"])
        dump_cfa(d, *secs["CFA"])
        dump_jpeg(d, *secs["JPEG"])
        print()


if __name__ == "__main__":
    main()
