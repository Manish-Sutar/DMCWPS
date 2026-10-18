// Cloudinary upload via the official SDK. Credentials come from backend/.env only (never sent to the browser).
const { v2: cloudinary } = require('cloudinary');
const safe = require('../lib/imageSafe');
exports.MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
exports.configured = () => !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
const fail = (status, message) => Object.assign(new Error(message), { status });
const cfg = () => cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET, secure: true });
// Strict checks: real structure (not just the signature), declared type + file extension agree, size, pixel dimensions, no truncated / padded files.
exports.validate = file => {
  if (!file || !file.buffer || !file.size) throw fail(400, 'The uploaded image is empty');
  if (file.size < 100) throw fail(400, 'The uploaded image is too small to be a photo');
  if (file.size > exports.MAX_BYTES || file.buffer.length > exports.MAX_BYTES) throw fail(400, 'Image must be smaller than 5 MB');
  if (!ALLOWED[file.mimetype] || safe.sniff(file.buffer) !== file.mimetype) throw fail(400, 'Image must be a PNG, JPG or WebP file');
  const ext = String(file.originalname || '').toLowerCase().match(/\.([a-z0-9]+)$/); if (ext && !safe.EXT[file.mimetype].includes(ext[1])) throw fail(400, 'The file extension does not match the image type');
  try { return safe.inspect(file.buffer); } catch (e) { throw fail(400, e.message); }
};
// What is stored: the same picture WITHOUT hidden data (EXIF location, camera/owner info, comments, appended files). Nobody (staff included) ever receives it.
exports.upload = file => {
  exports.validate(file);
  if (!exports.configured()) throw fail(503, 'Photo uploads are not configured on the server (missing Cloudinary settings)');
  let clean; try { clean = safe.sanitize(file.buffer); } catch (e) { throw fail(400, e.message); }
  cfg();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder: 'dmwps', resource_type: 'image', timeout: 30000, allowed_formats: ['jpg', 'png', 'webp'], use_filename: false, unique_filename: true }, (err, r) => {
      if (err || !r) { console.error('[Cloudinary] upload failed:', err?.http_code, err?.message); return reject(fail(502, 'Photo upload failed: ' + (err?.message || 'Cloudinary did not respond'))); }
      resolve({ url: r.secure_url, publicId: r.public_id, strippedMetadata: clean.hasMetadata, hadLocation: clean.hasGps });
    });
    stream.end(clean.buffer);
  });
};
exports.remove = async publicId => { if (publicId && exports.configured()) { cfg(); await cloudinary.uploader.destroy(publicId); } };
