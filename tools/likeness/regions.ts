// MediaPipe Face Mesh (478-point) index sets used by the likeness suite. "R"/"L" are the image-left/right
// eye as MediaPipe names them (R = indices around 33/133, the subject's right eye).

export const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152,
  148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
export const UPPER_LID_R = [33, 246, 161, 160, 159, 158, 157, 173, 133];
export const UPPER_LID_L = [263, 466, 388, 387, 386, 385, 384, 398, 362];
// second ring above the upper lid (lid fold / crease side), same corner-to-corner order
const UPPER_RING_R = [130, 247, 30, 29, 27, 28, 56, 190, 243];
const UPPER_RING_L = [359, 467, 260, 259, 257, 258, 286, 414, 463];
const BROW_R = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_L = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const NOSE = [1, 2, 4, 5, 6, 19, 94, 97, 98, 326, 327, 168, 195, 197, 48, 278, 64, 294, 129, 358, 49, 279, 219, 439];
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 185, 40, 39, 37, 0, 267, 269, 270, 409, 78, 95, 88,
  178, 87, 14, 317, 402, 318, 324, 308, 191, 80, 81, 82, 13, 312, 311, 310, 415];
const JAW = [172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 58, 132, 361, 199, 175];
// upper-lip outer contour (corner to corner) and the nose base above it: the mustache band lies between them
export const UPPER_LIP_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
export const NOSE_BASE = [203, 98, 97, 2, 326, 327, 423];

export const REGIONS: Record<string, number[]> = {
  eyes: [...EYE_R, ...EYE_L],
  upperLids: [...UPPER_LID_R, ...UPPER_LID_L],
  brows: [...BROW_R, ...BROW_L],
  nose: NOSE,
  mouth: LIPS,
  jaw: JAW,
  outline: FACE_OVAL,
};

/** Upper-eyelid band polygons: lid margin to the ring above it. */
export const LID_BANDS = [
  [...UPPER_LID_R, ...[...UPPER_RING_R].reverse()],
  [...UPPER_LID_L, ...[...UPPER_RING_L].reverse()],
];
/** Mustache band polygon: upper-lip outer contour up to the nose base. */
export const UPPER_LIP_BAND = [...UPPER_LIP_OUTER, ...[...NOSE_BASE].reverse()];

/** Eye aperture landmarks: [upper, lower, corner a, corner b]. */
export const APERTURE = { R: [159, 145, 33, 133], L: [386, 374, 362, 263] } as const;
export const IOD = [33, 263] as const; // outer eye corners

/** Colour patches: landmark centre + radius as a fraction of the interocular distance. */
export const COLOR_PATCHES: Record<string, Array<[number, number]>> = {
  forehead: [[151, 0.16]],
  cheeks: [[50, 0.12], [280, 0.12]],
  upperLip: [[164, 0.06], [92, 0.05], [322, 0.05]],
  chin: [[199, 0.1]],
  // under-eye skin (MediaPipe lower-3 ring below each eye): b1's grey-green crescent (owyn-9ah.56)
  underEye: [[118, 0.05], [119, 0.045], [347, 0.05], [348, 0.045]],
};

// inner lip contours (edge of the mouth opening), corner to corner
export const UPPER_LIP_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
export const LOWER_LIP_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308];
export const LOWER_LIP_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291];
