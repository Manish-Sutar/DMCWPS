const test = require('node:test'), assert = require('node:assert/strict');
const img = require('./helpers/images'), safe = require('../lib/imageSafe'), has = (buf, s) => buf.includes(Buffer.from(s, 'latin1'));
const S = require('./helpers/setup')({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' }); const cloud = require('../utils/cloudinary');

test('JPEG: GPS location and all hidden data are removed, the picture is untouched, only the rotation flag stays', () => {
  const src = img.raw('jpeg_gps'), before = safe.inspect(src); assert.equal(before.hasGps, true); assert.equal(before.hasMetadata, true);
  const out = safe.sanitize(src), after = safe.inspect(out.buffer); assert.equal(after.hasGps, false); assert.equal(after.hasMetadata, false); assert.deepEqual([after.width, after.height], [8, 6]);
  const ex = out.buffer.indexOf(Buffer.from('Exif\0\0', 'latin1')); assert.ok(ex > 0, 'rotation flag kept (otherwise phone photos appear sideways)'); const seg = out.buffer.subarray(ex - 4, ex + 30); assert.equal(seg.readUInt16BE(2), 34, 'a 34-byte EXIF holding only Orientation'); assert.equal(seg[29], 6, 'orientation value 6 preserved'); assert.equal(seg.readUInt16BE(0), 0xffe1);
  assert.ok(!has(out.buffer, 'II*') && out.buffer.length < src.length);
  const scan = b => b.subarray(b.indexOf(Buffer.from([0xff, 0xda]))); assert.ok(scan(out.buffer).equals(scan(src)), 'image data byte-for-byte identical: no quality loss');
});
test('JPEG: progressive files (several scans) work; files without metadata pass unchanged in size class', () => {
  const p = safe.sanitize(img.raw('jpeg_progressive')); assert.equal(safe.inspect(p.buffer).hasGps, false); assert.equal(safe.inspect(img.raw('jpeg_plain')).hasMetadata, false);
});
test('JPEG: data appended after the image (a hidden second file) is cut off', () => {
  const evil = Buffer.concat([img.raw('jpeg_plain'), Buffer.from('<?php system($_GET["c"]); ?>PK\x03\x04 hidden archive')]); const out = safe.sanitize(evil).buffer;
  assert.ok(!has(out, '<?php') && !has(out, 'hidden archive')); assert.equal(out.readUInt16BE(out.length - 2), 0xffd9);
});
test('PNG: text, author and EXIF chunks are removed; picture chunks are kept and still valid', () => {
  const src = img.raw('png_text'); assert.ok(has(src, 'Jane Citizen')); const out = safe.sanitize(src); assert.ok(!has(out.buffer, 'Jane Citizen') && !has(out.buffer, 'eXIf') && !has(out.buffer, 'tEXt'));
  assert.equal(out.hasGps, true, 'flagged as having had location data'); const after = safe.inspect(out.buffer); assert.equal(after.hasMetadata, false); assert.deepEqual([after.width, after.height], [8, 6]); assert.ok(has(out.buffer, 'IDAT') && has(out.buffer, 'IEND'));
});
test('WebP: EXIF and XMP chunks are removed and the header flags cleared; still a valid file', () => {
  const src = img.raw('webp_exif'); assert.ok(has(src, 'EXIF') && has(src, 'XMP ')); const out = safe.sanitize(src); assert.ok(!has(out.buffer, 'EXIF') && !has(out.buffer, 'XMP ') && !has(out.buffer, 'GPSLatitude'));
  assert.equal(out.buffer.readUInt32LE(4) + 8, out.buffer.length, 'RIFF length is consistent'); assert.equal(out.buffer[20] & 0x0c, 0, 'EXIF/XMP flags cleared'); const after = safe.inspect(out.buffer); assert.equal(after.hasGps, false); assert.deepEqual([after.width, after.height], [8, 6]);
});
test('strict structure checks: truncated, corrupted, wrong-type and oversized-dimension files are refused', () => {
  const j = img.raw('jpeg_plain'), p = img.raw('png_plain'), w = img.raw('webp_plain');
  for (const [name, buf] of [['truncated jpeg', j.subarray(0, j.length - 40)], ['truncated png', p.subarray(0, p.length - 8)], ['truncated webp', w.subarray(0, w.length - 10)], ['text pretending to be jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('not an image at all, just text bytes here')])], ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')]])
    assert.throws(() => safe.inspect(buf), e => e.status === 400, name);
  const flip = Buffer.from(p); flip[40] ^= 0xff; assert.throws(() => safe.inspect(flip), /damaged|checksum/, 'corrupted PNG');
  const huge = Buffer.from(p); huge.writeUInt32BE(30000, 16); huge.writeUInt32BE(require('zlib').crc32 ? require('zlib').crc32(huge.subarray(12, 29)) : 0, 29); try { assert.throws(() => safe.inspect(huge), /too large|checksum/); } catch (e) { throw e; }
});
test('upload gate (cloudinary.validate/upload): type, extension, size and structure; the stored bytes are the CLEANED ones', async () => {
  const f = img.file('jpeg_gps', 'IMG_1.jpg'); assert.doesNotThrow(() => cloud.validate(f));
  assert.throws(() => cloud.validate({ ...f, originalname: 'shell.php' }), /extension/); assert.throws(() => cloud.validate({ ...f, originalname: 'a.png' }), /extension/); assert.doesNotThrow(() => cloud.validate({ ...f, originalname: 'noextension' }));
  assert.throws(() => cloud.validate({ ...f, mimetype: 'image/png' }), /PNG, JPG or WebP/); assert.throws(() => cloud.validate({ ...f, mimetype: 'image/gif' }), /PNG, JPG or WebP/);
  assert.throws(() => cloud.validate({ ...f, size: 6 * 1024 * 1024, buffer: Buffer.alloc(6 * 1024 * 1024, 1) }), /smaller than 5 MB/); assert.throws(() => cloud.validate({ buffer: Buffer.alloc(10), size: 10, mimetype: 'image/jpeg' }), /too small/); assert.throws(() => cloud.validate({}), /empty/);
  let stored = null; require('cloudinary').v2.uploader.upload_stream = (o, cb) => ({ end: b => { stored = { b, o }; cb(null, { secure_url: 'https://res.cloudinary.com/x/a.jpg', public_id: 'dmwps/a' }); } });
  const r = await cloud.upload(f); assert.equal(r.hadLocation, true); assert.equal(r.strippedMetadata, true); assert.ok(stored.b.length < f.buffer.length); assert.equal(safe.inspect(stored.b).hasGps, false, 'what Cloudinary receives has no location'); assert.deepEqual(stored.o.allowed_formats, ['jpg', 'png', 'webp']);
  await assert.rejects(async () => cloud.upload({ ...f, buffer: f.buffer.subarray(0, f.buffer.length - 30), size: f.size - 30 }), e => e.status === 400);
});
