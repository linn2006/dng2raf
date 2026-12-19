// RAF denoise injector core: no DOM, no network. Works in browsers and Node 18+.
// Takes an uncompressed X-T30 III RAF and the Lightroom Denoise DNG made from it,
// and returns a new RAF whose sensor data carries Lightroom's denoised result.

// Common transfer-curve shape g(y) of the denoised image (y = 16-bit value / 65535).
// Per image and colour: sensor DN = offset + scale * g(y), calibrated against the original mosaic.
export const CURVE_K = [0,0.01,0.02,0.03,0.04,0.05,0.06,0.07,0.08,0.09,0.1,0.11,0.12,0.13,0.14,0.15,0.16,0.17,0.18,0.19,0.2,0.21,0.22,0.23,0.24,0.25,0.26,0.27,0.28,0.29,0.3,0.32,0.34,0.36,0.38,0.4,0.42,0.44,0.46,0.48,0.5,0.52,0.54,0.56,0.58,0.6,0.62,0.64,0.66,0.68,0.7,0.72,0.74,0.76,0.78,0.8,0.82,0.84,0.86,0.88,0.9,0.92,0.94,0.96,0.98,1];
export const CURVE_G = [0,0.001177,0.002393,0.003612,0.004827,0.006053,0.007382,0.008836,0.010338,0.011913,0.013561,0.015346,0.017287,0.019297,0.021428,0.023738,0.026194,0.028857,0.031704,0.034631,0.03798,0.041487,0.045104,0.049084,0.053184,0.057466,0.062075,0.067109,0.072171,0.077227,0.083543,0.095647,0.109522,0.124966,0.141835,0.16037,0.180564,0.202345,0.226285,0.252121,0.279931,0.309999,0.342203,0.376619,0.41344,0.452784,0.494767,0.539064,0.586081,0.636103,0.689257,0.744908,0.804161,0.86645,0.93158,1,1.071979,1.147761,1.227439,1.310679,1.397319,1.487563,1.580953,1.676335,1.772804,1.869711];

export class UserError extends Error {}

const td = new TextDecoder("latin1");
const cstr = (u8, a, b) => td.decode(u8.subarray(a, b)).split("\0")[0];

// ---------- RAF ----------
export function parseRAF(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (cstr(u8, 0, 16) !== "FUJIFILMCCD-RAW ") throw new UserError("RAF ファイルではありません。");
  const model = cstr(u8, 0x1c, 0x3c);
  const metaOff = dv.getUint32(0x5c), cfaOff = dv.getUint32(0x64);
  const comp = dv.getUint32(0x6c);
  if (comp !== 0) throw new UserError("この RAF は圧縮されています。今の版は非圧縮 RAF だけに対応しています（カメラの RAW 記録方式を「非圧縮」にして撮影したもの）。");
  const tags = {};
  let p = metaOff + 4;
  for (let i = 0, n = dv.getUint32(metaOff); i < n; i++) {
    const t = dv.getUint16(p), s = dv.getUint16(p + 2);
    tags[t] = [p + 4, s]; p += 4 + s;
  }
  const pair = (t) => { if (!tags[t]) throw new UserError("RAF の構造が想定と違います（タグ 0x" + t.toString(16) + " がありません）。"); const o = tags[t][0]; return [dv.getUint16(o), dv.getUint16(o + 2)]; };
  const [H, W] = pair(0x100), [top, left] = pair(0x110), [ch, cw] = pair(0x111);
  // CFA section: little-endian TIFF, sub-IFD 0xF000 with 0xF007 strip offset / 0xF008 byte count
  if (dv.getUint32(cfaOff) !== 0x49492a00) throw new UserError("RAF のセンサーデータ部の形式が想定と違います。");
  const ifd = readIFD(dv, cfaOff, dv.getUint32(cfaOff + 4, true), true);
  const sub = readIFD(dv, cfaOff, ifd.get(0xf000).values[0], true);
  const stripOff = cfaOff + sub.get(0xf007).values[0], stripLen = sub.get(0xf008).values[0];
  if (stripLen !== H * W * 2) throw new UserError("センサーデータの長さが想定と違います。");
  return { model, H, W, top, left, ch, cw, stripOff };
}

