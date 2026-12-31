import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type MeshBasicNodeMaterial } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';
import { describe, expect, it, vi } from 'vitest';
import { makeBeardShells } from '../beard';
import { makeWigCap, setupHair } from '../hair';
import { clothGrime, fillMasks, grimy, layerUniforms } from '../layers';
import { blobMaterial } from '../blob-shadow';
import { heatMaterial } from '../scenedebug/heat';
import { makeOralMaterial } from '../oral';
import { Fire } from '../scenedebug/fire';
import { RoomView } from '../scenedebug/roomview';
import { bulbs, Show } from '../scenedebug/show';
import { makeSkinMaterial, patchAo, setWrinkles, TIER_FEATURES } from '../skin';
import { strandMesh } from '../strands';
import { fabric } from '../wear';
import { nodeMaterial, nodeObjects } from '.';
import { OwynLighting } from './lighting';

const lighting = (m: THREE.Material) => (m as MeshStandardNodeMaterial).setupLightingModel();

describe('node materials', () => {
  it('leaves a material without a patch to the renderer', () => {
    const m = new THREE.MeshStandardMaterial();
    expect(nodeMaterial(m)).toBe(m);
  });

  it('ports the AO bake, keeping the material class', () => {
    const m = new THREE.MeshStandardMaterial({ color: 0x123456, roughness: 0.3 });
    patchAo(m, 0.8);
    const n = nodeMaterial(m) as MeshStandardNodeMaterial;
    expect(n).toBeInstanceOf(MeshStandardNodeMaterial);
    expect([n.color.getHex(), n.roughness]).toEqual([0x123456, 0.3]);
    expect(lighting(n)).toBeInstanceOf(OwynLighting);
  });

  it('keeps the light dimmer where followLips writes it', () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    mesh.name = 'tongue';
    const m = makeOralMaterial(mesh, TIER_FEATURES.high);
    const n = nodeMaterial(m) as MeshPhysicalNodeMaterial;
    expect(n).toBeInstanceOf(MeshPhysicalNodeMaterial);
    expect(n.userData.oral).not.toBe(m.userData.oral);
    expect(n.userData.oral.oralLight.value).toBe(1);
    expect(n.colorNode && n.roughnessNode && n.normalNode).toBeTruthy();
  });

  /** runs a material's lighting hooks on stand-ins for the light: the node graph is built, not compiled */
  const shade = (m: THREE.Material, clearcoat = false) => {
    const sum = () => vec3(0).toVar() as any;
    const reflectedLight = { directDiffuse: sum(), directSpecular: sum(), indirectDiffuse: sum(), indirectSpecular: sum() };
    const model = lighting(m) as unknown as OwynLighting & { clearcoatSpecularDirect: unknown; clearcoatSpecularIndirect: unknown; sheenSpecularIndirect: unknown };
    if (clearcoat) Object.assign(model, { clearcoatSpecularDirect: sum(), clearcoatSpecularIndirect: sum() });
    Object.assign(model, { sheenSpecularDirect: sum(), sheenSpecularIndirect: sum(), multiScatteringCompensation: vec3(1) });
    const lightNode = { shadowNode: float(0.5), baseColorNode: vec3(1) };
    model.direct({ lightDirection: vec3(0, 0, 1), lightColor: vec3(1), lightNode, reflectedLight }, { object: { receiveShadow: true } } as never);
    model.ambientOcclusion({ context: { reflectedLight, ambientOcclusion: float(1).toVar() } } as never);
  };

  it('builds the light of teeth and tongue at every tier', () => {
    for (const name of ['teeth-upper', 'tongue'])
      for (const tier of ['high', 'low'] as const) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
        mesh.name = name;
        const n = nodeMaterial(makeOralMaterial(mesh, TIER_FEATURES[tier]));
        expect(() => shade(n)).not.toThrow();
      }
  });

  it('builds the eye shading, clearcoat and all, from the uniforms setupEyes fills', () => {
    const m = new THREE.MeshPhysicalMaterial({ clearcoat: 1 });
    patchAo(m);
    m.userData.eye = {
      eyeUpper: { value: new Float32Array(13) }, eyeLower: { value: new Float32Array(13) }, eyeCentreW: { value: new THREE.Vector3() },
      eyeBasisW: { value: new THREE.Matrix3() }, eyeOn: { value: new THREE.Vector3(1, 1, 1) }, eyeCorners: { value: new THREE.Vector2(-0.6, 0.6) },
    };
    expect(() => shade(nodeMaterial(m), true)).not.toThrow();
  });

  const skin = (tier: 'high' | 'mid' | 'low', map: boolean, eyeLines: boolean) => {
    const frame = { eyeMid: new THREE.Vector3(), ipd: 0.06, wrinkles: new THREE.DataTexture(), eyeLines };
    const base = new THREE.MeshStandardMaterial({ map: map ? new THREE.Texture() : null, normalMap: map ? new THREE.Texture() : null });
    return makeSkinMaterial(base, TIER_FEATURES[tier], frame, new THREE.Texture(), map ? undefined : new THREE.Color(1, 1, 1));
  };

  it('builds the skin at every tier, with and without the skin image and its normal map', () => {
    for (const tier of ['high', 'mid', 'low'] as const)
      for (const [map, eyeLines] of [[false, false], [true, false], [true, true]] as const) {
        const n = nodeMaterial(skin(tier, map, eyeLines)) as MeshPhysicalNodeMaterial;
        expect(n.roughnessNode).toBeTruthy();
        expect(() => shade(n)).not.toThrow();
      }
  });

  it('gives setWrinkles the uniforms the node material reads', () => {
    const n = nodeMaterial(skin('high', false, false));
    setWrinkles(n, { jawOpen: 1 });
    expect(n.userData.skinUniforms.skinLipsMeet.value).toBeLessThan(0.1);
    expect(n.userData.skinUniforms.skinLipsMeet.isUniformNode).toBe(true);
  });

  it('takes the position before skinning and the normal after it', () => {
    const n = nodeMaterial(skin('high', false, false)) as MeshPhysicalNodeMaterial;
    const object = { isSkinnedMesh: false }, geometry = { morphAttributes: {} };
    expect(() => n.setupPosition({ object, geometry } as never)).not.toThrow();
  });

  it('weaves every kind of cloth', () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>);
    for (const kind of ['hopsack', 'flannel', 'velvet']) {
      const m = new THREE.MeshStandardMaterial();
      m.name = `${kind}:x`;
      const n = nodeMaterial(fabric(m, 1)) as MeshStandardNodeMaterial;
      expect(n.colorNode && n.normalNode).toBeTruthy();
    }
    vi.restoreAllMocks();
  });

  it('weaves cloth, and leaves a plain fabric name alone', () => {
    const m = new THREE.MeshStandardMaterial();
    m.name = 'plain:button';
    expect(nodeMaterial(fabric(m, 1))).toBe(m);
  });

  /** builds a material's vertex and colour hooks on stand-ins for the node builder */
  const build = (m: THREE.Material, mesh: THREE.Object3D, morphs = {}) => {
    const n = m as unknown as { setupPosition(b: unknown): unknown; setupDiffuseColor(b: unknown): void };
    const geometry = (mesh as THREE.Mesh).geometry;
    const builder = { object: mesh, geometry: Object.assign(Object.create(geometry), { morphAttributes: morphs, hasAttribute: () => true }), isOpaque: () => false, context: {} };
    n.setupPosition(builder);
    n.setupDiffuseColor(builder);
  };

  const cards = () => {
    const g = new THREE.PlaneGeometry(0.1, 0.1, 1, 2);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(3 * g.getAttribute('position').count).fill(0.8), 3));
    const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const mat = new THREE.MeshStandardMaterial({ map, vertexColors: true, alphaTest: 0.4 });
    mat.name = 'x-hair';
    const root = new THREE.Group();
    for (const name of ['hair', 'facial-hair']) {
      const mesh = new THREE.Mesh(g.clone(), mat);
      mesh.name = name;
      root.add(mesh);
    }
    setupHair(root);
    const core = root.getObjectByName('hair') as THREE.Mesh;
    return { core, edge: core.children[0] as THREE.Mesh };
  };

  it('ports both hair passes, each with the melanin its GLSL compiles', () => {
    const { core, edge } = cards();
    for (const mesh of [core, edge]) {
      const n = nodeMaterial(mesh.material as THREE.Material) as MeshStandardNodeMaterial;
      expect(() => build(n, mesh)).not.toThrow();
      expect(() => shade(n)).not.toThrow();
      expect(n.alphaTest).toBe(0.4); // still set for the shadow pass
    }
    expect((core.material as THREE.Material).userData.hair.melanin).toBe(true);
    expect((edge.material as THREE.Material).userData.hair.melanin).toBe(true);
  });

  it('ports the beard shells and the wig cap', () => {
    const g = new THREE.PlaneGeometry(0.1, 0.1);
    const n = g.getAttribute('position').count;
    for (const [name, size] of [['_beard', 1], ['_beardflow', 3], ['_shellscalp', 1]] as const)
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(size * n).fill(1), size));
    const head = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    const uniforms = (cards().core.material as THREE.Material).userData.hair.uniforms;
    for (const mesh of [makeBeardShells(head, uniforms)!.mesh, makeWigCap(head, [0.1, 0.02])!]) {
      const m = nodeMaterial(mesh.material as THREE.Material);
      expect(m).not.toBe(mesh.material);
      const twin = m as unknown as { setupDiffuseColor(b: unknown): void };
      expect(() => (mesh.name === 'wig-cap' ? twin.setupDiffuseColor({ object: mesh, geometry: mesh.geometry, isOpaque: () => true }) : build(m, mesh))).not.toThrow();
    }
  });

  it('ports the strands and the undercoat', () => {
    const uniforms = (cards().core.material as THREE.Material).userData.hair.uniforms;
    const head = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshStandardMaterial());
    const f = (...v: number[]) => new Float32Array(v);
    const set = { count: 1, tri: f(0, 1, 2), bary: f(0.3, 0.3), p1: f(0, 0, 0.001), p2: f(0, 0, 0.002), look: f(1e-4, 1, 0, 0), verts: new Uint32Array([0, 1, 2]), faces: new Uint32Array([0, 1, 2]) };
    const { mesh } = strandMesh(head, set as never, uniforms, 'beard-strands');
    const n = nodeMaterial(mesh.material) as MeshStandardNodeMaterial;
    expect(() => build(n, mesh)).not.toThrow();
    expect(() => shade(n)).not.toThrow();
    // the ribbon goes off screen or through the camera from where the vertex stage put it
    expect(() => (n as unknown as { setupModelViewProjection(): unknown }).setupModelViewProjection()).not.toThrow();
    expect((n as unknown as { setupPositionView(): unknown }).setupPositionView()).toBeTruthy();

    const under = new THREE.MeshStandardMaterial({ transparent: true });
    under.userData.undercoat = { uniforms, local: { strandMorph: { value: 1 } } };
    const coat = nodeMaterial(under) as unknown as { setupDiffuseColor(b: unknown): void };
    expect(() => coat.setupDiffuseColor({ object: head, geometry: head.geometry, isOpaque: () => false })).not.toThrow();
  });

  it('ports the long hair: fine strands, cards, coarse cards and a dyed wig', () => {
    const uniforms = (cards().core.material as THREE.Material).userData.hair.uniforms;
    const local = {
      longTex: { value: new THREE.DataTexture() }, longViewH: { value: 800 }, longUnit: { value: 1 }, longCurl: { value: new THREE.Vector4() },
      longMore: { value: new THREE.Vector2(1, 8) }, longStretch: { value: 1 }, longWide: { value: 1 }, longEyeY: { value: 0 }, longBlend: { value: 1 }, longGrow: { value: 1 },
    };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshStandardMaterial());
    const tint = { hairTint: { value: new THREE.Vector4(1, 0, 0, 2) } };
    for (const [u, isCards, frizzy] of [[uniforms, false, false], [uniforms, true, false], [{ ...uniforms, ...tint }, true, true]] as const) {
      const m = new THREE.MeshStandardMaterial();
      m.userData.longHair = { uniforms: u, local, points: 12, cards: isCards, blend: !isCards, frizzy };
      const n = nodeMaterial(m) as MeshStandardNodeMaterial;
      expect(n).not.toBe(m);
      expect(() => build(n, mesh)).not.toThrow();
      expect(() => shade(n)).not.toThrow();
    }
  });

  it('ports paint, soot and sweat on the face and the body', () => {
    const frame = { eyeMid: new THREE.Vector3(), ipd: 0.06, wrinkles: new THREE.DataTexture(), eyeLines: false };
    for (const body of [false, true]) {
      const base = new THREE.MeshStandardMaterial();
      const m = makeSkinMaterial(base, TIER_FEATURES.high, frame, new THREE.Texture(), new THREE.Color(1, 1, 1), undefined, { uniforms: layerUniforms(), body });
      const n = nodeMaterial(m) as MeshPhysicalNodeMaterial;
      const colour = n as unknown as { setupDiffuseColor(b: unknown): void };
      expect(() => colour.setupDiffuseColor({ object: {}, geometry: { hasAttribute: () => false, morphAttributes: {} }, isOpaque: () => true })).not.toThrow();
      expect(n.roughnessNode && n.normalNode).toBeTruthy();
    }
  });

  it('dirties cloth, woven or not', () => {
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>);
    for (const name of ['hopsack:x', 'plain:button']) {
      const m = new THREE.MeshStandardMaterial();
      m.name = name;
      const n = nodeMaterial(grimy(fabric(m, 1), 1)) as MeshStandardNodeMaterial;
      expect(n).not.toBe(m);
      expect(n.roughnessNode).toBeTruthy();
      const colour = n as unknown as { setupDiffuseColor(b: unknown): void };
      expect(() => colour.setupDiffuseColor({ object: {}, geometry: { hasAttribute: () => false, morphAttributes: {} }, isOpaque: () => true })).not.toThrow();
    }
    vi.restoreAllMocks();
  });

  it('follows dirt and masks that change after the material is built', () => {
    type Node = { updateType: string; value: unknown; update(f: object): void; traverse(f: (n: Node) => void): void };
    const refresh = (root: unknown) => {
      const values: unknown[] = [];
      (root as Node).traverse((c) => {
        if (c.updateType !== 'render') return;
        c.update({});
        values.push(c.value);
      });
      return values;
    };
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture() as THREE.Texture<HTMLImageElement>);
    const cloth = new THREE.MeshStandardMaterial();
    cloth.name = 'plain:button';
    const dirty = nodeMaterial(grimy(fabric(cloth, 1), 1)) as MeshStandardNodeMaterial;
    clothGrime.value = 0.7;
    expect(refresh(dirty.roughnessNode)).toContain(0.7);
    clothGrime.value = 0;

    const uniforms = layerUniforms();
    const frame = { eyeMid: new THREE.Vector3(), ipd: 0.06, wrinkles: new THREE.DataTexture(), eyeLines: false };
    const skin = makeSkinMaterial(new THREE.MeshStandardMaterial(), TIER_FEATURES.high, frame, new THREE.Texture(), new THREE.Color(1, 1, 1), undefined, { uniforms });
    const m = nodeMaterial(skin) as MeshPhysicalNodeMaterial;
    fillMasks(uniforms, { x: 28, y: -66, z: 0 });
    expect(refresh(m.roughnessNode)).toContain(uniforms.layerGrime.value);
    vi.restoreAllMocks();
  });

  it('ports the floor shadows and the heat map', () => {
    const shadow = blobMaterial(0.85, 1.6);
    const n = nodeMaterial(shadow) as MeshBasicNodeMaterial;
    expect(n.isMeshBasicNodeMaterial && n.transparent && !n.depthWrite).toBe(true);
    expect((n as unknown as THREE.ShaderMaterial).uniforms).toBe(shadow.uniforms);
    // the legs fade it as a foot lifts
    const dark = n.opacityNode as unknown as { traverse(f: (c: { updateType: string; value: unknown; update(f: object): void }) => void): void };
    shadow.uniforms.dark!.value = 0.2;
    const values: unknown[] = [];
    dark.traverse((c) => {
      if (c.updateType !== 'render') return;
      c.update({});
      values.push(c.value);
    });
    expect(values).toContain(0.2);

    const heat = nodeMaterial(heatMaterial(6)) as MeshBasicNodeMaterial;
    expect(heat.isMeshBasicNodeMaterial && heat.polygonOffset && !heat.toneMapped).toBe(true);
    expect(heat.colorNode && heat.opacityNode).toBeTruthy();
  });

  it('ports the rooms: firelight or spot pools on the set, and the lens blur', () => {
    type Node = { updateType: string; value: unknown; update(f: object): void; traverse(f: (n: Node) => void): void };
    const model = () => ({ scene: new THREE.Group().add(new THREE.Mesh(new THREE.PlaneGeometry())), atlas: new THREE.Texture() });
    const fake = { object: {}, geometry: { hasAttribute: () => false, morphAttributes: {} }, isOpaque: () => true };
    for (const show of [false, true]) {
      const view = new RoomView(model(), 0.25, undefined, [0, -1, -2], show, -1.2, false);
      const set = nodeMaterial(view.material) as MeshBasicNodeMaterial;
      expect(set).not.toBe(view.material);
      expect(set.map).toBe(view.material.map);
      const colour = set as unknown as { setupDiffuseColor(b: unknown): void };
      expect(() => colour.setupDiffuseColor(fake)).not.toThrow();

      const quad = (view as unknown as { quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> }).quad;
      const blur = nodeMaterial(quad.material) as MeshBasicNodeMaterial;
      // the room keeps writing to the quad's material
      expect((blur as unknown as THREE.ShaderMaterial).uniforms).toBe(quad.material.uniforms);
      quad.material.uniforms.time!.value = 4.5;
      const values: unknown[] = [];
      (blur.colorNode as unknown as Node).traverse((c) => {
        if (c.updateType !== 'render') return;
        c.update({});
        values.push(c.value);
      });
      expect(values).toContain(4.5);
    }
  });

  it('ports the fire and the show, a quad for each point', () => {
    type Node = { updateType: string; update(f: object): void; getChildren(): Iterable<Node> };
    // once each: Node.traverse goes down every path, and these graphs share a lot
    const refresh = (node: Node, seen: Set<Node>) => {
      if (seen.has(node)) return;
      seen.add(node);
      if (node.updateType === 'render') node.update({});
      for (const child of node.getChildren()) refresh(child, seen);
    };
    for (const screen of [false, true]) {
      const fire = new Fire([0, 0, 0]), show = new Show();
      const root = new THREE.Group().add(fire.group, show.group);
      nodeObjects(root, screen);
      const counts: number[] = [];
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        expect((o as THREE.Points).isPoints).toBeFalsy();
        if (!m.isMesh) return;
        const material = m.material as MeshBasicNodeMaterial;
        expect(material.isMeshBasicNodeMaterial).toBe(true);
        const g = m.geometry as THREE.InstancedBufferGeometry;
        if (g.isInstancedBufferGeometry) counts.push(g.instanceCount);
        for (const node of [material.colorNode, material.opacityNode, material.vertexNode] as unknown as Array<Node | null>)
          if (node) refresh(node, new Set());
      });
      expect(counts.sort((a, b) => a - b)).toEqual([14, 48, bulbs().length]);
    }
  });

  it('marks every twin so that a still mesh gets its uniforms refreshed', () => {
    const m = new THREE.MeshStandardMaterial();
    patchAo(m);
    expect((nodeMaterial(m) as unknown as { refreshNode: { isNode: boolean } }).refreshNode.isNode).toBe(true);
  });
});
