// The lighting model of the node materials: three's physical model with the two places our GLSL patches change it, the
// direct light (in place of RE_Direct) and what is done to the summed light afterwards (after <aomap_fragment>).
import { PhysicalLightingModel, type NodeBuilder } from 'three/webgpu';

/** TSL has no types to speak of for nodes built from strings and JS maths: one loose name for them. */
export type N = any;

export type Reflected = { directDiffuse: N; directSpecular: N; indirectDiffuse: N; indirectSpecular: N };
/** what a lighting model gets per light */
export type DirectLight = { lightDirection: N; lightColor: N; reflectedLight: Reflected; lightNode?: N };
export type After = (light: Reflected, model: N) => void;

export type Shading = { direct?: (light: DirectLight, model: N, builder: N) => void; after: After[] };

export class OwynLighting extends PhysicalLightingModel {
  constructor(private shading: Shading, clearcoat: boolean, sheen: boolean) {
    super(clearcoat, sheen);
  }

  override direct(data: any, builder?: NodeBuilder) {
    if (this.shading.direct) this.shading.direct(data, this, builder);
    else (super.direct as N)(data, builder);
  }

  // the last step of the indirect light, so every direct light has been added too
  override ambientOcclusion(builder: NodeBuilder) {
    (super.ambientOcclusion as N)(builder);
    const light = (builder as N).context.reflectedLight as Reflected;
    for (const f of this.shading.after) f(light, this);
  }
}
