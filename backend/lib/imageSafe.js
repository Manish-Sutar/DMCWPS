// Strict, dependency-free image checks and metadata stripping for JPEG, PNG and WebP.
//  inspect(buf)  : verifies the real structure (not just the file signature) and returns { type, width, height, hasGps, hasMetadata }; throws a user-friendly error otherwise.
//  sanitize(buf) : returns the same picture WITHOUT hidden metadata (EXIF incl. GPS location, XMP, IPTC, comments, text chunks, thumbnails), and without
//                  any data hidden after the end of the image. Only the JPEG rotation flag is kept (otherwise phone photos would show sideways).
// The pixels are never decoded or re-encoded, so quality is untouched.
const MAX_DIM = 12000, MAX_PIXELS = 40e6;
const bad = m => Object.assign(new Error(m), { status: 400 });
const checkDims = (w, h) => { if (!(w > 0 && h > 0)) throw bad('The image is damaged (no size found)'); if (w > MAX_DIM || h > MAX_DIM || w * h > MAX_PIXELS) throw bad('The image dimensions are too large. Please use a smaller photo'); };
exports.sniff = b => (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null);

// ---------- EXIF (only to find the GPS pointer and the rotation flag) ----------
function readExif(app1) {   // app1 = APP1 payload starting with "Exif\0\0"
  const out = { orientation: 1, gps: false, count: 0 }; if (app1.length < 14 || app1.toString('latin1', 0, 4) !== 'Exif') return out;
  const t = app1.subarray(6), le = t.toString('latin1', 0, 2) === 'II'; if (!le && t.toString('latin1', 0, 2) !== 'MM') return out;
  const u16 = o => (o + 2 <= t.length ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0), u32 = o => (o + 4 <= t.length ? (le ? t.readUInt32LE(o) : t.readUInt32BE(o)) : 0);
  const ifd = u32(4); if (!ifd || ifd + 2 > t.length) return out; const n = Math.min(u16(ifd), 200); out.count = n;
  for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (e + 12 > t.length) break; const tag = u16(e);
    if (tag === 0x0112 && u16(e + 2) === 3) { const v = u16(e + 8); if (v >= 1 && v <= 8) out.orientation = v; } if (tag === 0x8825) out.gps = true; }
  return out;
}
const orientationExif = o => Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x22]), Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0])]);   // a 34-byte APP1 holding ONLY the rotation flag

// ---------- JPEG ----------
function jpeg(buf) {
  const keep = [buf.subarray(0, 2)]; let i = 2, w = 0, h = 0, sawSof = false, sawSos = false, orient = 1, gps = false, dropped = 0, ended = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw bad('The image is damaged (unexpected data in the JPEG)');
    while (buf[i] === 0xff && i < buf.length) i++; const m = buf[i++];
    if (m === 0xd9) { keep.push(Buffer.from([0xff, 0xd9])); ended = true; break; }                // EOI: anything after it is dropped
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { keep.push(Buffer.from([0xff, m])); continue; }
    if (i + 2 > buf.length) throw bad('The image is damaged (cut short)'); const len = buf.readUInt16BE(i); if (len < 2 || i + len > buf.length) throw bad('The image is damaged (cut short)');
    const seg = buf.subarray(i - 2, i + len), payload = buf.subarray(i + 2, i + len);
    if ((m >= 0xc0 && m <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(m)) { if (payload.length < 6) throw bad('The image is damaged'); h = payload.readUInt16BE(1); w = payload.readUInt16BE(3); sawSof = true; }
    if (m === 0xe1) { const x = readExif(payload); if (x.gps) gps = true; if (x.orientation !== 1) orient = x.orientation; if (payload.toString('latin1', 0, 29) === 'http://ns.adobe.com/xap/1.0/\0' && /GPS/.test(payload.toString('latin1'))) gps = true; }
    const dropIt = m === 0xe1 || (m >= 0xe3 && m <= 0xed) || m === 0xef || m === 0xfe;   // EXIF/XMP, APP3-13 (IPTC, Photoshop...), APP15, comments. Kept: APP0 (JFIF), APP2 (colour profile), APP14 (Adobe colour transform)
    const onlyRotation = m === 0xe1 && payload.length <= 32 && !gps && readExif(payload).count === 1;   // our own minimal rotation-only EXIF is not "hidden data"
    if (dropIt) { if (!onlyRotation) dropped++; } else keep.push(seg);
    i += len;
    if (m === 0xda) {   // scan data: runs until the next real marker (progressive files have several scans)
      sawSos = true; const s0 = i; while (i < buf.length - 1 && !(buf[i] === 0xff && buf[i + 1] !== 0x00 && !(buf[i + 1] >= 0xd0 && buf[i + 1] <= 0xd7) && buf[i + 1] !== 0xff)) i++;
      if (i >= buf.length - 1) throw bad('The image is damaged (cut short)'); keep.push(buf.subarray(s0, i));
    }
  }
  if (!sawSof || !sawSos || !ended) throw bad('The image is damaged or incomplete'); checkDims(w, h);
  const out = [keep[0]], rest = keep.slice(1);
  if (orient !== 1) { const k = rest.findIndex(s => s[0] === 0xff && s[1] === 0xe0); rest.splice(k >= 0 ? k + 1 : 0, 0, orientationExif(orient)); }
  const buffer = Buffer.concat([...out, ...rest]);
  return { type: 'image/jpeg', width: w, height: h, hasGps: gps, hasMetadata: dropped > 0, buffer };
}

