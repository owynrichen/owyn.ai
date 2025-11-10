import * as THREE from 'three';

export function createAvatar(container: HTMLElement) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  camera.position.set(0, 1.6, 3);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth || 600, container.clientHeight || 400);
  container.appendChild(renderer.domElement);

  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.position.set(0, 10, 10);
  scene.add(light);

  // simple head
  const headGeo = new THREE.SphereGeometry(0.8, 32, 32);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffddcc });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = 1.2;
  scene.add(head);

  // mouth as small box/sphere to animate
  const mouthGeo = new THREE.BoxGeometry(0.3, 0.08, 0.02);
  const mouthMat = new THREE.MeshStandardMaterial({ color: 0x330000 });
  const mouth = new THREE.Mesh(mouthGeo, mouthMat);
  mouth.position.set(0, 0.95, 0.7);
  scene.add(mouth);

  // simple ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial({ color: 0xf0f0f0 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0;
  scene.add(ground);

  function onResize() {
    const w = container.clientWidth || 600;
    const h = container.clientHeight || 400;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  window.addEventListener('resize', onResize);

  let mouthTarget = 0;

  function setMouth(value: number) {
    mouthTarget = Math.max(0, Math.min(1, value));
  }

  function animate() {
    requestAnimationFrame(animate);
    // simple interpolation
    mouth.scale.y += (mouthTarget * 1.5 - mouth.scale.y) * 0.2;
    renderer.render(scene, camera);
  }
  animate();

  return { setMouth };
}
