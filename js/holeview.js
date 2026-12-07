// 홀 그림 (티가 아래, 그린이 위로 오도록 회전한 SVG)
import { makeProjector, dist, centroid } from './geo.js';

const NS = 'http://www.w3.org/2000/svg';

function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export class HoleView {
  constructor(el, onTap) {
    this.el = el;
    this.onTap = onTap;
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'holesvg');
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    el.appendChild(this.svg);
    this.svg.addEventListener('click', (e) => this.tap(e));
  }

  // hole: 실행용 홀, course: 코스(벙커 등), state: {me, shots, target, greenPos, unit}
  render(course, hole, state) {
    this.hole = hole;
    const tee = hole.tee || hole.line?.[0] || state.me;
    const gc = hole.gc || hole.line?.at(-1) || state.me;
    if (!tee || !gc) {
      this.svg.innerHTML = `<text x="50" y="50" text-anchor="middle" class="empty">위치 정보 없음 — 티/그린을 저장하세요</text>`;
      this.svg.setAttribute('viewBox', '0 0 100 100');
      this.proj = null;
      return;
    }
    const origin = [(tee[0] + gc[0]) / 2, (tee[1] + gc[1]) / 2];
    const P = makeProjector(origin);
    const t = P.to(tee), g = P.to(gc);
    let ang = Math.atan2(g[1] - t[1], g[0] - t[0]);
    if (dist(tee, gc) < 2) ang = Math.PI / 2;
    const rot = Math.PI / 2 - ang;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const T = (ll) => {
      const [x, y] = P.to(ll);
      return [x * cos - y * sin, -(x * sin + y * cos)];
    };
    this.inv = (sx, sy) => {
      const rx = sx, ry = -sy;
      const x = rx * cos + ry * sin, y = -rx * sin + ry * cos;
      return P.from([x, y]);
    };
    this.proj = T;

    // 표시 범위
    const pts = [tee, gc, ...(hole.line || []), ...(hole.green || [])];
    for (const s of state.shots || []) if (s.pos && dist(s.pos, gc) < 700) pts.push(s.pos);
    if (state.me && dist(state.me, gc) < 700) pts.push(state.me);
    if (state.greenPos) pts.push(state.greenPos);
    const xy = pts.map(T);
    let minX = Math.min(...xy.map((p) => p[0])), maxX = Math.max(...xy.map((p) => p[0]));
    let minY = Math.min(...xy.map((p) => p[1])), maxY = Math.max(...xy.map((p) => p[1]));
    const pad = 35;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad;
    // 세로 화면 비율 맞추기
    const box = this.el.getBoundingClientRect();
    const asp = box.width && box.height ? box.width / box.height : 0.6;
    let w = maxX - minX, h = maxY - minY;
    if (w / h < asp) { const nw = h * asp; minX -= (nw - w) / 2; w = nw; }
    else { const nh = w / asp; minY -= (nh - h) / 2; h = nh; }
    this.svg.setAttribute('viewBox', `${minX} ${minY} ${w} ${h}`);
    const fs = h / 26;
    this.fs = fs;

    // 홀 주변 지형만
    const tl = P.to(tee), gl = P.to(gc);
    const near = (poly) => {
      const c = P.to(centroid(poly));
      return segDist(c, tl, gl) < 90 || poly.some((p) => segDist(P.to(p), tl, gl) < 45);
    };
    const path = (poly, cls) => `<path class="${cls}" d="M${poly.map(T).map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L')}Z"/>`;
    let s = `<rect class="rough" x="${minX}" y="${minY}" width="${w}" height="${h}"/>`;
    for (const f of course.fairways || []) if (near(f)) s += path(f, 'fw');
    for (const f of course.water || []) if (near(f)) s += path(f, 'water');
    for (const f of course.bunkers || []) if (near(f)) s += path(f, 'bunker');
    if (hole.green) s += path(hole.green, 'green');
    else s += `<circle class="green" cx="${T(gc)[0]}" cy="${T(gc)[1]}" r="12"/>`;
    // 홀 라인
    const line = hole.line?.length > 1 ? hole.line : [tee, gc];
    s += `<polyline class="holeline" points="${line.map(T).map((p) => p.join(',')).join(' ')}"/>`;
    const [tx, ty] = T(tee);
    s += `<rect class="tee" x="${tx - 5}" y="${ty - 3}" width="10" height="6" rx="1.5"/>`;
    const [gx, gy] = T(gc);
    s += `<line class="flagpole" x1="${gx}" y1="${gy}" x2="${gx}" y2="${gy - fs * 1.6}"/><path class="flag" d="M${gx} ${gy - fs * 1.6}l${fs} ${fs * 0.35}l${-fs} ${fs * 0.35}z"/>`;
    // 샷 궤적
    const shots = (state.shots || []).filter((x) => x.pos);
    const seq = shots.map((x) => x.pos);
    if (state.greenPos) seq.push(state.greenPos);
    for (let i = 0; i < seq.length - 1; i++) {
      const [x1, y1] = T(seq[i]), [x2, y2] = T(seq[i + 1]);
      const d = state.fmt(dist(seq[i], seq[i + 1]));
      s += `<line class="shotline" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      s += `<text class="lbl" x="${(x1 + x2) / 2 + fs * 0.6}" y="${(y1 + y2) / 2}" font-size="${fs}">${d}</text>`;
    }
    shots.forEach((x, i) => {
      const [px, py] = T(x.pos);
      s += `<circle class="shotpt" cx="${px}" cy="${py}" r="${fs * 0.55}"/><text class="shotn" x="${px}" y="${py + fs * 0.25}" font-size="${fs * 0.7}" text-anchor="middle">${i + 1}</text>`;
    });
    // 목표 지점
    if (state.target) {
      const [qx, qy] = T(state.target);
      if (state.me) {
        const [mx, my] = T(state.me);
        s += `<line class="tline" x1="${mx}" y1="${my}" x2="${qx}" y2="${qy}"/>`;
        s += `<text class="lbl t" x="${(mx + qx) / 2 + fs * 0.6}" y="${(my + qy) / 2}" font-size="${fs}">${state.fmt(dist(state.me, state.target))}</text>`;
      }
      s += `<line class="tline" x1="${qx}" y1="${qy}" x2="${gx}" y2="${gy}"/>`;
      s += `<text class="lbl t" x="${(qx + gx) / 2 + fs * 0.6}" y="${(qy + gy) / 2}" font-size="${fs}">${state.fmt(dist(state.target, gc))}</text>`;
      s += `<circle class="target" cx="${qx}" cy="${qy}" r="${fs * 0.7}"/>`;
    }
    // 내 위치
    if (state.me) {
      const [mx, my] = T(state.me);
      const acc = Math.min(state.acc || 0, 60);
      if (acc) s += `<circle class="acc" cx="${mx}" cy="${my}" r="${acc}"/>`;
      s += `<circle class="me" cx="${mx}" cy="${my}" r="${fs * 0.5}"/>`;
    }
    this.svg.innerHTML = s;
  }

  tap(e) {
    if (!this.proj) return;
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(this.svg.getScreenCTM().inverse());
    this.onTap?.(this.inv(p.x, p.y));
  }
}
