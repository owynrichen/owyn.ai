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

/** A plain floor from in front of the camera to the set's back wall, darker toward the walls, with boards. */
function groundMesh(y: number, { colour, planks, far = 3 }: { colour: string; planks?: boolean; far?: number }) {
  const material = new THREE.ShaderMaterial({
    uniforms: { base: { value: new THREE.Color(colour) }, planks: { value: planks ? 1 : 0 }, level: { value: 1 } },
    vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 base; uniform float planks; uniform float level; varying vec3 vAt;
      float noise(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
      void main() {
        float board = floor(vAt.x / 0.14);
        float run = vAt.z / 1.1 + noise(board) * 7.0;
        float wood = 0.75 + 0.5 * noise(board * 31.0 + floor(run)) + 0.12 * sin(vAt.x * 260.0 + 3.0 * sin(vAt.z * 7.0 + board));
        float gap = 1.0 - 0.45 * (step(fract(vAt.x / 0.14), 0.025) + step(fract(run), 0.006));
        float wall = mix(1.0, 0.45 + 0.55 * smoothstep(-3.0, -1.8, vAt.z), planks);
        float side = 1.0 - 0.5 * smoothstep(1.2, 3.5, abs(vAt.x));
        gl_FragColor = vec4(base * mix(1.0, wood * gap, planks) * wall * side * level, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 4 + far).rotateX(-Math.PI / 2).translate(0, 0, (4 - far) / 2), material);
  mesh.position.y = y - 0.015; // under what the bake has of its floor
  return mesh;
}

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
  private ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  /** `blur`: disk radius in degrees; `scale`: of the drawing buffer */
  constructor(
    model: RoomModel,
    private blur: number,
    private scale = 0.5,
    fire?: [number, number, number],
    show?: boolean,
    /** the set's floor (metres from the eyes), and one to draw where the bake has none */
    private floor = 0,
    ground?: { colour: string; planks?: boolean; far?: number },
  ) {
    // the atlas is already tone mapped
    this.material = new THREE.MeshBasicMaterial({ map: model.atlas, side: THREE.DoubleSide });
    model.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = this.material;
    });
    this.scene.add(model.scene);
    if (ground) {
      this.ground = groundMesh(floor, ground);
      this.scene.add(this.ground);
    }
    if (fire) {
      this.fire = new Fire(fire);
      this.scene.add(this.fire.group);
      // the baked firelight flickers with the fire, the more the nearer a surface is to it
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
      new THREE.ShaderMaterial({ uniforms: { map: { value: this.sharp.texture }, radius: { value: new THREE.Vector2() } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: BLUR, depthTest: false, depthWrite: false }),
    );
  }

  /** the `roomlight` setting */
  dim(level: number) {
    this.material.color.setScalar(level);
    if (this.ground) this.ground.material.uniforms.level!.value = level;
    this.show?.dim(level);
  }

  /** `eye`: the world point between his eyes, the room's origin; `still`: reduced motion */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, eye: THREE.Vector3, time = 0, still = false, stand: number | null = null) {
    this.scene.position.copy(eye);
    // head to foot, he stands on the set's floor
    if (stand !== null) this.scene.position.y += stand - this.floor;
    if (this.ground) this.ground.visible = stand !== null;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * this.scale)), h = Math.max(1, Math.round(this.size.y * this.scale));
    if (this.sharp.width !== w || this.sharp.height !== h) {
      this.sharp.setSize(w, h);
      this.soft.setSize(w, h);
    }
    if (this.fire) {
      this.fire.update(time, h);
      this.glow.value = 1.6 * (flicker(time) - 1);
    }
    this.show?.update(time, h, eye, still);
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
    this.fire?.group.removeFromParent();
    this.fire?.dispose();
    this.show?.group.removeFromParent();
    this.show?.dispose();
    this.ground?.material.dispose();
    this.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.material.map!.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
    this.sharp.dispose();
    this.soft.dispose();
  }
}
