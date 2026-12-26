// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraHelp, cameraQuery, DEFAULT_CAMERA_CONFIG } from '../camera';
import { projectToImage } from '../camera/debug-math';
import { DEFAULT_HEAD_URL, fetchModels, headUrl, parseHeadGlb } from '../head';
import { followLips, isOral, makeOralMaterial, mouthLight, papillaeTile } from '../oral';
import { faceFrame, headWrinkles, makeSkinMaterial, patchAo, setWrinkles, TIER_FEATURES } from '../skin';
import { compile } from './fake-webgl';
import { synthHead } from './synth-head';

const scene = vi.hoisted(() => ({ next: null as unknown }));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    setMeshoptDecoder() {
      return this;
    }
    async parseAsync() {
      return { scene: scene.next };
    }
  },
}));
afterEach(() => vi.unstubAllGlobals());

describe('skin material', () => {
  const root = synthHead({ hair: false, beard: false });
  const head = root.getObjectByName('head') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  const frame = faceFrame(root)!;
  const wrinkles = headWrinkles(head, frame);
  const detail = new THREE.Texture();

  it('measures the face by its eyes', () => {
    expect(frame.ipd).toBeCloseTo(0.06);
    expect(frame.eyeMid.y).toBeCloseTo(0.13);
    expect(faceFrame(new THREE.Group())).toBeNull();
    expect(headWrinkles(head, frame)).toBe(wrinkles);
  });

  it('compiles each tier into the shader it asks for', () => {
    const high = makeSkinMaterial(head.material, TIER_FEATURES.high, frame, detail);
    expect(Object.keys(high.defines!)).toEqual(expect.arrayContaining(['SKIN_SSS', 'SKIN_DETAIL', 'SKIN_WRINKLE', 'SKIN_AO', 'SKIN_DUAL', 'SKIN_TRANS']));
    expect(high.sheen).toBe(0.25);
    expect(high.map).toBe(head.material.map);
    const s = compile(high);
    expect(s.uniforms.skinWrinkle!.value).toBe(wrinkles);
    expect(s.fragmentShader).toContain('RE_Direct_Skin(');
    expect(s.fragmentShader).toContain('skinShadowTint(');
    expect(s.fragmentShader).toContain('skinWrinkleSlope');
    expect(s.vertexShader).toContain('vSkinRest = position');

    const low = makeSkinMaterial(head.material, TIER_FEATURES.low, frame, null, new THREE.Color(0xff0000));
    expect(low.defines).toHaveProperty('SKIN_WRAP');
    expect(low.defines).not.toHaveProperty('SKIN_DETAIL');
    expect(low.defines).not.toHaveProperty('SKIN_WRINKLE');
    expect(low.map).toBeNull();
    expect(low.color.getHex()).toBe(0xff0000);
    expect(compile(low).vertexShader).not.toContain('vSkinRest');
    expect(low.customProgramCacheKey()).not.toBe(high.customProgramCacheKey());
  });

  it("wears the head's own relief wherever it shows detail, never on clay", () => {
    const base = head.material.clone();
    base.normalMap = new THREE.Texture();
    base.normalScale.set(0.5, 0.5);
    const m = makeSkinMaterial(base, TIER_FEATURES.high, frame, detail);
    expect(m.normalMap).toBe(base.normalMap);
    expect(m.normalScale.x).toBe(0.5);
    expect(makeSkinMaterial(base, TIER_FEATURES.low, frame, null).normalMap).toBeNull();
    expect(makeSkinMaterial(base, TIER_FEATURES.high, frame, detail, new THREE.Color()).normalMap).toBeNull();
  });

  it("leaves the lines round the eyes to the head's own relief where that has them", () => {
    const base = head.material.clone();
    base.normalMap = new THREE.Texture();
    const own = makeSkinMaterial(base, TIER_FEATURES.high, frame, detail);
    const baked = makeSkinMaterial(base, TIER_FEATURES.high, { ...frame, eyeLines: true }, detail);
    expect(own.defines).not.toHaveProperty('SKIN_EYE_LINES_BAKED');
    expect(baked.defines).toHaveProperty('SKIN_EYE_LINES_BAKED');
    expect(compile(baked).fragmentShader).toContain('normalScale * ( 1.0 + skinEyeLines )');
    expect(compile(own).fragmentShader).not.toContain('normalScale * ( 1.0 + skinEyeLines )');
    expect(makeSkinMaterial(base, TIER_FEATURES.high, { ...frame, eyeLines: true }, detail, new THREE.Color()).defines).not.toHaveProperty('SKIN_EYE_LINES_BAKED');
    head.userData.eyeLines = 1;
    expect(faceFrame(root)!.eyeLines).toBe(true);
    delete head.userData.eyeLines;
  });

  it('drives the wrinkles from the face weights, only on a wrinkled skin', () => {
    const m = makeSkinMaterial(head.material, TIER_FEATURES.high, frame, detail);
    setWrinkles(m, { browInnerUp: 1, mouthSmileLeft: 1 });
    expect(m.userData.skinUniforms.skinWrinkleM.value.x).toBe(1);
    expect(m.userData.skinUniforms.skinWrinkleL.value.w).toBe(1);
    expect(m.userData.skinUniforms.skinWrinkleR.value.w).toBeCloseTo(0.35);
    const plain = makeSkinMaterial(head.material, TIER_FEATURES.low, { eyeMid: frame.eyeMid, ipd: frame.ipd }, null);
    setWrinkles(plain, { browInnerUp: 1 });
    expect(plain.userData.skinUniforms.skinWrinkleM.value.x).toBe(1 - 1);
    setWrinkles(new THREE.MeshBasicMaterial(), {});
  });

  it('adds baked occlusion to another material, keeping its own patches', () => {
    const m = new THREE.MeshStandardMaterial();
    const own = vi.fn();
    m.onBeforeCompile = own;
    patchAo(m, 0.8);
    const s = compile(m, 'standard');
    expect(own).toHaveBeenCalled();
    expect(s.fragmentShader).toContain('mix( 1.0, vAoBake, 0.80 )');
    expect(s.vertexShader).toContain('vAoBake = aoBake');
    expect(m.customProgramCacheKey()).toContain('ao-bake:0.8');
  });
});

