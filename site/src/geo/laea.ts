/** EPSG:3035 (ETRS89 LAEA Europe) inverse, used by the hex geometry (main thread and worker). */

// GRS80; EPSG Guidance Note 7-2, 1.3.11.
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = 2 * F - F * F;
const E = Math.sqrt(E2);
const LAT0 = (52 * Math.PI) / 180;
const LON0 = (10 * Math.PI) / 180;
const FE = 4321000;
const FN = 3210000;
const qOf = (phi: number) => {
  const s = Math.sin(phi);
  return (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)));
};
const QP = qOf(Math.PI / 2);
const BETA0 = Math.asin(qOf(LAT0) / QP);
const RQ = A * Math.sqrt(QP / 2);
const D = (A * Math.cos(LAT0)) / Math.sqrt(1 - E2 * Math.sin(LAT0) ** 2) / (RQ * Math.cos(BETA0));

/** EPSG:3035 easting/northing (metres) to [lon, lat] in degrees. */
export function laeaToLonLat(x: number, y: number): [number, number] {
  const dx = x - FE;
  const dy = y - FN;
  const rho = Math.hypot(dx / D, D * dy);
  if (rho === 0) return [(LON0 * 180) / Math.PI, (LAT0 * 180) / Math.PI];
  const c = 2 * Math.asin(rho / (2 * RQ));
  const beta = Math.asin(Math.cos(c) * Math.sin(BETA0) + (D * dy * Math.sin(c) * Math.cos(BETA0)) / rho);
  const lon = LON0 + Math.atan2(dx * Math.sin(c), D * rho * Math.cos(BETA0) * Math.cos(c) - D * D * dy * Math.sin(BETA0) * Math.sin(c));
  const e4 = E2 * E2;
  const e6 = e4 * E2;
  const lat =
    beta +
    (E2 / 3 + (31 * e4) / 180 + (517 * e6) / 5040) * Math.sin(2 * beta) +
    ((23 * e4) / 360 + (251 * e6) / 3780) * Math.sin(4 * beta) +
    ((761 * e6) / 45360) * Math.sin(6 * beta);
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

/**
 * [lon, lat] in degrees to EPSG:3035 easting/northing (metres), the forward
 * of `laeaToLonLat` (EPSG Guidance Note 7-2, 1.3.11). Used to find the hexes
 * inside the map view without projecting every hex centre.
 */
export function lonLatToLaea(lonDeg: number, latDeg: number): [number, number] {
  const lam = (lonDeg * Math.PI) / 180 - LON0;
  const beta = Math.asin(qOf((latDeg * Math.PI) / 180) / QP);
  const b = RQ * Math.sqrt(2 / (1 + Math.sin(BETA0) * Math.sin(beta) + Math.cos(BETA0) * Math.cos(beta) * Math.cos(lam)));
  const x = FE + b * D * Math.cos(beta) * Math.sin(lam);
  const y = FN + (b / D) * (Math.cos(BETA0) * Math.sin(beta) - Math.sin(BETA0) * Math.cos(beta) * Math.cos(lam));
  return [x, y];
}
