import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { chooseLayers, clothGrime, clownNose, fillMasks, grimeAt, grimy, LAYER_KEYS, layerUniforms, MASK, NO_LAYERS, noseTip, OUTFIT_LAYERS, paintAt, rasterise, ROOM_LAYERS, setSkinLayers, skinLayered } from './layers';
import { makeSkinMaterial, TIER_FEATURES } from './skin';
import { chooseWear, OUTFITS, ROOM_WEAR, WIGS } from './wardrobe';

const lips = { x: 28, y: -66 };

describe('defaults', () => {
  test('an explicit value wins (0 too), then the outfit, then the room', () => {
    expect(chooseLayers({}, 'tshirt', null)).toEqual(NO_LAYERS);
    expect(chooseLayers({}, 'clown', 'circus')).toMatchObject({ facepaint: 1, rednose: 0.7, soot: 0, paintbeard: 0 });
    expect(chooseLayers({}, 'bridge', 'bridge').soot).toBeGreaterThan(0);
    expect(chooseLayers({}, 'suit', 'bridge').soot).toBe(ROOM_LAYERS.bridge!.soot);
    expect(chooseLayers({ soot: 0, facepaint: 2 }, 'bridge', 'bridge')).toMatchObject({ soot: 0, facepaint: 1 });
    for (const k of LAYER_KEYS) expect(chooseLayers({ [k]: 0 }, 'clown', 'bridge')[k]).toBe(0);
  });
  test('the bare head of the plain page and of the smoke renders has none', () => {
    expect(skinLayered(chooseLayers({}, chooseWear({}, null).outfit, null))).toBe(false);
  });
  test('the clown outfit brings its wig, and the circus room the outfit', () => {
    expect(ROOM_WEAR.circus).toEqual({ outfit: 'clown' });
    expect(chooseWear({}, 'circus')).toMatchObject({ outfit: 'clown', wig: 'clown', hat: 'none' });
    expect(chooseWear({ outfit: 'clown' }, 'hangar')).toMatchObject({ wig: 'clown', hat: 'none' });
    expect(chooseWear({ outfit: 'clown', wig: 'none' }, null).wig).toBe('none');
    expect(Object.keys(WIGS)).toContain(OUTFITS.clown!.wear!.wig);
    expect(Object.keys(OUTFIT_LAYERS)).toEqual(Object.keys(OUTFITS));
  });
});

describe('masks', () => {
  test('the smile lies over the lips, far past the mouth; brows above the eyes; nothing outside the face', () => {
    expect(paintAt(0, lips.y, lips)[1]).toBeGreaterThan(0.9);
    expect(paintAt(lips.x * 1.4, lips.y + 6, lips)[1]).toBeGreaterThan(0.9);
    expect(paintAt(0, 20, lips)).toEqual([1, 0, 0, 0]);
    expect(paintAt(31, 37.5, lips)[2]).toBeGreaterThan(0.9);
    expect(paintAt(30, 17, lips)[3]).toBeGreaterThan(0.9);
    expect(paintAt(0, -125, lips)).toEqual([0, 0, 0, 0]);
    expect(grimeAt(-38, -28)[0]).toBeGreaterThan(0.8);
    expect(grimeAt(0, 45)[1]).toBeGreaterThan(0.8);
  });
  test('an image of them, bottom row first', () => {
    const d = rasterise(16, (_, y) => [y > 0 ? 1 : 0, 0, 0, 1]);
    expect([d[0], d[3], d[4 * 16 * 15]]).toEqual([0, 255, 255]);
    expect(MASK.high).toBeGreaterThan(MASK.low);
  });
});

describe('on the skin', () => {
  test('the mask is found by the point at rest, so it moves with every face key', () => {
    const base = new THREE.MeshStandardMaterial();
    const u = layerUniforms();
    fillMasks(u, { ...lips, z: 20 });
    fillMasks(u, { ...lips, z: 20 }); // again: the old textures are dropped
    const frame = { eyeMid: new THREE.Vector3(), ipd: 0.06 };
    const m = makeSkinMaterial(base, TIER_FEATURES.low, frame, null, undefined, undefined, { uniforms: u });
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    m.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('vLayerRest = position;');
    expect(shader.fragmentShader).toContain('layerPaint');
    expect(shader.uniforms.layerAmount).toBe(u.layerAmount);
    expect(m.defines).toHaveProperty('SKIN_LAYERS');
    expect(m.customProgramCacheKey()).toContain('SKIN_LAYERS');
    const body = makeSkinMaterial(base, TIER_FEATURES.low, frame, null, undefined, undefined, { uniforms: u, body: true });
    expect(body.defines).toHaveProperty('SKIN_LAYERS_BODY');
    expect(makeSkinMaterial(base, TIER_FEATURES.low, frame, null).defines).not.toHaveProperty('SKIN_LAYERS');
    setSkinLayers(u, { ...NO_LAYERS, facepaint: 0.5, soot: 0.2, sweat: 0.1 });
    expect(u.layerAmount.value.toArray()).toEqual([0.5, 0.2, 0.1]);
  });
  test('cloth takes its grime once, on top of its own shader', () => {
    const m = new THREE.MeshStandardMaterial();
    let before = 0;
    m.onBeforeCompile = () => void before++;
    grimy(grimy(m, 1), 1);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as never, null as never);
    expect(before).toBe(1);
    expect(shader.uniforms.clothGrime).toBe(clothGrime);
    expect(shader.fragmentShader.match(/uniform float clothGrime/g)).toHaveLength(1);
    expect(m.customProgramCacheKey()).toContain('grime');
  });
});

describe('the nose', () => {
  test('sits on the frontmost point of his own', () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, -36, 39, 0, -36, 20, 30, -36, 80, 0, 40, 90], 3));
    const head = new THREE.Mesh(geo);
    expect(noseTip(head, new THREE.Vector3(), 60).toArray()).toEqual([0, -36, 39]);
    geo.setAttribute('position', new THREE.Float32BufferAttribute([50, 0, 0], 3));
    expect(noseTip(head, new THREE.Vector3(), 60).z).toBe(39);
    expect(clownNose(new THREE.Vector3(1, 2, 3), 0.01).position.toArray()).toEqual([1, 2, 3]);
  });
});