describe('teeth and tongue', () => {
  const root = synthHead({ hair: false, beard: false });
  const part = (n: string) => root.getObjectByName(n) as THREE.Mesh;

  it('are the meshes that carry the mouth attribute', () => {
    expect(isOral(part('teeth-upper'))).toBe(true);
    expect(isOral(part('tongue'))).toBe(true);
    expect(isOral(part('head'))).toBe(false);
  });

  it('get a tooth or tongue shader by feature', () => {
    const teeth = makeOralMaterial(part('teeth-upper'), TIER_FEATURES.high);
    const tongue = makeOralMaterial(part('tongue'), TIER_FEATURES.low);
    expect(teeth.ior).toBe(1.5);
    expect(tongue.ior).toBe(1.4);
    expect(tongue.defines).toHaveProperty('ORAL_TONGUE');
    expect(tongue.defines).not.toHaveProperty('ORAL_SSS');
    expect(teeth.defines).toHaveProperty('ORAL_DETAIL');
    const s = compile(teeth);
    expect(s.fragmentShader).toContain('RE_Direct_Oral(');
    expect(s.vertexShader).toContain('vMouth = _mouth');
    expect(s.uniforms.oralTile!.value).toBe(papillaeTile());
    expect(teeth.customProgramCacheKey()).not.toBe(tongue.customProgramCacheKey());
  });

  it('get light only as the lips part', () => {
    const at = (w: Record<string, number>) => mouthLight((k) => w[k] ?? 0, Object.keys(w));
    expect(at({})).toBeCloseTo(0.45);
    expect(at({ jawOpen: 1 })).toBe(1);
    expect(at({ lipSeal: 1, jawOpen: 0.1 })).toBeCloseTo(0.45);
    expect(at({ viseme_aa: 0.4 })).toBeGreaterThan(at({ viseme_U: 0.4 }));
    expect(at({ viseme_PP: 1, other: 1 })).toBeCloseTo(0.45);
  });

  it('follow the head as it is drawn', () => {
    const head = part('head'), teeth = part('teeth-upper');
    followLips(teeth, head);
    const material = makeOralMaterial(teeth, TIER_FEATURES.high);
    const light = () => {
      teeth.onBeforeRender(null!, null!, null!, null!, material, null!);
      return material.userData.oral.oralLight.value;
    };
    expect(light()).toBeCloseTo(0.45);
    head.morphTargetInfluences![head.morphTargetDictionary!.jawOpen!] = 1;
    expect(light()).toBe(1);
    teeth.onBeforeRender(null!, null!, null!, null!, new THREE.MeshBasicMaterial(), null!);
  });
});