// ---------- PNG ----------
let CRC = null; const crc32 = b => { if (!CRC) { CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); } let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT']);   // everything needed to draw the picture; text, time and EXIF chunks are not kept
function png(buf) {
  const parts = [buf.subarray(0, 8)]; let i = 8, w = 0, h = 0, first = true, ended = false, dropped = 0, gps = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8); if (len > buf.length || i + 12 + len > buf.length) throw bad('The image is damaged (cut short)');
    if (first) { if (type !== 'IHDR' || len !== 13) throw bad('The image is damaged (no header)'); w = buf.readUInt32BE(i + 8); h = buf.readUInt32BE(i + 12); first = false; }
    if (crc32(buf.subarray(i + 4, i + 8 + len)) !== buf.readUInt32BE(i + 8 + len)) throw bad('The image is damaged (checksum error)');
    if (type === 'eXIf') gps = true;   // (an EXIF block may hold a location; it is removed below either way)
    if (PNG_KEEP.has(type)) parts.push(buf.subarray(i, i + 12 + len)); else dropped++;
    i += 12 + len; if (type === 'IEND') { ended = true; break; }
  }
  if (first || !ended) throw bad('The image is damaged or incomplete'); checkDims(w, h);
  return { type: 'image/png', width: w, height: h, hasGps: gps, hasMetadata: dropped > 0, buffer: Buffer.concat(parts) };
}

// ---------- WebP ----------
function webp(buf) {
  if (buf.readUInt32LE(4) + 8 !== buf.length) { if (buf.readUInt32LE(4) + 8 > buf.length) throw bad('The image is damaged (cut short)'); }   // data after the RIFF end is ignored (and dropped)
  const end = buf.readUInt32LE(4) + 8, chunks = []; let i = 12, w = 0, h = 0, dropped = 0, gps = false, hasPicture = false, vp8x = -1;
  while (i + 8 <= end) {
    const id = buf.toString('latin1', i, i + 4), len = buf.readUInt32LE(i + 4), tot = 8 + len + (len & 1); if (i + 8 + len > end) throw bad('The image is damaged (cut short)');
    const d = buf.subarray(i + 8, i + 8 + len);
    if (id === 'VP8X') { if (len < 10) throw bad('The image is damaged'); w = (d[4] | d[5] << 8 | d[6] << 16) + 1; h = (d[7] | d[8] << 8 | d[9] << 16) + 1; vp8x = chunks.length; }
    else if (id === 'VP8 ' && len >= 10) { if (!(d[3] === 0x9d && d[4] === 0x01 && d[5] === 0x2a)) throw bad('The image is damaged'); if (!w) { w = d.readUInt16LE(6) & 0x3fff; h = d.readUInt16LE(8) & 0x3fff; } hasPicture = true; }
    else if (id === 'VP8L' && len >= 5) { if (d[0] !== 0x2f) throw bad('The image is damaged'); if (!w) { const b = d.readUInt32LE(1); w = (b & 0x3fff) + 1; h = ((b >> 14) & 0x3fff) + 1; } hasPicture = true; }
    else if (id === 'ANMF') hasPicture = true;
    if (id === 'EXIF' || id === 'XMP ') { dropped++; if (id === 'EXIF' || /GPS/.test(d.toString('latin1'))) gps = true; } else chunks.push(Buffer.from(buf.subarray(i, i + tot)));
    i += tot;
  }
  if (!hasPicture) throw bad('The image is damaged or has no picture data'); checkDims(w, h);
  if (vp8x >= 0) chunks[vp8x][8] &= ~(0x08 | 0x04);   // clear the "has EXIF / has XMP" flags
  const body = Buffer.concat(chunks), head = Buffer.alloc(12); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(4 + body.length, 4); head.write('WEBP', 8, 'latin1');
  return { type: 'image/webp', width: w, height: h, hasGps: gps, hasMetadata: dropped > 0, buffer: Buffer.concat([head, body]) };
}
const run = buf => { const t = exports.sniff(buf); if (!t) throw bad('Image must be a PNG, JPG or WebP file'); return t === 'image/jpeg' ? jpeg(buf) : t === 'image/png' ? png(buf) : webp(buf); };
exports.inspect = buf => { const { buffer, ...info } = run(buf); return info; };
exports.sanitize = buf => run(buf);
exports.EXT = { 'image/jpeg': ['jpg', 'jpeg', 'jpe', 'jfif'], 'image/png': ['png'], 'image/webp': ['webp'] };
exports.MAX_DIM = MAX_DIM;
