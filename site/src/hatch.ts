/**
 * The hatched "no data" pattern: thin diagonal grey strokes on a pale grey
 * ground, generated as raw RGBA so it needs no image file or canvas.
 */
export function hatchImage(size = 12, pixelRatio = 2) {
  const w = size * pixelRatio;
  const data = new Uint8ClampedArray(w * w * 4);
  const ground = [226, 226, 221, 235];
  const stroke = [150, 150, 144, 255];
  const thick = 1.1 * pixelRatio;
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      // distance to the nearest 45 degree line, wrapping so tiles join seamlessly
      const d = (((x + y) % w) + w) % w;
      const on = d < thick || w - d < thick;
      const c = on ? stroke : ground;
      data.set(c, (y * w + x) * 4);
    }
  }
  return { image: { width: w, height: w, data }, pixelRatio };
}