// ---------- TIFF / DNG ----------
const TSIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8 };
function readIFD(dv, base, off, le) {
  const m = new Map(), n = dv.getUint16(base + off, le);
  for (let i = 0; i < n; i++) {
    const e = base + off + 2 + i * 12;
    const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), count = dv.getUint32(e + 4, le);
    const size = (TSIZE[type] || 1) * count;
    const at = size <= 4 ? e + 8 : base + dv.getUint32(e + 8, le);
    const values = [];
    if (type === 3 || type === 8) for (let k = 0; k < count && k < 4096; k++) values.push(dv.getUint16(at + 2 * k, le));
    else if (type === 4 || type === 9 || type === 13) for (let k = 0; k < count && k < 4096; k++) values.push(dv.getUint32(at + 4 * k, le));
    else if (type === 16) for (let k = 0; k < count && k < 4096; k++) values.push(Number(dv.getBigUint64(at + 8 * k, le)));
    else if (type === 1 || type === 7 || type === 2) for (let k = 0; k < count && k < 4096; k++) values.push(dv.getUint8(at + k));
    m.set(tag, { type, count, at, values });
  }
  return m;
}

export function parseDNG(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const bo = dv.getUint16(0);
  if (bo !== 0x4949 && bo !== 0x4d4d) throw new UserError("DNG（TIFF）ファイルではありません。");
  const le = bo === 0x4949;
  const ifd0 = readIFD(dv, 0, dv.getUint32(4, le), le);
  const str = (m, t) => (m.get(t) ? String.fromCharCode(...m.get(t).values).split("\0")[0] : "");
  const model = str(ifd0, 272), original = str(ifd0, 50827), software = str(ifd0, 305);
  if (!ifd0.get(52541) || !ifd0.get(52542))
    throw new UserError("この DNG にはノイズ除去データが見つかりません。Lightroom の「強化」→「ノイズ除去」で作った DNG を選んでください。");
  const blkOff = ifd0.get(52541).values[0], blkLen = ifd0.get(52542).values[0];
  // X-Trans pattern from the CFA sub-IFD
  let pattern = null, cfaW = 0, cfaH = 0;
  for (const off of ifd0.get(330)?.values || []) {
    const s = readIFD(dv, 0, off, le);
    if (s.get(262)?.values[0] === 32803) {
      pattern = s.get(33422).values.slice(0, 36); cfaW = s.get(256).values[0]; cfaH = s.get(257).values[0];
    }
  }
  if (!pattern || pattern.length !== 36) throw new UserError("DNG に X-Trans のモザイク情報がありません。");
  // the private block holds a small header, then an embedded little-endian TIFF (JPEG XL tiles)
  const blk = u8.subarray(blkOff, blkOff + blkLen);
  let t0 = -1;
  for (let i = 0; i < Math.min(512, blk.length - 4); i++) if (blk[i] === 0x49 && blk[i + 1] === 0x49 && blk[i + 2] === 0x2a && blk[i + 3] === 0) { t0 = i; break; }
  if (t0 < 0) throw new UserError("ノイズ除去データの形式が想定と違います。");
  const e = blk.subarray(t0), edv = new DataView(e.buffer, e.byteOffset, e.byteLength);
  const ti = readIFD(edv, 0, edv.getUint32(4, true), true);
  const width = ti.get(256).values[0], height = ti.get(257).values[0];
  const tw = ti.get(322).values[0], th = ti.get(323).values[0];
  const comp = ti.get(259).values[0], spp = ti.get(277).values[0], bps = ti.get(258).values[0];
  if (comp !== 52546 || spp !== 3 || bps !== 16) throw new UserError(`ノイズ除去データの形式（圧縮 ${comp}、${spp} ch、${bps} bit）に対応していません。`);
  const offs = ti.get(324).values, cnts = ti.get(325).values;
  const tiles = offs.map((o, i) => e.subarray(o, o + cnts[i]));
  return { model, original, software, pattern, cfaW, cfaH, width, height, tw, th, tiles };
}

