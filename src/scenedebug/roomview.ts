// A modelled room (tools/blender/rooms.py): its mesh with the baked atlas, drawn by the page's camera into a small
// target, blurred like a portrait lens and put up as the scene's background. So it has real depth (parallax) and costs
// no lighting. See docs/architecture/client.md "Rooms".
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset } from '../assets';
import { roomUrl } from './rooms';

export type RoomModel = { scene: THREE.Object3D; atlas: THREE.Texture };

export async function loadModel(id: string): Promise<RoomModel> {
  const [gltf, atlas] = await Promise.all([new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(asset(roomUrl(id, 'glb'))), new THREE.TextureLoader().loadAsync(asset(roomUrl(id)))]);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.flipY = false; // glTF's texture coordinates
  atlas.anisotropy = 4;
  return { scene: gltf.scene, atlas };
}

const TAPS = 40;
const BLUR = `
uniform sampler2D map;
uniform vec2 radius;
varying vec2 vUv;
void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${TAPS}; i++) {
    float r = sqrt((float(i) + 0.5) / ${TAPS}.0);
    float a = float(i) * 2.39996323;
    sum += texture2D(map, vUv + radius * r * vec2(cos(a), sin(a))).rgb;
  }
  gl_FragColor = vec4(sum / ${TAPS}.0, 1.0);
}`;

const target = () => {
  const t = new THREE.WebGLRenderTarget(1, 1, { colorSpace: THREE.SRGBColorSpace });
  return t;
};

export class RoomView {
  readonly scene = new THREE.Scene();
  readonly material: THREE.MeshBasicMaterial;
  private sharp = target();
  private soft = target();
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private lens = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = new THREE.Vector2();
  private behind: THREE.Scene['background'] = null;

  /** `blur`: disk radius in degrees; `scale`: of the drawing buffer */
  constructor(
    model: RoomModel,
    private blur: number,
    private scale = 0.5,
  ) {
    // the atlas is already tone mapped
    this.material = new THREE.MeshBasicMaterial({ map: model.atlas, side: THREE.DoubleSide });
    model.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = this.material;
    });
    this.scene.add(model.scene);
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ uniforms: { map: { value: this.sharp.texture }, radius: { value: new THREE.Vector2() } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: BLUR, depthTest: false, depthWrite: false }),
    );
  }

  /** `eye`: the world point between his eyes, the room's origin */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, eye: THREE.Vector3) {
    this.scene.position.copy(eye);
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * this.scale)), h = Math.max(1, Math.round(this.size.y * this.scale));
    if (this.sharp.width !== w || this.sharp.height !== h) {
      this.sharp.setSize(w, h);
      this.soft.setSize(w, h);
    }
    const r = (this.blur / camera.fov) * h;
    this.quad.material.uniforms.radius!.value.set(r / w, r / h);
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.sharp);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(this.soft);
    renderer.render(this.quad, this.lens);
    renderer.setRenderTarget(was);
    if (scene.background !== this.soft.texture) {
      this.behind = scene.background;
      scene.background = this.soft.texture;
    }
  }

  dispose(scene: THREE.Scene) {
    if (scene.background === this.soft.texture) scene.background = this.behind;
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.material.map!.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
    this.sharp.dispose();
    this.soft.dispose();
  }
}
