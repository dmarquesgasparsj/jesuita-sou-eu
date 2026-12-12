// Read a bounded header before asking the browser to allocate decoded pixels.
// A file name or MIME type provided by a file picker is not a format check.
const maxBytes = 25 * 1024 * 1024;
const maxHeader = 512 * 1024;
function reject(key = 'imageOpenError') {
  throw Object.assign(new Error(key), { translationKey: key });
}

function dimensions(type, width, height) {
  if (!width || !height) reject();
  if (width > 16384 || height > 16384 || width * height > 64000000) reject('imageTooLarge');
  return type;
}

function readHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const label = i => String.fromCharCode(...bytes.subarray(i, i + 4));
  const uint24 = i => view.getUint16(i, true) + bytes[i + 2] * 65536;
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a && view.getUint32(8) === 13 && label(12) === 'IHDR') {
    return dimensions('image/png', view.getUint32(16), view.getUint32(20));
  }
  if (bytes.length >= 30 && label(0) === 'RIFF' && label(8) === 'WEBP') {
    switch (label(12)) {
      case 'VP8X':
        if (bytes[20] & 2) reject(); // Animated WebP
        return dimensions('image/webp', 1 + uint24(24), 1 + uint24(27));
      case 'VP8L': {
        if (bytes[20] !== 0x2f) reject();
        const bits = view.getUint32(21, true);
        return dimensions('image/webp', 1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
      }
      case 'VP8 ':
        if (uint24(23) !== 0x2a019d) reject();
        return dimensions('image/webp', view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // Skip EXIF and other metadata. Only read the frame dimensions.
    let i = 2;
    while (i < bytes.length && bytes[i] === 0xff) {
      while (bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (i + 2 > bytes.length || marker === 0xda || marker === 0xd9) reject();
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) reject();
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
        return dimensions('image/jpeg', view.getUint16(i + 5), view.getUint16(i + 3));
      }
      i += length;
    }
  }
  reject();
}

export async function checkedPhoto(file) {
  if (!file?.size) reject();
  if (file.size > maxBytes) reject('fileTooLarge');
  const bytes = new Uint8Array(await file.slice(0, maxHeader).arrayBuffer());
  try {
    const type = readHeader(bytes);
    if (file.type && file.type !== type && !(type === 'image/jpeg' && file.type === 'image/jpg')) reject();
    return file.slice(0, file.size, type);
  } finally { bytes.fill(0); }
}
