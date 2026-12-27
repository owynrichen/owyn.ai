// The last word on what is inside the picture file. Some browsers write Exif or colour profile blocks into a canvas
// JPEG; only what is needed to decode the pixels stays.

/** The JPEG without comments, Exif, profiles, thumbnails or anything after its end. Throws if it isn't one. */
export function bareJpeg(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const bad = () => new Error('not a plain JPEG');
  if (b[0] !== 0xff || b[1] !== 0xd8) throw bad();
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  for (;;) {
    if (b[i] !== 0xff) throw bad();
    const marker = b[i + 1]!;
    const end = i + 2 + ((b[i + 2]! << 8) | b[i + 3]!);
    if (!(end >= i + 4 && end <= b.length)) throw bad();
    // tables (C4, DB, DD), frame (C0 to CF) and scan (DA)
    if ((marker >= 0xc0 && marker <= 0xcf) || marker === 0xda || marker === 0xdb || marker === 0xdd) keep.push(b.subarray(i, end));
    i = end;
    if (marker !== 0xda) continue;
    // coded pixels run to the next marker that isn't a stuffed FF or a restart
    const from = i;
    while (i < b.length && !(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1]! >= 0xd0 && b[i + 1]! <= 0xd7))) i++;
    keep.push(b.subarray(from, i));
    if (b[i + 1] === 0xd9) {
      keep.push(b.subarray(i, i + 2));
      break;
    }
  }
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let at = 0;
  for (const k of keep) {
    out.set(k, at);
    at += k.length;
  }
  return out;
}
