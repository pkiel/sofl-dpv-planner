// Small geometry helpers for dive-scale distances and headings.
// ---------- Geometry helpers ----------
const toRad = d => d * Math.PI / 180, toDeg = r => r * 180 / Math.PI;
export function distanceFt(a, b) {
  const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * 20902231 * Math.asin(Math.sqrt(h)); // earth radius in feet
}
export function bearingTrue(a, b) {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x = Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) - Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}
// Closest distance (ft) from point p to segment a-b, using a local flat projection (fine at dive scales).
export function distToSegmentFt(p, a, b) {
  const k = Math.cos(toRad(p[0]));
  const P = [p[1] * k, p[0]], A = [a[1] * k, a[0]], B = [b[1] * k, b[0]];
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const t = Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / (dx * dx + dy * dy || 1)));
  const C = [A[0] + t * dx, A[1] + t * dy];
  return Math.hypot(P[0] - C[0], P[1] - C[1]) * 364000; // degrees latitude to feet
}
