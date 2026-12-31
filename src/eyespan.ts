import type { Object3D } from 'three';

/** What the distance between this head's eyes is multiplied by to get 60 face mm. Body, clothes and regions of the face are sized in these, and a head
 * whose eyes were moved closer together (`eyesMm` in the head mesh's glTF extras, from head-owyn-b19 on) is no smaller for it. */
export const eyesTo60 = (head?: Object3D | null) => 60 / Number(head?.userData.eyesMm ?? 60);
