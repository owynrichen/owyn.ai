// Rooms (owyn-wkk.2): proxy geometry behind Owyn with a room's HDRI projected on it from the capture point. The
// picture (the "plate": the part of the HDRI that can be seen, with the depth of field baked in) is made by
// `npm run rooms:bake` (tools/rooms/bake.ts) from config/rooms.json; the geometry is built here from the same file.
// Pure (no three.js), so both use it and it is unit-tested. See docs/architecture/client.md "Rooms".
import rooms from '../../config/rooms.json';

type Lit = {
  label: string;
  /** name in config/hdris.json: what lights and reflects on the face */
  hdri: string;
  /** degrees about +y, for the environment and the room alike */
  rotation: number;
  intensity: number;
  /** blur disk radius in degrees: live for a modelled room, baked into a projected one's picture */
  blur: number;
};

/** modelled and baked in Blender (tools/blender/rooms.py): `model` names its files */
export type Modelled = Lit & { model: string };

/** the HDRI itself on proxy geometry (an interim until its set is modelled) */
export type Room = Lit & {
  model?: undefined;
  /** plate: exposure before tone mapping */
  exposure: number;
  /** metres from the capture point (eye level) to the floor, the ceiling and the walls */
  floor: number;
  ceil: number;
  wall: number;
  /** furniture and the like: [yaw from, yaw to, pitch from, pitch to (degrees), distance (m)] */
  cards: number[][];
  /** a model standing on the floor: its origin `distance` m away at `yaw`, its nose (+z) turned `heading` degrees from
   *  facing the viewer toward screen left */
  prop?: { url: string; yaw: number; distance: number; heading: number };
};

export const ROOMS = rooms as Record<string, Room | Modelled>;
export const PROJECTED = Object.fromEntries(Object.entries(ROOMS).filter((e): e is [string, Room] => !e[1].model));

/** what the plate covers, degrees: yaw ±, pitch from / to (0 = straight behind his head at eye level) */
export const PLATE = { yaw: 55, down: -40, up: 30, width: 1280, height: 800 };

export const roomUrl = (id: string, kind: 'webp' | 'glb' = 'webp') => `/scenes/rooms/${ROOMS[id]?.model ?? id}.${kind}`;

const rad = Math.PI / 180;

/** unit direction from the capture point: yaw + = to the viewer's right, pitch + = up, 0/0 = -z (away) */
export function direction(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch * rad);
  return [Math.sin(yaw * rad) * c, Math.sin(pitch * rad), -Math.cos(yaw * rad) * c];
}

/** where a world direction looks in the equirect (u 0..1 from the left, v 0..1 from the top), turned as three turns it */
export function equirectAt([x, y, z]: [number, number, number], rotation: number): { u: number; v: number } {
  const c = Math.cos(rotation * rad), s = Math.sin(rotation * rad);
  const u = Math.atan2(s * x + c * z, c * x - s * z) / (2 * Math.PI) + 0.5;
  return { u: u - Math.floor(u), v: 0.5 - Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI };
}

/** where a room's prop (a model in a projected room) stands, relative to the capture point, and its turn about +y (radians) */
export function propPlacement(room: Room) {
  const { yaw, distance, heading } = room.prop!;
  const [x, , z] = direction(yaw, 0);
  return { position: [x * distance, -room.floor, z * distance] as [number, number, number], rotation: -heading * rad };
}

/** metres to the proxy surface in a direction: the nearest of floor, ceiling, walls and cards */
export function depthAt(room: Room, yaw: number, pitch: number): number {
  const y = Math.sin(pitch * rad);
  let d = room.wall / Math.max(1e-6, Math.cos(pitch * rad));
  if (y < 0) d = Math.min(d, room.floor / -y);
  if (y > 0) d = Math.min(d, room.ceil / y);
  for (const [y0, y1, p0, p1, far] of room.cards as [number, number, number, number, number][]) if (yaw >= y0 && yaw <= y1 && pitch >= p0 && pitch <= p1) d = Math.min(d, far);
  return d;
}

/** A grid over the plate, each point pushed to the proxy surface; positions are relative to the capture point. */
export function roomGeometry(room: Room, nx = 112, ny = 72) {
  const positions = new Float32Array((nx + 1) * (ny + 1) * 3);
  const uvs = new Float32Array((nx + 1) * (ny + 1) * 2);
  const index: number[] = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const yaw = -PLATE.yaw + (2 * PLATE.yaw * i) / nx;
      const pitch = PLATE.down + ((PLATE.up - PLATE.down) * j) / ny;
      const d = depthAt(room, yaw, pitch);
      const k = j * (nx + 1) + i;
      direction(yaw, pitch).forEach((v, a) => (positions[k * 3 + a] = v * d));
      uvs.set([i / nx, j / ny], k * 2);
      if (i < nx && j < ny) index.push(k, k + 1, k + nx + 2, k, k + nx + 2, k + nx + 1);
    }
  return { positions, uvs, index };
}
