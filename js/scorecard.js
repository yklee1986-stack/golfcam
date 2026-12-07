// 영상 삽입용 스코어카드 이미지 (1920x1080 또는 세로 1080x1920)
import { holeScore, totals, scoreName, shotCarry } from './model.js';
import { fmtDist, unitLabel } from './geo.js';

const FONT = '"Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",sans-serif';
const C = { bg1: '#0c2a1b', bg2: '#123d27', line: 'rgba(255,255,255,.18)', txt: '#f4f7f2', dim: '#a9bfae', gold: '#f2c94c', under: '#ff6b6b', over: '#6fb7ff', head: 'rgba(255,255,255,.08)' };

function bg(g, W, H) {
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, C.bg2);
  gr.addColorStop(1, C.bg1);
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);
}
const f = (px, w = 700) => `${w} ${px}px ${FONT}`;

function dateStr(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function scoreMark(g, x, y, s, diff, sc) {
  // 버디: 원, 이글: 이중원, 보기: 사각, 더블+: 이중사각
  g.lineWidth = 3;
  if (diff <= -1) {
    g.strokeStyle = C.under;
    g.beginPath(); g.arc(x, y, s, 0, 7); g.stroke();
    if (diff <= -2 || sc === 1) { g.beginPath(); g.arc(x, y, s + 7, 0, 7); g.stroke(); }
  } else if (diff >= 1) {
    g.strokeStyle = C.over;
    g.strokeRect(x - s, y - s, s * 2, s * 2);
    if (diff >= 2) g.strokeRect(x - s - 7, y - s - 7, s * 2 + 14, s * 2 + 14);
  }
}

function canvas(W, H) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}
const toBlob = (c) => new Promise((r) => c.toBlob(r, 'image/png'));

export async function scorecardPNG(round, unit, stats, portrait = false) {
  const W = portrait ? 1080 : 1920, H = portrait ? 1920 : 1080;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  bg(g, W, H);
  const M = portrait ? 50 : 80;
  g.fillStyle = C.txt;
  g.textBaseline = 'alphabetic';
  g.font = f(portrait ? 54 : 64, 800);
  g.fillText(round.courseName, M, M + 50);
  g.font = f(34, 500);
  g.fillStyle = C.dim;
  g.fillText(dateStr(round.date), M, M + 100);

  const keys = round.order.filter((k) => round.holes[k]);
  const chunks = [];
  for (let i = 0; i < keys.length; i += 9) chunks.push(keys.slice(i, i + 9));
  if (!chunks.length) chunks.push([]);
  const rows = ['홀', '파', '스코어', '퍼트', ''];
  const labelW = portrait ? 150 : 200;
  const cols = 10;
  const colW = (W - M * 2 - labelW) / cols;
  const rowH = portrait ? 70 : Math.min(62, (H - 380) / (chunks.length * 5.6));
  let y = M + 150;
  const T = totals(round);

  chunks.forEach((ks, ci) => {
    const nine = ks.length ? round.holes[ks[0]].nine : '';
    for (let r = 0; r < rows.length; r++) {
      const yy = y + r * rowH;
      if (r === 0) { g.fillStyle = C.head; g.fillRect(M, yy, W - M * 2, rowH); }
      g.fillStyle = C.dim;
      g.font = f(28, 600);
      g.textAlign = 'left';
      g.fillText(r === 4 ? '' : rows[r], M + 16, yy + rowH * 0.64);
      let sumPar = 0, sumSc = 0, sumPt = 0;
      for (let i = 0; i < cols; i++) {
        const cx = M + labelW + colW * i + colW / 2;
        const isSum = i === 9;
        const hr = round.holes[ks[i]];
        g.textAlign = 'center';
        let txt = '';
        if (isSum) {
          for (const k of ks) { const h = round.holes[k]; const sc = holeScore(h); if (h.finish && sc != null) { sumPar += h.par; sumSc += sc; sumPt += h.putts || 0; } }
          txt = [nine && nine.length <= 4 ? nine : `${ci === 0 ? 'OUT' : 'IN'}`, sumPar || '', sumSc || '', sumPt || '', ''][r];
          g.fillStyle = C.gold;
          g.font = f(30, 800);
        } else if (hr) {
          const sc = holeScore(hr);
          g.fillStyle = C.txt;
          g.font = f(r === 2 ? 36 : 30, r === 2 ? 800 : 600);
          if (r === 0) txt = String(ci * 9 + i + 1);
          if (r === 1) txt = hr.par;
          if (r === 2 && hr.finish && sc != null) { txt = sc; scoreMark(g, cx, yy + rowH / 2, rowH * 0.36, sc - hr.par, sc); }
          if (r === 3) txt = hr.putts ?? '';
          if (r === 4) {
            txt = hr.finish === 'holed' ? '땡그랑' : hr.finish === 'conceded' ? 'OK' : '';
            g.fillStyle = hr.finish === 'holed' ? C.gold : C.dim;
            g.font = f(22, 700);
          }
        }
        g.fillText(String(txt), cx, yy + rowH * 0.66);
      }
      g.strokeStyle = C.line;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(M, yy + rowH); g.lineTo(W - M, yy + rowH); g.stroke();
    }
    // 코스 이름(27홀 등) 작게
    if (nine && nine.length > 4) {
      g.textAlign = 'left'; g.fillStyle = C.dim; g.font = f(22, 500);
      g.fillText(nine, M + 16, y - 10);
    }
    y += rowH * 5 + (portrait ? 60 : 36);
  });

  // 요약
  g.textAlign = 'left';
  const dTxt = T.n ? (T.diff > 0 ? `+${T.diff}` : T.diff === 0 ? 'E' : `${T.diff}`) : '';
  const items = [
    ['총 타수', T.n ? `${T.score}` : '-', dTxt],
    ['퍼트', T.putts || '-', ''],
    ['땡그랑', T.holed, ''],
    ['컨시드', T.conceded, ''],
  ];
  const dr = stats?.DR;
  if (dr) items.push(['드라이버 평균', `${fmtDist(dr.avg, unit)}${unitLabel(unit)}`, `최장 ${fmtDist(dr.max, unit)}`]);
  const bw = (W - M * 2) / (portrait ? 2 : items.length);
  items.forEach((it, i) => {
    const bx = M + (portrait ? (i % 2) * bw : i * bw);
    const by = portrait ? y + 20 + Math.floor(i / 2) * 150 : H - M - 60;
    g.fillStyle = C.dim; g.font = f(26, 500); g.fillText(it[0], bx, by);
    g.fillStyle = C.txt; g.font = f(64, 800); g.fillText(String(it[1]), bx, by + 70);
    if (it[2]) { const w = g.measureText(String(it[1])).width; g.fillStyle = C.gold; g.font = f(34, 700); g.fillText(String(it[2]), bx + w + 14, by + 70); }
  });
  return toBlob(c);
}

