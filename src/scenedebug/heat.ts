import * as THREE from 'three';

/** A second skin coloured by each vertex's `pullHeat`, red at `hot` mm. Its node twin: src/tsl/flat.ts. */
export function heatMaterial(hot: number) {
  const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.userData.pullHeat = hot;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float pullHeat;\nvarying float vHeat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = pullHeat;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHeat;').replace(
      '#include <color_fragment>',
      `float t = clamp(vHeat / ${hot.toFixed(1)}, 0.0, 1.0);
diffuseColor.rgb = clamp(vec3(3.0 * t - 1.0, 1.5 - abs(3.0 * t - 1.5), 2.0 - 3.0 * t), 0.0, 1.0);
diffuseColor.a = 0.7 * smoothstep(0.1, 1.0, vHeat);`,
    );
  };
  mat.customProgramCacheKey = () => 'owyn-pull-heat';
  return mat;
}
