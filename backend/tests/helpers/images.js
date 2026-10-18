// Real tiny images (generated with Pillow) incl. ones carrying EXIF GPS + rotation, PNG text chunks and WebP EXIF/XMP.
const fx = require('../fixtures/images.json'), b = k => Buffer.from(fx[k], 'base64');
const file = (k, name) => { const buffer = b(k), type = k.startsWith('png') ? 'image/png' : k.startsWith('webp') ? 'image/webp' : 'image/jpeg'; return { buffer, mimetype: type, size: buffer.length, originalname: name || k + '.' + type.split('/')[1].replace('jpeg', 'jpg') }; };
module.exports = { raw: b, file, jpeg: () => file('jpeg_plain', 'photo.jpg') };
