import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { addFlow, addFlowOffThread, flowField, type FlowInput } from './hair-flow';

const card = () => new THREE.PlaneGeometry(0.1, 0.1, 4, 4);
const flowOf = (g: THREE.BufferGeometry) => Array.from(g.getAttribute('hairFlow').array);

afterEach(() => vi.unstubAllGlobals());

describe('hair flow', () => {
  it('points along the cards, root to tip, as unit vectors', () => {
    const g = card();
    addFlow(g);
    const f = g.getAttribute('hairFlow');
    for (let i = 0; i < f.count; i++) {
      expect(Math.hypot(f.getX(i), f.getY(i), f.getZ(i))).toBeCloseTo(1, 5);
      expect(f.getY(i)).toBeCloseTo(-1, 5);
    }
    const kept = g.getAttribute('hairFlow');
    addFlow(g);
    expect(g.getAttribute('hairFlow')).toBe(kept);
  });

  it('is worked out in a worker where there is one, and the same', async () => {
    const done = vi.fn();
    vi.stubGlobal('Worker', class {
      onmessage: ((e: { data: Float32Array[] }) => void) | null = null;
      onerror = null;
      postMessage(jobs: FlowInput[]) {
        queueMicrotask(() => this.onmessage!({ data: jobs.map(flowField) }));
      }
      terminate = done;
    });
    const here = card(), there = card();
    addFlow(here);
    await addFlowOffThread([there]);
    expect(flowOf(there)).toEqual(flowOf(here));
    expect(done).toHaveBeenCalled();
  });

  it('leaves the work to addFlow without a worker, or when it fails', async () => {
    const g = card();
    await addFlowOffThread([g]);
    vi.stubGlobal('Worker', class {
      constructor() {
        throw new Error('not allowed');
      }
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});
    await addFlowOffThread([g]);
    await addFlowOffThread([new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3))]);
    expect(g.getAttribute('hairFlow')).toBeUndefined();
  });
});
