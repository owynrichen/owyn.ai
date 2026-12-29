// A modelled room (tools/blender/rooms.py): its mesh with the baked atlas, drawn by the page's camera into a small
// target, blurred like a portrait lens and put up as the scene's background. So it has real depth (parallax) and costs
// no lighting. See docs/architecture/client.md "Rooms".
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset } from '../assets';
import { Fire, flicker } from './fire';
import { roomUrl } from './rooms';
import { Show } from './show';

/** what the set's material does besides showing its picture, for the node material (src/tsl/room.ts) */
export type RoomPatch =
  | { glow: { value: number }; eyeAt: THREE.Vector3; fireAt: THREE.Vector3 }
  | { spotFrom: THREE.Vector3[]; spotAlong: THREE.Vector3[]; spotColour: THREE.Color[] };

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
// the air over a fire: where it is (uv), how wide and high, and how far it bends the picture
uniform vec4 heat;
uniform float bend;
uniform float time;
varying vec2 vUv;
void main() {
  vec2 at = vUv;
  if (bend > 0.0) {
    vec2 d = (vUv - heat.xy) / heat.zw;
    float over = smoothstep(1.0, 0.2, abs(d.x)) * smoothstep(0.1, 0.4, d.y) * smoothstep(1.0, 0.5, d.y);
    at.x += bend * over * (sin(d.y * 23.0 - time * 7.0 + 3.0 * sin(d.x * 4.0 + time * 1.3)) + 0.5 * sin(d.y * 41.0 - time * 11.0 + d.x * 9.0));
  }
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${TAPS}; i++) {
    float r = sqrt((float(i) + 0.5) / ${TAPS}.0);
    float a = float(i) * 2.39996323;
    sum += texture2D(map, at + radius * r * vec2(cos(a), sin(a))).rgb;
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
  private fire: Fire | null = null;
  private glow = { value: 0 };
  private show: Show | null = null;

  /** `blur`: disk radius in degrees; `scale`: of the drawing buffer */
  constructor(
    model: RoomModel,
    private blur: number,
    private scale = 0.5,
    fire?: [number, number, number],
    show?: boolean,
    /** the set's floor (metres from the eyes) */
    private floor = 0,
    /** false: the fire itself is drawn with him (src/props.ts); here only its light on the set flickers */
    drawFire = true,
  ) {
    // the atlas is already tone mapped
    this.material = new THREE.MeshBasicMaterial({ map: model.atlas, side: THREE.DoubleSide });
    model.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = this.material;
    });
    this.scene.add(model.scene);
    if (fire) {
      if (drawFire) {
        this.fire = new Fire(fire);
        this.scene.add(this.fire.group);
      }
      // the baked firelight flickers with the fire, the more the nearer a surface is to it
      this.material.userData.roomPatch = { glow: this.glow, eyeAt: this.scene.position, fireAt: new THREE.Vector3(...fire) } satisfies RoomPatch;
      this.material.onBeforeCompile = (shader) => {
        shader.uniforms.glow = this.glow;
        shader.uniforms.eyeAt = { value: this.scene.position };
        shader.uniforms.fireAt = { value: new THREE.Vector3(...fire) };
        shader.vertexShader = `uniform vec3 fireAt;\nuniform vec3 eyeAt;\nvarying float vNear;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\nvNear = 1.0 / (1.0 + 0.6 * dot((modelMatrix * vec4(position, 1.0)).xyz - eyeAt - fireAt, (modelMatrix * vec4(position, 1.0)).xyz - eyeAt - fireAt));');
        shader.fragmentShader = `uniform float glow;\nvarying float vNear;\n${shader.fragmentShader}`.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= 1.0 + glow * vNear;');
      };
    }
    if (show) {
      this.show = new Show();
      this.scene.add(this.show.group);
      this.show.tint(this.material);
    }
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ uniforms: { map: { value: this.sharp.texture }, radius: { value: new THREE.Vector2() }, heat: { value: new THREE.Vector4() }, bend: { value: 0 }, time: { value: 0 } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: BLUR, depthTest: false, depthWrite: false, userData: { roomBlur: true } }),
    );
  }

  /** the `roomlight` setting */
  dim(level: number) {
    this.material.color.setScalar(level);
    this.show?.dim(level);
  }

  /** `eye`: the world point between his eyes, the room's origin; `still`: reduced motion */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, eye: THREE.Vector3, time = 0, still = false, stand: number | null = null) {
    this.scene.position.copy(eye);
    // head to foot, he stands on the set's floor
    if (stand !== null) this.scene.position.y += stand - this.floor;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * this.scale)), h = Math.max(1, Math.round(this.size.y * this.scale));
    if (this.sharp.width !== w || this.sharp.height !== h) {
      this.sharp.setSize(w, h);
      this.soft.setSize(w, h);
    }
    this.glow.value = still ? 0 : 1.6 * (flicker(time) - 1);
    if (this.fire) {
      // reduced motion: slow flames, a steady light and still air
      const t = still ? performance.now() / 4000 : time;
      this.fire.update(t, h, still);
      this.glow.value = still ? 0 : 1.6 * (flicker(t) - 1);
      this.shimmer(camera, t, still);
    }
    this.show?.update(time, h, this.scene.position, still);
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

  /** where the hot air over the drum is in the picture */
  private shimmer(camera: THREE.PerspectiveCamera, time: number, still: boolean) {
    const u = this.quad.material.uniforms;
    u.bend!.value = still ? 0 : 0.0025;
    u.time!.value = time;
    camera.updateMatrixWorld();
    const foot = this.fire!.group.position.clone().add(this.scene.position);
    const top = foot.clone().setY(foot.y + 0.9).project(camera);
    const side = foot.clone().setX(foot.x + 0.22).project(camera);
    foot.project(camera);
    u.heat!.value.set((foot.x + 1) / 2, (foot.y + 1) / 2, Math.max(1e-3, Math.abs(side.x - foot.x) / 2), Math.max(1e-3, (top.y - foot.y) / 2));
  }

  dispose(scene: THREE.Scene) {
    if (scene.background === this.soft.texture) scene.background = this.behind;
    this.fire?.group.removeFromParent();
    this.fire?.dispose();
    this.show?.group.removeFromParent();
    this.show?.dispose();
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.material.map!.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
    this.sharp.dispose();
    this.soft.dispose();
  }
}
