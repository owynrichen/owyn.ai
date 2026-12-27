// Reads a JPEG's markers without decoding it: enough to refuse the wrong format, size, or anything besides the picture
// itself. Metadata can hold a place, a device or an uncovered thumbnail, so only a plain JFIF header and Adobe's fixed-size
// colour marker are let through.
import { MAX_PICTURE_BYTES, MAX_PICTURE_SIDE } from '../../../shared/protocol.ts';

const MIN_SIDE = 32;
/** baseline, extended and progressive Huffman: what browsers write */
const SOF = new Set([0xc0, 0xc1, 0xc2]);
/** DHT, DQT, DRI */
const TABLES = new Set([0xc4, 0xdb, 0xdd]);

/** Why this isn't an acceptable picture, or null when it is. */
export function jpegProblem(b: Buffer): string | null {
  if (b.length > MAX_PICTURE_BYTES) return 'too big';
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 'not a JPEG';
  let i = 2;
  let sized = false;
  let scanned = false;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return 'broken';
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      if (!scanned) return 'broken';
      return i + 2 === b.length ? null : 'data after the picture';
    }
    if (i + 4 > b.length) return 'broken';
    const length = b.readUInt16BE(i + 2);
    const end = i + 2 + length;
    if (length < 2 || end > b.length) return 'broken';
    if (SOF.has(marker)) {
      if (sized || length < 8) return 'broken';
      const [height, width] = [b.readUInt16BE(i + 5), b.readUInt16BE(i + 7)];
      if (Math.max(width, height) > MAX_PICTURE_SIDE || Math.min(width, height) < MIN_SIDE) return 'wrong dimensions';
      sized = true;
    } else if (marker === 0xe0) {
      // JFIF with no thumbnail (its last two bytes are the thumbnail's width and height)
      if (length !== 16 || b.toString('latin1', i + 4, i + 9) !== 'JFIF\0' || b[i + 16] || b[i + 17]) return 'metadata';
    } else if (marker === 0xee) {
      if (length !== 14 || b.toString('latin1', i + 4, i + 9) !== 'Adobe') return 'metadata';
    } else if (marker === 0xda) {
      if (!sized) return 'broken';
      scanned = true;
      i = end;
      // compressed data runs to the next marker that isn't a stuffed zero or a restart
      while (i + 1 < b.length && !(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1]! >= 0xd0 && b[i + 1]! <= 0xd7))) i++;
      continue;
    } else if (!TABLES.has(marker)) return marker >= 0xe1 && marker <= 0xfe ? 'metadata' : 'unsupported';
    i = end;
  }
  return 'broken';
}

/** The picture in a `vision.frame`, or null when it isn't one we accept. */
export function decodePicture(mime: unknown, data: unknown): Buffer | null {
  if (mime !== 'image/jpeg' || typeof data !== 'string' || data.length > Math.ceil(MAX_PICTURE_BYTES / 3) * 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const jpeg = Buffer.from(data, 'base64');
  return jpegProblem(jpeg) ? null : jpeg;
}
