/** Tight country bbox [w, s, e, n] used for the first fit when no position is shared. */
export const NL_FIT: [number, number, number, number] = [3.36, 50.75, 7.23, 53.56];

/**
 * Panning stops outside this box. MapLibre raises the zoom until the whole
 * viewport fits inside it, so it must hold the first fit of NL_FIT even on a
 * tall phone (360 x 800 with the bottom sheet), or the country opens cropped.
 */
export const MAX_BOUNDS: [number, number, number, number] = [-1.0, 47.0, 11.5, 56.5];


/** Web Mercator y in world units (0 at the north edge, 1 at the south edge). */
export function mercY(lat: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

function latOf(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
}

export type Padding = { top: number; bottom: number; left: number; right: number };

/** The [w, s, e, n] box a viewport shows after fitting bbox with padding (no bounds constraint). */
export function fittedView(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  pad: Padding,
): [number, number, number, number] {
  const [w, s, e, n] = bbox;
  const dx = (e - w) / 360;
  const dy = mercY(s) - mercY(n);
  const scale = Math.min((width - pad.left - pad.right) / dx, (height - pad.top - pad.bottom) / dy); // px per world unit
  // the bbox centre sits at the centre of the padded box
  const cx = (w + e) / 2 / 360 + 0.5;
  const cy = (mercY(s) + mercY(n)) / 2;
  const left = cx - (pad.left + (width - pad.left - pad.right) / 2) / scale;
  const top = cy - (pad.top + (height - pad.top - pad.bottom) / 2) / scale;
  const right = left + width / scale;
  const bottom = top + height / scale;
  return [(left - 0.5) * 360, latOf(bottom), (right - 0.5) * 360, latOf(top)];
}

