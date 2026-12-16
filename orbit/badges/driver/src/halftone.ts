/**
 * Gray → 1-bit conversion that matches the official BP2300-series filter exactly.
 *
 * The filter applies a fixed 16×16 ordered-dither screen anchored at the top-left pixel of the
 * printer raster: a pixel is black iff `gray < T[y mod 16][x mod 16]`. The table below was
 * measured black-box (uniform pages at all 256 gray levels; the black set grows monotonically so a
 * threshold per cell fully describes it) and then validated on full pages of random gray values.
 * Gray 0 is always black and 255 always white, so already-bilevel badges pass through unchanged.
 * The screen does not depend on Density or Toner Save (the printer applies those itself).
 */

// prettier-ignore
export const SCREEN_16: Uint8Array = Uint8Array.from([
    6,  82, 233, 254, 251, 226,  70,   5,   7,  85, 235, 255, 252, 228,  73,   5,
   55, 121, 165, 218, 211, 152, 114,  49,  57, 122, 167, 220, 213, 156, 115,  47,
  199, 134, 105,  41,  27,  95, 126, 192, 202, 136, 107,  45,  31,  97, 123, 190,
  243, 180,  18,   3,   1,  13, 172, 238, 244, 182,  19,   3,   1,  12, 170, 237,
  248, 222,  65,   4,  10,  79, 232, 253, 250, 224,  67,   4,   9,  76, 230, 252,
  208, 145, 109,  53,  62, 119, 162, 216, 210, 149, 112,  51,  59, 117, 159, 215,
   22,  88, 131, 197, 206, 142, 102,  38,  24,  91, 128, 195, 204, 139, 100,  34,
    2,  16, 177, 241, 247, 187,  21,   2,   1,  15, 175, 240, 245, 185,  20,   2,
    7,  85, 235, 255, 252, 228,  73,   5,   6,  82, 233, 254, 251, 226,  70,   5,
   57, 122, 167, 220, 213, 156, 115,  47,  55, 121, 165, 218, 211, 152, 114,  49,
  202, 136, 107,  45,  31,  97, 123, 190, 199, 134, 105,  41,  27,  95, 126, 192,
  244, 182,  19,   3,   1,  12, 170, 237, 243, 180,  18,   3,   1,  13, 172, 238,
  250, 224,  67,   4,   9,  76, 230, 252, 248, 222,  65,   4,  10,  79, 232, 253,
  210, 149, 112,  51,  59, 117, 159, 215, 208, 145, 109,  53,  62, 119, 162, 216,
   24,  91, 128, 195, 204, 139, 100,  34,  22,  88, 131, 197, 206, 142, 102,  38,
    1,  15, 175, 240, 245, 185,  20,   2,   2,  16, 177, 241, 247, 187,  21,   2,
]);

/** Threshold rule: returns 1 (black) if the gray value prints black at device pixel (x, y). */
export function screenBit(gray: number, x: number, y: number): number {
  return gray < SCREEN_16[((y & 15) << 4) | (x & 15)]! ? 1 : 0;
}