// 홀 끝날 때 넣는 카드
export async function holeCardPNG(round, key, unit, portrait = false) {
  const W = portrait ? 1080 : 1920, H = portrait ? 1920 : 1080;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  bg(g, W, H);
  const hr = round.holes[key];
  const idx = round.order.indexOf(key) + 1;
  const sc = holeScore(hr);
  const M = portrait ? 70 : 110;
  g.fillStyle = C.dim; g.font = f(34, 600);
  g.fillText(`${round.courseName} · ${hr.nine ? hr.nine + ' ' : ''}${hr.ref}번`, M, M + 30);
  g.fillStyle = C.txt; g.font = f(portrait ? 120 : 140, 900);
  g.fillText(`HOLE ${idx}`, M, M + (portrait ? 170 : 190));
  g.font = f(56, 700); g.fillStyle = C.dim;
  g.fillText(`PAR ${hr.par}`, M, M + (portrait ? 250 : 270));
  if (sc != null && hr.finish) {
    const diff = sc - hr.par;
    g.textAlign = 'right';
    g.fillStyle = diff < 0 ? C.under : diff === 0 ? C.gold : C.over;
    g.font = f(portrait ? 150 : 200, 900);
    g.fillText(String(sc), W - M, M + (portrait ? 190 : 210));
    g.font = f(56, 800);
    g.fillText(scoreName(diff, sc), W - M, M + (portrait ? 270 : 290));
    g.textAlign = 'left';
  }
  // 샷 목록
  let y = M + (portrait ? 380 : 380);
  const lh = portrait ? 92 : Math.min(86, (H - y - 120) / Math.max(4, hr.shots.length + 1));
  hr.shots.forEach((s, i) => {
    const carry = shotCarry(hr, i);
    g.fillStyle = 'rgba(255,255,255,.1)';
    g.beginPath(); g.arc(M + 28, y - 14, 28, 0, 7); g.fill();
    g.fillStyle = C.txt; g.textAlign = 'center'; g.font = f(30, 800);
    g.fillText(String(i + 1), M + 28, y - 3);
    g.textAlign = 'left';
    g.font = f(42, 800);
    g.fillText(s.clubLabel || s.club || '-', M + 80, y);
    g.font = f(36, 600); g.fillStyle = C.gold;
    const cx = M + (portrait ? 250 : 300);
    if (carry != null) g.fillText(`${fmtDist(carry, unit)}${unitLabel(unit)}`, cx, y);
    g.fillStyle = C.dim; g.font = f(30, 500);
    const rem = s.toGreen?.c;
    let note = rem != null ? `남은 ${fmtDist(rem, unit)}${unitLabel(unit)}` : '';
    if (s.penalty) note += `  벌타 +${s.penalty}`;
    g.fillText(note, cx + (portrait ? 200 : 260), y);
    y += lh;
  });
  if (hr.finish || hr.putts != null) {
    g.fillStyle = C.txt; g.font = f(44, 800);
    const fin = hr.finish === 'holed' ? '땡그랑!' : hr.finish === 'conceded' ? '컨시드(OK)' : '';
    g.fillText(`퍼트 ${hr.putts ?? 0}  ${fin}`, M + 80, y + 10);
  }
  // 누적 (이 홀까지)
  const T = totals(round, key);
  if (T.n) {
    g.textAlign = 'right'; g.fillStyle = C.dim; g.font = f(36, 600);
    const d = T.diff > 0 ? `+${T.diff}` : T.diff === 0 ? 'E' : `${T.diff}`;
    g.fillText(`누적 ${T.score} (${d}) · ${T.n}홀`, W - M, H - M + 20);
  }
  return toBlob(c);
}