// ---------- PNG (16-bit RGB/RGBA) ----------
async function inflate(u8) {
  const ds = new DecompressionStream("deflate");
  const out = new Response(new Blob([u8]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
export async function decodePNG16(png) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8, w = 0, h = 0, depth = 0, ctype = 0; const idat = [];
  while (p < png.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
    if (type === "IHDR") { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); depth = png[p + 16]; ctype = png[p + 17]; }
    else if (type === "IDAT") idat.push(png.subarray(p + 8, p + 8 + len));
    else if (type === "IEND") break;
    p += 12 + len;
  }
  if (depth !== 16 || (ctype !== 2 && ctype !== 6)) throw new Error(`PNG ${depth}bit type ${ctype} unsupported`);
  const ch = ctype === 2 ? 3 : 4, bpp = 2 * ch, stride = w * bpp;
  const raw = await inflate(idat.length === 1 ? idat[0] : new Uint8Array(await new Blob(idat).arrayBuffer()));
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  const out = new Uint16Array(w * h * 3);
  for (let y = 0, q = 0; y < h; y++) {
    const f = raw[q++];
    for (let i = 0; i < stride; i++, q++) {
      const x = raw[q], a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      cur[i] = v & 255;
    }
    for (let x = 0, o = (y * w) * 3; x < w; x++) for (let k = 0; k < 3; k++) out[o + x * 3 + k] = (cur[x * bpp + 2 * k] << 8) | cur[x * bpp + 2 * k + 1];
    prev.set(cur);
  }
  return { w, h, data: out };
}

// Assemble tiles into one interleaved RGB Uint16Array.
// decodeTile(bytes) -> Promise<{w, h, data: Uint16Array, ch}> with ch = 3 (RGB) or 4 (RGBA)
export async function decodeDenoised(dng, decodeTile, onProgress) {
  const { width, height, tw, th, tiles } = dng;
  const rgb = new Uint16Array(width * height * 3);
  const across = Math.ceil(width / tw);
  for (let i = 0; i < tiles.length; i++) {
    const t = await decodeTile(tiles[i]);
    const tx = (i % across) * tw, ty = Math.floor(i / across) * th;
    const cw = Math.min(tw, width - tx), chh = Math.min(th, height - ty);
    const n = t.ch || 3;
    if (n === 3) for (let y = 0; y < chh; y++) rgb.set(t.data.subarray(y * t.w * 3, (y * t.w + cw) * 3), ((ty + y) * width + tx) * 3);
    else for (let y = 0; y < chh; y++) {
      let s = y * t.w * n, d = ((ty + y) * width + tx) * 3;
      for (let x = 0; x < cw; x++, s += n, d += 3) { rgb[d] = t.data[s]; rgb[d + 1] = t.data[s + 1]; rgb[d + 2] = t.data[s + 2]; }
    }
    onProgress?.(i + 1, tiles.length);
  }
  return rgb;
}

// ---------- calibration + injection ----------
export function inject(rafU8, raf, dng, rgb, log = () => {}) {
  const { H, W, top, left, ch, cw, stripOff } = raf;
  if (dng.width !== cw || dng.height !== ch || dng.cfaW !== cw || dng.cfaH !== ch)
    throw new UserError(`画像サイズが合いません（RAF ${cw}×${ch}、DNG ${dng.width}×${dng.height}）。`);
  const out = new Uint8Array(rafU8); // copy
  const dv = new DataView(out.buffer);
  const pat = dng.pattern;
  // encoded value -> g(y) lookup
  const glut = new Float32Array(65536);
  for (let v = 0, k = 0; v < 65536; v++) {
    const y = v / 65535;
    while (k < CURVE_K.length - 2 && y > CURVE_K[k + 1]) k++;
    glut[v] = CURVE_G[k] + (CURVE_G[k + 1] - CURVE_G[k]) * (y - CURVE_K[k]) / (CURVE_K[k + 1] - CURVE_K[k]);
  }
  const B = 12, hb = Math.floor(ch / B), wb = Math.floor(cw / B), nb = hb * wb;
  const sumT = [new Float64Array(nb), new Float64Array(nb), new Float64Array(nb)];
  const cntT = [new Uint16Array(nb), new Uint16Array(nb), new Uint16Array(nb)];
  const sumG = [new Float64Array(nb), new Float64Array(nb), new Float64Array(nb)];
  const orig = new Uint16Array(ch * cw);
  for (let i = 0; i < ch; i++) {
    const rowOff = stripOff + ((top + i) * W + left) * 2, bi = Math.floor(i / B);
    const pr = (i % 6) * 6;
    for (let j = 0; j < cw; j++) {
      const v = dv.getUint16(rowOff + 2 * j, true); orig[i * cw + j] = v;
      if (bi >= hb) continue;
      const bj = Math.floor(j / B); if (bj >= wb) continue;
      const b = bi * wb + bj, c = pat[pr + (j % 6)], q = (i * cw + j) * 3;
      sumT[c][b] += v; cntT[c][b]++;
      sumG[0][b] += glut[rgb[q]]; sumG[1][b] += glut[rgb[q + 1]]; sumG[2][b] += glut[rgb[q + 2]];
    }
  }
  const coef = [];
  for (let c = 0; c < 3; c++) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    for (let b = 0; b < nb; b++) {
      const T0 = sumT[0][b] / cntT[0][b], T1 = sumT[1][b] / cntT[1][b], T2 = sumT[2][b] / cntT[2][b];
      if (Math.max(T0, T1, T2) >= 14000) continue;
      const x = sumG[c][b] / (B * B), y = sumT[c][b] / cntT[c][b];
      n++; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
    }
    const vx = sxx - sx * sx / n, vy = syy - sy * sy / n, cxy = sxy - sx * sy / n;
    const scale = cxy / vx, offset = (sy - scale * sx) / n, r2 = cxy * cxy / (vx * vy);
    coef.push({ offset, scale, r2 });
    log(`${"RGB"[c]}: offset ${offset.toFixed(1)} scale ${scale.toFixed(1)} R² ${r2.toFixed(5)}`);
  }
  if (coef.some((k) => k.r2 < 0.98 || k.scale <= 0))
    throw new UserError("RAF と DNG の画像が一致しません。同じ写真から作った RAF と DNG を選んでください。");
  let kept = 0;
  for (let i = 0; i < ch; i++) {
    const rowOff = stripOff + ((top + i) * W + left) * 2, pr = (i % 6) * 6;
    for (let j = 0; j < cw; j++) {
      const o = orig[i * cw + j];
      let v;
      if (o >= 16000) { v = o; kept++; }
      else {
        const c = pat[pr + (j % 6)], k = coef[c];
        v = Math.round(k.offset + k.scale * glut[rgb[(i * cw + j) * 3 + c]]);
        v = v < 0 ? 0 : v > 16383 ? 16383 : v;
      }
      dv.setUint16(rowOff + 2 * j, v, true);
    }
  }
  log(`replaced ${cw}x${ch} at (${top},${left}); kept ${kept} clipped px`);
  return { out, coef, kept };
}