describe('head loading', () => {
  it('parses a GLB into the scene, its morph bindings and hair, after an edit', async () => {
    const root = synthHead({ beard: false });
    scene.next = root;
    const edit = vi.fn();
    const { scene: out, morphs, hair } = await parseHeadGlb(new ArrayBuffer(0), '/models/', edit);
    expect(out).toBe(root);
    expect(edit).toHaveBeenCalledWith(root);
    expect(morphs.get('jawOpen')!.map(([m]) => m.name)).toEqual(['head']);
    expect(hair).not.toBeNull();
    expect((root.getObjectByName('hair') as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.alphaToCoverage).toBe(true);
  });

  it('lists only well-named models, and nothing when the server cannot', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ models: [{ name: 'head' }, { name: '../x' }] }));
    expect(await fetchModels()).toEqual([{ name: 'head' }]);
    vi.stubGlobal('fetch', async () => Response.json({}));
    expect(await fetchModels()).toBeNull();
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
    expect(await fetchModels()).toBeNull();
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    expect(await fetchModels()).toBeNull();
    expect(headUrl(null, null)).toBe(DEFAULT_HEAD_URL);
  });
});

describe('camera debug text', () => {
  it('says how to allow the camera in each browser', () => {
    expect(cameraHelp('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1')).toContain('iPhone/iPad');
    expect(cameraHelp('Mozilla/5.0 (Macintosh) AppleWebKit Version/17 Mobile/15E148 Safari/604.1')).toContain('iPhone/iPad');
    expect(cameraHelp('Chrome/130 Safari/537 Edg/130', 'kiosk.local')).toContain('left of kiosk.local');
    expect(cameraHelp('Macintosh Version/17 Safari/605')).toContain('Safari menu');
    expect(cameraHelp('Firefox/131')).toContain('site settings');
  });

  it('puts only the non-default settings in the kiosk URL', () => {
    const q = new URLSearchParams(cameraQuery({ ...DEFAULT_CAMERA_CONFIG, flipX: false, scale: 2, faceWidthM: 0.14, screenWidthCm: 52, maxFps: 8 }));
    expect(Object.fromEntries(q)).toMatchObject({ camflip: '0', camscale: '2', camface: '0.14', camscreencm: '52', camfps: '8' });
    expect(new URLSearchParams(cameraQuery({ ...DEFAULT_CAMERA_CONFIG, dpi: 220 })).get('camdpi')).toBe('220');
    expect(projectToImage({ x: 0, y: 0, z: -5 }, { x: 0, y: 0, z: 0 }, 1, DEFAULT_CAMERA_CONFIG)).toBeNull();
    expect(projectToImage({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1, { ...DEFAULT_CAMERA_CONFIG, scale: 0, offset: { x: 0, y: 0, z: 0 } })).toEqual({ u: 0.5, v: 0.5 });
  });
});
