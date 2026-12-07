// 거리 계산 / 좌표 변환 유틸
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function dist(a, b) {
  // a,b = [lat, lon] → 미터
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function centroid(pts) {
  // 다각형 면적 중심 (작은 영역이라 평면 근사)
  if (pts.length < 3) return pts[0];
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][1] * pts[i][0] - pts[i][1] * pts[j][0];
    a += f;
    cx += (pts[j][1] + pts[i][1]) * f;
    cy += (pts[j][0] + pts[i][0]) * f;
  }
  if (Math.abs(a) < 1e-14) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cy / (3 * a), cx / (3 * a)];
}

// 기준점 주변 평면 좌표(미터)
export function makeProjector(origin) {
  const k = Math.cos(rad(origin[0]));
  return {
    to: (p) => [(p[1] - origin[1]) * 111320 * k, (p[0] - origin[0]) * 111320],
    from: (xy) => [origin[0] + xy[1] / 111320, origin[1] + xy[0] / (111320 * k)],
  };
}

// 내 위치 → 그린 중심 직선이 그린 경계와 만나는 앞/뒤 거리
export function greenFCB(me, green, centerFallback) {
  if (!green || green.length < 3) {
    if (!centerFallback) return null;
    const c = dist(me, centerFallback);
    return { f: null, c, b: null };
  }
  const center = centroid(green);
  const P = makeProjector(me);
  const C = P.to(center);
  const len = Math.hypot(C[0], C[1]);
  if (len < 1) return { f: 0, c: 0, b: 0 };
  const ux = C[0] / len, uy = C[1] / len;
  const ts = [];
  const poly = green.map(P.to);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j], [x2, y2] = poly[i];
    const ex = x2 - x1, ey = y2 - y1;
    const den = ux * ey - uy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (x1 * ey - y1 * ex) / den; // 광선 거리
    const s = (x1 * uy - y1 * ux) / den; // 변 위 위치
    if (t >= 0 && s >= 0 && s <= 1) ts.push(t);
  }
  if (ts.length < 2) return { f: null, c: len, b: null };
  return { f: Math.min(...ts), c: len, b: Math.max(...ts) };
}

export function pointInPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if (yi > pt[0] !== yj > pt[0] && pt[1] < ((xj - xi) * (pt[0] - yi)) / (yj - yi + 1e-15) + xi) c = !c;
  }
  return c;
}

export function fmtDist(m, unit) {
  if (m == null || !isFinite(m)) return '–';
  return unit === 'yd' ? Math.round(m * 1.09361) : Math.round(m);
}
export const unitLabel = (unit) => (unit === 'yd' ? 'yd' : 'm');