// ---------- ZIP (stored, no compression) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipStore(name, data) {
  const nb = new TextEncoder().encode(name), crc = crc32(data), n = data.length;
  const lh = new DataView(new ArrayBuffer(30)), cd = new DataView(new ArrayBuffer(46)), end = new DataView(new ArrayBuffer(22));
  lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
  lh.setUint32(14, crc, true); lh.setUint32(18, n, true); lh.setUint32(22, n, true); lh.setUint16(26, nb.length, true);
  cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
  cd.setUint32(16, crc, true); cd.setUint32(20, n, true); cd.setUint32(24, n, true); cd.setUint16(28, nb.length, true);
  const cdOff = 30 + nb.length + n;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, 46 + nb.length, true); end.setUint32(16, cdOff, true);
  return new Blob([lh, nb, data, cd, nb, end], { type: "application/zip" });
}

// ---------- RAF information for display (tolerant: never throws for a readable RAF) ----------
const FILM = { 0x0: "PROVIA / スタンダード", 0x100: "F1", 0x110: "F1a", 0x120: "ASTIA / ソフト", 0x130: "F1c", 0x200: "Velvia（F2）", 0x300: "F3", 0x400: "Velvia / ビビッド", 0x500: "PRO Neg. Std", 0x501: "PRO Neg. Hi", 0x600: "クラシッククローム", 0x700: "ETERNA / シネマ", 0x800: "クラシックネガ", 0x900: "ETERNA ブリーチバイパス", 0xa00: "ノスタルジックネガ", 0xb00: "REALA ACE" };
const MONO = { 0x300: "モノクロ", 0x301: "モノクロ＋Rフィルター", 0x302: "モノクロ＋Yeフィルター", 0x303: "モノクロ＋Gフィルター", 0x310: "セピア", 0x500: "ACROS", 0x501: "ACROS＋Rフィルター", 0x502: "ACROS＋Yeフィルター", 0x503: "ACROS＋Gフィルター" };
const WB = { 0x0: "オート", 0x1: "オート（ホワイト優先）", 0x2: "オート（雰囲気優先）", 0x100: "晴天", 0x200: "日陰", 0x300: "蛍光灯1", 0x301: "蛍光灯2", 0x302: "蛍光灯3", 0x400: "電球", 0x500: "フラッシュ", 0x600: "水中", 0xf00: "カスタム1", 0xf01: "カスタム2", 0xf02: "カスタム3", 0xff0: "色温度指定" };
const hex = (v, n = 4) => "0x" + v.toString(16).toUpperCase().padStart(n, "0");

