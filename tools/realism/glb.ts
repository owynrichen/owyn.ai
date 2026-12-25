// Removes every photo-derived texture from a head GLB before the CI smoke loads it, so its renders (uploaded from a
// public repo) cannot show Owyn's skin whatever the render path does. Only the synthetic eye and hair textures stay
// (matched by material name); every other material loses all texture references and the dropped images' bytes are zeroed.
const SYNTHETIC = /-(eye|hair)$/;

export function stripPhotoTextures(glb: Buffer): Buffer {
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = Buffer.from(glb.subarray(20 + jsonLength + 8));
  const drop = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) {
      if (/Texture$/.test(k)) delete o[k];
      else if (v && typeof v === 'object') drop(v as Record<string, unknown>);
    }
  };
  const kept = new Set<number>();
  const keep = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) {
      if (/Texture$/.test(k)) {
        const t = json.textures[(v as { index: number }).index];
        kept.add(t.source ?? t.extensions.EXT_texture_webp.source);
      } else if (v && typeof v === 'object') keep(v as Record<string, unknown>);
    }
  };
  for (const m of json.materials ?? []) (SYNTHETIC.test(m.name ?? '') ? keep : drop)(m);
  (json.images ?? []).forEach((image: { bufferView?: number; uri?: string }, i: number) => {
    if (kept.has(i)) return;
    if (image.uri) throw new Error('external or data: images are not supported');
    const view = json.bufferViews[image.bufferView!];
    bin.fill(0, view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  });
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + 8 + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(bin.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, text, binHead, bin]);
}
