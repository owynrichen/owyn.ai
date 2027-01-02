// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeBeardShells } from '../beard';
import { growBrows, makeBrows } from '../brows';
import { MORPHS_CHANGED } from '../facepulls';
import { hairShaved, setHairLook, setHairPaint, setReducedMotion, setupHair, setWind, WIND_PRESETS } from '../hair';
import { HAIR_LOOK } from '../hairlook';
import { eyeMid, growStrands, KIND, makeStrands, RootMorph, strandMesh } from '../strands';
import { compile, fakeRenderer } from './fake-webgl';
import { headMesh, synthHead } from './synth-head';

const get = (root: THREE.Object3D, n: string) => root.getObjectByName(n) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
const draw = (m: THREE.Object3D, renderer: THREE.WebGLRenderer) => m.onBeforeRender(renderer, null!, null!, null!, null!, null!);
const instances = (m: THREE.Mesh) => (m.geometry as THREE.InstancedBufferGeometry).instanceCount;

afterEach(() => {
  setHairLook(HAIR_LOOK);
  setReducedMotion(null);
  setWind(WIND_PRESETS.off);
  vi.useRealTimers();
});

describe('hair on a full head', () => {
  it('patches the card shaders, with melanin colour for neutral vertex colours', () => {
    const root = synthHead();
    const h = setupHair(root)!;
    expect(h.melanin).toBe(true);
    const core = get(root, 'hair').material;
    expect(core.defines).toHaveProperty('HAIR_MELANIN');
    expect(core.alphaToCoverage).toBe(true);
    const shader = compile(core, 'standard');
    expect(Object.keys(shader.uniforms)).toEqual(expect.arrayContaining(['hairBend', 'hairMel', 'hairWind']));
    expect(shader.vertexShader).toContain('hairSpringOffset(hf');
    expect(shader.fragmentShader).toContain('hairMelaninColour(mel)');
    const edge = get(root, 'hair-edge').material;
    expect(edge.defines).toHaveProperty('HAIR_EDGE');
    expect(edge.defines).toHaveProperty('HAIR_MELANIN');
    expect(edge.transparent).toBe(true);
    expect(edge.depthWrite).toBe(false);
    expect(compile(edge, 'standard').uniforms).toHaveProperty('hairCut');
    expect(core.customProgramCacheKey()).not.toBe(edge.customProgramCacheKey());
  });

  it('keeps painted vertex colours', () => {
    const root = synthHead();
    const c = get(root, 'hair').geometry.getAttribute('color');
    for (let i = 0; i < c.count; i++) c.setXYZ(i, 0.5, 0.2, 0.1);
    expect(setupHair(root)!.melanin).toBe(false);
  });

  it('shows the soft edge pass with a raised core cutoff', () => {
    const root = synthHead();
    const h = setupHair(root)!;
    expect(h.uniforms.hairCut.value).toBeCloseTo(0.4);
    h.setSoft(true);
    expect(h.edges.every((e) => e.visible)).toBe(true);
    // one draw for both faces of the see-through edges
    expect(h.edges.every((e) => (e.material as THREE.Material).forceSinglePass)).toBe(true);
    expect(h.uniforms.hairCut.value).toBeCloseTo(0.55);
    h.setSoft(false);
    expect(h.uniforms.hairCut.value).toBeCloseTo(0.4);
  });

  it('draws strands or cards according to the tier, and applies the look', () => {
    const root = synthHead();
    const h = setupHair(root)!;
    expect(h.shells).toBe(true);
    const facial = get(root, 'facial-hair');
    h.setBeard('mid');
    const strands = get(root, 'beard-strands'), shells = get(root, 'beard-shells');
    expect(strands.visible).toBe(true);
    expect(shells.visible).toBe(false);
    expect(facial.geometry.drawRange.count).toBe(0); // brow and lash cards replaced too
    expect(get(root, 'brow-strands').visible).toBe(true);
    const shown = instances(strands);
    setHairLook({ beardDensity: 0.1 });
    const renderer = fakeRenderer();
    const scalp = get(root, 'hair');
    draw(scalp, renderer); // the look changed: picked up on the next frame
    expect(instances(strands)).toBeLessThan(shown);
    const mid = instances(strands);
    h.setBeard('low'); // strands too: the fur shells read as noise (owyn-9ah.124)
    expect(strands.visible).toBe(true);
    expect(instances(strands)).toBe(mid); // no hair dropped, three segments
    expect(strands.geometry.getAttribute('position').count).toBe(7);
    // blended by each pixel's coverage, in one pass (two passes tint the beard): no shimmer (owyn-9ah.124)
    expect(strands.material).toMatchObject({ transparent: true, depthWrite: false, forceSinglePass: true });
    expect(shells.visible).toBe(false);
    h.setBeard('off');
    expect(strands.visible).toBe(false);
    expect(facial.geometry.drawRange.start).toBe(0);
    expect(facial.geometry.drawRange.count).toBe(Infinity);
    h.setMelanin('scalp', 0.5, 0.2);
    expect(h.uniforms.hairMel.value[0]!.x).toBeCloseTo(0.5 * HAIR_LOOK.hairDark);
  }, 30000);

  it('cuts cards shorter and turns them grey with the hair look', () => {
    const root = synthHead({ beard: false });
    const h = setupHair(root)!;
    h.setBeard('off');
    const mod = get(root, 'facial-hair').geometry.getAttribute('hairMod');
    const scalp = get(root, 'hair').geometry.getAttribute('hairMod');
    expect(scalp.getX(0)).toBeCloseTo(HAIR_LOOK.hairLength * HAIR_LOOK.hairSides); // the synthetic card sits at the side
    setHairLook({ hairLength: 0.3, grey: 0 });
    h.setBeard('off');
    expect(scalp.getX(0)).toBeCloseTo(0.3 * HAIR_LOOK.hairSides);
    expect(Array.from({ length: mod.count }, (_, i) => mod.getY(i)).every((g) => g === 0)).toBe(true);
    expect(h.shells).toBe(false);
  });

  it('holds still under reduced motion, follows the fixed clock and resets after a stall', () => {
    vi.useFakeTimers();
    const root = synthHead({ beard: false });
    const h = setupHair(root)!;
    const renderer = fakeRenderer(), scalp = get(root, 'hair');
    setReducedMotion(true);
    draw(scalp, renderer);
    expect(h.uniforms.hairGain.value).toBe(0);
    draw(scalp, renderer); // same frame
    setReducedMotion(false);
    h.setTime(42);
    renderer.info.render.frame++;
    draw(scalp, renderer);
    expect(h.uniforms.hairGain.value).toBe(1);
    expect(h.uniforms.hairTime.value).toBe(42);
    expect(h.uniforms.hairEyes.value[0]!.x).toBeCloseTo(0.03);
    h.update(new THREE.Matrix4());
    vi.advanceTimersByTime(5000);
    h.update(new THREE.Matrix4().makeTranslation(0.05, 0, 0));
    expect(h.uniforms.hairBend.value.every((b) => b.length() < 1e-9)).toBe(true);
  });

  it('asks the device about reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const h = setupHair(synthHead({ beard: false }))!;
    h.update(new THREE.Matrix4());
    expect(h.uniforms.hairGain.value).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe('strand drawing', () => {
  it('shades strands and undercoat, follows the face each frame and frees itself', () => {
    const head = headMesh();
    const root = new THREE.Group();
    root.add(head);
    const s = makeStrands(head, undefined, {}, 3000, HAIR_LOOK)!;
    s.setCount(3000);
    const shader = compile(s.mesh.material, 'standard');
    expect(shader.vertexShader).toContain('strandTexel(sTri.x');
    expect(shader.fragmentShader).toContain('RE_Direct_Strand(');
    expect(shader.uniforms).toHaveProperty('strandTex');
    const under = head.getObjectByName('beard-undercoat') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    expect(compile(under.material, 'standard').fragmentShader).toContain('coatNoise(q)');
    expect(s.mesh.material.customProgramCacheKey()).not.toBe(under.material.customProgramCacheKey());
    const coat = under.geometry.getAttribute('coat');
    expect(Math.max(...Array.from({ length: coat.count }, (_, i) => coat.getX(i)))).toBeGreaterThan(0.4);

    const renderer = fakeRenderer();
    renderer.setSize(100, 700);
    const uniforms = shader.uniforms;
    draw(s.mesh, renderer);
    expect(uniforms.strandViewH!.value).toBe(700);
    renderer.target = new THREE.WebGLRenderTarget(10, 33);
    head.morphTargetInfluences![0] = 1;
    const version = uniforms.strandTex!.value.version;
    draw(s.mesh, renderer);
    expect(uniforms.strandViewH!.value).toBe(33);
    expect(uniforms.strandTex!.value.version).toBeGreaterThan(version);
    s.mesh.raycast(new THREE.Raycaster(), []);
    under.raycast(new THREE.Raycaster(), []);

    head.geometry.dispatchEvent({ type: MORPHS_CHANGED } as never);
    draw(s.mesh, renderer);

    const freed = vi.fn();
    uniforms.strandTex!.value.addEventListener('dispose', freed);
    s.mesh.geometry.dispose();
    s.mesh.geometry.dispose();
    expect(freed).toHaveBeenCalledTimes(1);
    s.dispose();
    expect(head.children).toHaveLength(0);
  }, 30000);

  it('darkens the roots with the skin bake once it exists', () => {
    const head = headMesh();
    const set = growStrands(head, undefined, 300)!;
    const d = strandMesh(head, set, {}, 'x');
    const ao = d.mesh.geometry.getAttribute('sAo');
    d.bakeAo();
    expect(ao.getX(0)).toBe(1);
    const n = head.geometry.getAttribute('position').count;
    head.geometry.setAttribute('skinBake', new THREE.BufferAttribute(new Float32Array(3 * n).fill(0.25), 3));
    d.bakeAo();
    expect(ao.getX(0)).toBeCloseTo(0.25);
  });

  it('grows a moustache from its cards, stopping above the lip, and a hairline fringe from the scalp map', () => {
    const root = synthHead();
    const head = get(root, 'head'), facial = get(root, 'facial-hair');
    const n = head.geometry.getAttribute('position').count, pos = head.geometry.getAttribute('position');
    const dens = head.geometry.getAttribute('_beard') as THREE.BufferAttribute;
    const scalpMap = new Float32Array(n);
    for (let i = 0; i < n; i++) if (pos.getY(i) > 0.17 && pos.getZ(i) > 0.01) {
      scalpMap[i] = 1;
      dens.setX(i, 0.8);
    }
    head.geometry.setAttribute('_shellscalp', new THREE.BufferAttribute(scalpMap, 1));
    head.geometry.setAttribute('_beardlen', new THREE.BufferAttribute(new Float32Array(n).fill(0.006), 1));
    const set = growStrands(head, facial, 4000)!;
    const kinds = new Set(set.kind);
    expect(kinds).toContain(0);
    expect(kinds).toContain(1);
    expect(kinds).toContain(2);
    expect(set.grow.some((g) => g <= 1.15)).toBe(true);
    expect(Math.max(...set.coatScalp)).toBe(1);
  }, 30000);

  it('grows the draw a head asks for, and always the same one', () => {
    const roots = (seed?: number) => {
      const head = headMesh();
      if (seed !== undefined) head.userData.strandSeed = seed;
      return [...growStrands(head, undefined, 300)!.bary];
    };
    expect(roots()).toEqual(roots(62));
    expect(roots(2)).toEqual(roots(2));
    expect(roots(2)).not.toEqual(roots());
  });

  it('says nothing to grow when the maps are all zero', () => {
    const head = headMesh();
    (head.geometry.getAttribute('_beard') as THREE.BufferAttribute).array.fill(0);
    expect(growStrands(head)).toBeNull();
    expect(makeStrands(head, undefined, {}, 100, HAIR_LOOK)).toBeNull();
  });

  it('guesses the eye midpoint of a head without eye nodes', () => {
    const head = headMesh();
    const at = eyeMid(head, null);
    expect(at[1]).toBeGreaterThan(0.11);
    expect(at[2]).toBeGreaterThan(0.08);
    expect(new RootMorph(head, growStrands(head, undefined, 100)!).update([0])).toBe(false);
  });
});

describe('brows and lashes', () => {
  it('grows lashes along the lids that stay on them in a blink', () => {
    const root = synthHead({ beard: false });
    const head = get(root, 'head'), facial = get(root, 'facial-hair');
    const eyes = [new THREE.Vector3(0.03, 0.13, 0.07), new THREE.Vector3(-0.03, 0.13, 0.07)];
    const set = growBrows(head, facial, eyes)!;
    const lashes = Array.from(set.kind.keys()).filter((i) => set.kind[i] === KIND.lash);
    expect(lashes.length).toBeGreaterThan(40);
    const m = new RootMorph(head, set);
    for (const i of lashes) {
      const a = m.point(i, 0), eye = a.x > 0 ? eyes[0]! : eyes[1]!;
      expect(a.distanceTo(eye)).toBeLessThan(0.022);
      // the tips point away from the eyeball
      expect(m.point(i, 1).distanceTo(eye)).toBeGreaterThan(a.distanceTo(eye));
    }
    const brows = makeBrows(head, facial, eyes, {})!;
    brows.setLook(HAIR_LOOK); // nothing to do before a tier is chosen
    brows.setTier('low');
    expect(brows.mesh.visible).toBe(true);
    brows.setLook({ ...HAIR_LOOK, lashLength: 2 });
    const mod = brows.mesh.geometry.getAttribute('sMod');
    expect(mod.getX(lashes[0]!)).toBe(2);
    brows.setTier('off');
    expect(brows.mesh.visible).toBe(false);
    expect(makeBrows(head, undefined, eyes, {})).toBeNull();
    expect(growBrows(head, facial, eyes.slice(0, 1))).toBeNull();
  });
});

describe('beard fur shells', () => {
  it('needs the beard maps', () => {
    expect(makeBeardShells(headMesh({ beard: false }), {})).toBeNull();
    const zero = headMesh();
    (zero.geometry.getAttribute('_beard') as THREE.BufferAttribute).array.fill(0);
    expect(makeBeardShells(zero, {})).toBeNull();
  });

  it('draws more shells for a longer beard and takes the hair look per vertex', () => {
    const head = headMesh();
    const short = makeBeardShells(head, {})!;
    short.setCount(8);
    expect(instances(short.mesh)).toBe(8);
    const long = headMesh();
    const n = long.geometry.getAttribute('position').count;
    long.geometry.setAttribute('_beardlen', new THREE.BufferAttribute(new Float32Array(n).fill(0.009), 1));
    const l = makeBeardShells(long, {})!;
    l.setCount(8);
    expect(instances(l.mesh)).toBe(16);
    l.setCount(0);
    expect(l.mesh.visible).toBe(false);
    l.setLook({ ...HAIR_LOOK, beardLength: 0.5 });
    const mod = l.mesh.geometry.getAttribute('shellMod');
    const bearded = Array.from({ length: n }, (_, i) => i).filter((i) => long.geometry.getAttribute('_beard').getX(i) > 0);
    expect(Math.max(...bearded.map((i) => mod.getX(i)))).toBeLessThan(1);
    const shader = compile(l.mesh.material as THREE.Material, 'standard');
    expect(shader.vertexShader).toContain('hairSkinWind(');
    expect(shader.fragmentShader).toContain('shellMelanin(');
    expect((l.mesh.material as THREE.Material).customProgramCacheKey()).toContain('shells');
    expect(l.mesh.morphTargetInfluences).toBe(long.morphTargetInfluences);
  });

  it('takes only the grey on the scalp undercoat', () => {
    const head = headMesh();
    const n = head.geometry.getAttribute('position').count;
    head.geometry.setAttribute('_shellscalp', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
    const s = makeBeardShells(head, {})!;
    s.setLook({ ...HAIR_LOOK, beardLength: 0.5 });
    const mod = s.mesh.geometry.getAttribute('shellMod');
    expect(Math.min(...Array.from({ length: n }, (_, i) => mod.getX(i)))).toBe(1);
  });
});

describe('face paint', () => {
  it('shaves the beard from half paint up', () => {
    for (const [paint, shaved] of [[0, 0], [0.49, 0], [0.5, 1], [1, 1], [0.2, 0]] as const) {
      setHairPaint(paint);
      expect(hairShaved.value).toBe(shaved);
    }
    setHairPaint(0);
  });
});