export function parseRAFInfo(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const info = { header: {}, layout: {}, shot: {}, serial: {} };
  const H = info.header, L = info.layout, S = info.shot;
  if (cstr(u8, 0, 16) !== "FUJIFILMCCD-RAW ") throw new UserError("RAF ファイルではありません。");
  H.model = cstr(u8, 0x1c, 0x3c);
  H.cameraId = cstr(u8, 0x14, 0x1c);
  H.version = cstr(u8, 0x10, 0x14);
  H.dirVersion = cstr(u8, 0x3c, 0x40);
  const comp = dv.getUint32(0x6c);
  H.compression = comp === 0 ? "非圧縮" : comp === 2 ? "可逆圧縮" : `不明（${comp}）`;
  H.compressed = comp !== 0;
  H.fileSize = u8.length;
  const jpegOff = dv.getUint32(0x54), jpegLen = dv.getUint32(0x58), metaOff = dv.getUint32(0x5c), cfaOff = dv.getUint32(0x64), cfaLen = dv.getUint32(0x68);
  L.sections = { jpeg: [jpegOff, jpegLen], meta: [metaOff, dv.getUint32(0x60)], cfa: [cfaOff, cfaLen] };
  try {
    let p = metaOff + 4;
    for (let i = 0, n = dv.getUint32(metaOff); i < n; i++) {
      const t = dv.getUint16(p), s = dv.getUint16(p + 2), o = p + 4;
      if (t === 0x100) L.full = [dv.getUint16(o + 2), dv.getUint16(o)];
      else if (t === 0x110) L.origin = [dv.getUint16(o), dv.getUint16(o + 2)];
      else if (t === 0x111) L.active = [dv.getUint16(o + 2), dv.getUint16(o)];
      else if (t === 0x131 && s === 36) L.xtrans = Array.from(u8.subarray(o, o + 36));
      else if (t === 0x2ff0 && s >= 6) { const g = dv.getUint16(o), r = dv.getUint16(o + 2), b = dv.getUint16(o + 4); L.wbLevels = { r, g, b }; }
      else if (t === 0xca00) L.condition = cstr(u8, o, o + s);
      p += 4 + s;
    }
  } catch { /* keep what was read */ }
  try {
    const ifd = readIFD(dv, cfaOff, dv.getUint32(cfaOff + 4, true), true);
    const sub = readIFD(dv, cfaOff, ifd.get(0xf000).values[0], true);
    L.bits = sub.get(0xf003)?.values[0];
    const bl = sub.get(0xf00a)?.values || [];
    if (bl.length) { const mn = Math.min(...bl), mx = Math.max(...bl); L.black = mn === mx ? String(mn) : `${mn}〜${mx}`; }
    L.lensCorrection = [0xf00b, 0xf00f, 0xf010].every((t) => sub.has(t));
  } catch { /* compressed or unknown layout */ }
  // EXIF + Fujifilm MakerNote from the embedded JPEG
  try {
    let a = -1;
    for (let i = jpegOff; i < jpegOff + 0x200; i++) if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 && u8[i + 4] === 0 && u8[i + 5] === 0) { a = i + 6; break; }
    if (a > 0) {
      const le = dv.getUint16(a) === 0x4949;
      const i0 = readIFD(dv, a, dv.getUint32(a + 4, le), le);
      const s = (m, t) => (m.get(t) ? String.fromCharCode(...m.get(t).values).split("\0")[0].trim() : undefined);
      const rat = (m, t, k = 0) => { const e = m.get(t); if (!e) return undefined; const n = dv.getUint32(e.at + 8 * k, le), d = dv.getUint32(e.at + 8 * k + 4, le); return d ? n / d : undefined; };
      const sw = s(i0, 0x131);
      if (sw) { H.software = sw; const m = sw.match(/Ver\s*([\d.]+)/i); if (m) H.firmware = m[1]; }
      const ex = readIFD(dv, a, i0.get(0x8769).values[0], le);
      S.date = s(ex, 0x9003) || s(i0, 0x132);
      const et = ex.get(0x829a); if (et) { const n = dv.getUint32(et.at, le), d = dv.getUint32(et.at + 4, le); S.exposure = n >= d ? `${(n / d).toFixed(n % d ? 1 : 0)} 秒` : `1/${Math.round(d / n)} 秒`; }
      const f = rat(ex, 0x829d); if (f) S.aperture = "F" + (Math.round(f * 10) / 10);
      S.iso = ex.get(0x8827)?.values[0];
      const fl = rat(ex, 0x920a); if (fl) S.focal = Math.round(fl * 10) / 10 + " mm";
      S.lens = s(ex, 0xa434);
      info.serial.body = s(ex, 0xa431);
      info.serial.lens = s(ex, 0xa435);
      const mnE = ex.get(0x927c);
      if (mnE && cstr(u8, mnE.at, mnE.at + 8) === "FUJIFILM") {
        const base = mnE.at, m = readIFD(dv, base, dv.getUint32(base + 8, true), true);
        const v = (t) => m.get(t)?.values[0];
        info.serial.internal = m.get(0x10) ? String.fromCharCode(...m.get(0x10).values).split("\0")[0].replace(/\s+/g, " ").trim() : undefined;
        const fm = v(0x1401), sat = v(0x1003);
        if (sat !== undefined && MONO[sat]) S.film = MONO[sat];
        else if (fm !== undefined) S.film = FILM[fm] ? FILM[fm] : `不明（${hex(fm, 3)}）`;
        const wb = v(0x1002); if (wb !== undefined) S.wb = WB[wb] || `不明（${hex(wb, 3)}）`;
        const ct = v(0x1005); if (wb === 0xff0 && ct) S.wb += `（${ct}K）`;
        const dr = v(0x1403); if (dr) S.dr = "DR" + dr;
      }
    }
  } catch { /* no EXIF */ }
  return info;
}
