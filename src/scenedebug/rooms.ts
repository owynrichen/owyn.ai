// Rooms (owyn-wkk.2): sets modelled and light-baked in Blender (tools/blender/rooms.py), one per entry of
// config/rooms.json. Pure (no three.js), so tests use it. See docs/architecture/client.md "Rooms".
import rooms from '../../config/rooms.json';

export type Room = {
  label: string;
  /** name in config/hdris.json: what lights and reflects on the face */
  hdri: string;
  /** degrees about +y, for the environment */
  rotation: number;
  intensity: number;
  /** names the room's files */
  model: string;
  /** blur disk radius in degrees */
  blur: number;
  /** a fire in the set (its place, y up): it moves, and the key and rim lights on him flicker with it */
  fire?: number[];
  /** the height of the set's floor, metres from the eyes: the set is moved down to his feet when they are in the picture */
  floor: number;
  /** a floor the page draws, for the sets whose own only bounces light in the bake */
  ground?: { colour: string; planks?: boolean; /** how far behind him it goes, metres (the set's back wall is at 3) */ far?: number };
  /** a light show (src/scenedebug/show.ts): running bulbs, sweeping spots, and coloured light on him */
  show?: boolean;
};

export const ROOMS = rooms as Record<string, Room>;

export const roomUrl = (id: string, kind: 'webp' | 'glb' = 'webp') => `/scenes/rooms/${ROOMS[id]!.model}.${kind}`;
