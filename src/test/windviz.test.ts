// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setWind, WIND_PRESETS } from '../hair';
import { createWindViz } from '../windviz';

const make = (lensZ = 0.6) => {
  const added: THREE.Object3D[] = [];
  const host = document.createElement('div');
  const viz = createWindViz((o) => added.push(o), () => ({ rest: { x: 0, y: 0.13, z: 0.08 }, lens: { x: 0, y: 0.13, z: lensZ } }), host);
  return { viz, added, hud: host.firstChild as HTMLElement };
};
afterEach(() => setWind(WIND_PRESETS.off));

describe('wind visual', () => {
  it('stays hidden and idle until shown', () => {
    const { viz, added, hud } = make();
    expect(added).toEqual([viz.object]);
    expect(viz.object.visible).toBe(false);
    expect(hud.hidden).toBe(true);
    viz.update(1000);
    expect(viz.probe()).toMatchObject({ visible: false, spin: 0 });
  });

  it('shows a readout of the wind and spins and streams with its strength', () => {
    const { viz, hud } = make();
    setWind({ strength: 0.7, dir: 120, gust: 0.4 });
    viz.setVisible(true);
    viz.update(performance.now() + 50);
    viz.update(performance.now() + 200);
    expect(hud.hidden).toBe(false);
    expect(hud.textContent).toContain('wind 0.70');
    expect(hud.textContent).toContain('from 120°');
    expect(viz.probe().spin).toBeGreaterThan(0.5);
    const before = viz.probe().sample;
    viz.update(performance.now() + 300);
    expect(viz.probe().sample).not.toEqual(before);
    // world-fixed: from the head's left (+x), the fan is upwind of the head
    expect(viz.probe().blade[0]).toBeGreaterThan(0.1);
    viz.setVisible(false);
    expect(viz.object.visible).toBe(false);
  });

  it('keeps the fan in front of the lens when the wind comes from the viewer', () => {
    const near = make(0.3);
    setWind({ strength: 1, dir: 0, gust: 0 });
    near.viz.setVisible(true);
    expect(near.viz.probe().blade[2]).toBeLessThan(0.3);
    expect(near.viz.probe().blade[2]).toBeGreaterThan(0.08);
  });

  it('keeps the fan clear of the head for side and near-side winds', () => {
    for (const dir of [89, 90, 91, 269, 270, 271]) {
      const { viz } = make();
      setWind({ strength: 1, dir, gust: 0 });
      viz.setVisible(true);
      const position = (viz.object as THREE.LineSegments).geometry.getAttribute('position');
      // Average opposite ring vertices to recover the fan centre, independent of blade rotation.
      const x = (position.getX(0) + position.getX(32)) / 2;
      const z = (position.getZ(0) + position.getZ(32)) / 2;
      expect(Math.hypot(x, z - 0.08)).toBeGreaterThanOrEqual(0.149);
    }
  });

  it('barely glows and only turns slowly with no wind', () => {
    const { viz } = make();
    viz.setVisible(true);
    viz.update(performance.now() + 1000);
    expect(viz.probe().gust).toBe(0);
    expect(viz.probe().spin).toBeCloseTo(0.1, 1);
    const colour = (viz.object as THREE.LineSegments).geometry.getAttribute('color').getZ(0);
    expect(colour).toBeCloseTo(0.25);
  });
});
