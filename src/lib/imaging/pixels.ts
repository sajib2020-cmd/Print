/** Plain RGBA buffer, structurally compatible with ImageData (so the maths also runs outside a browser). */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export const createPixels = (width: number, height: number): Pixels => ({
  data: new Uint8ClampedArray(width * height * 4), width, height,
});
