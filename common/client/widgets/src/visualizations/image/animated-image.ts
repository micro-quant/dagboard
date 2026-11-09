/**
 * Whether an image, as base64 bytes, is an animation: a GIF with more than one frame, an animated
 * PNG with more than one frame, or an animated WebP. The bytes tell, not the MIME type, which a
 * brick may give as `application/octet-stream`. Bytes that aren't base64, or aren't one of these
 * formats, are a still image.
 */
export function isAnimatedImage(base64: string): boolean {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return false;
  }
  if (startsWith(bytes, 0, 'GIF8')) return gifFrames(bytes) > 1;
  if (startsWith(bytes, 1, 'PNG')) return pngFrames(bytes) > 1;
  if (startsWith(bytes, 0, 'RIFF') && startsWith(bytes, 8, 'WEBP')) {
    // An extended WebP's header says whether it holds an animation
    return startsWith(bytes, 12, 'VP8X') && ((bytes[20] ?? 0) & 0x02) !== 0;
  }
  return false;
}

function startsWith(bytes: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (bytes[at + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

// The size of a GIF's color table from its packed flags, when the flags say it has one
const colorTableSize = (flags: number) =>
  flags & 0x80 ? 3 * (1 << ((flags & 0x07) + 1)) : 0;

// Where the data sub-blocks that start at `at` end: each starts with its length, and an empty one
// ends them
function afterSubBlocks(bytes: Uint8Array, at: number): number {
  let i = at;
  while (i < bytes.length && bytes[i] !== 0) i += bytes[i]! + 1;
  return i + 1;
}

/** How many frames a GIF holds, counted up to two. */
function gifFrames(bytes: Uint8Array): number {
  // The header and the screen's descriptor, then the global color table
  let i = 13 + colorTableSize(bytes[10] ?? 0);
  let frames = 0;
  while (i < bytes.length && frames < 2) {
    const block = bytes[i];
    if (block === 0x2c) {
      // An image: its descriptor, its local color table, its code size, then its data
      frames++;
      i += 10 + colorTableSize(bytes[i + 9] ?? 0) + 1;
      i = afterSubBlocks(bytes, i);
    } else if (block === 0x21) {
      // An extension: its label, then its data
      i = afterSubBlocks(bytes, i + 2);
    } else {
      // The trailer, or bytes that aren't a GIF's
      break;
    }
  }
  return frames;
}

/** How many frames a PNG holds: an animated PNG's control chunk, before the image data, says. */
function pngFrames(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The signature, then chunks of a length, a type, the data and a checksum
  let i = 8;
  while (i + 8 <= bytes.length) {
    const length = view.getUint32(i);
    if (startsWith(bytes, i + 4, 'acTL') && i + 12 <= bytes.length) {
      return view.getUint32(i + 8);
    }
    if (startsWith(bytes, i + 4, 'IDAT')) break;
    i += 12 + length;
  }
  return 1;
}
