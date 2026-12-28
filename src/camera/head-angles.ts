/** Yaw, pitch and roll (radians, three.js YXZ) of a column-major 4x4 face transform (MediaPipe: y up, z to the camera). */
export function headAngles(m: ArrayLike<number>) {
  const scale = Math.hypot(m[8]!, m[9]!, m[10]!) || 1;
  return {
    yaw: Math.atan2(m[8]!, m[10]!),
    pitch: Math.asin(Math.max(-1, Math.min(1, -m[9]! / scale))),
    roll: Math.atan2(m[1]!, m[5]!),
  };
}
