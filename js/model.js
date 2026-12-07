// 코스 / 라운드 / 클럽 데이터 모델
import { centroid, dist } from './geo.js';
import { db } from './db.js';

export const DEFAULT_BAG = [
  { id: 'DR', label: 'DR', name: '드라이버', d: 220, on: true },
  { id: '3W', label: '3W', name: '3번 우드', d: 200, on: true },
  { id: '5W', label: '5W', name: '5번 우드', d: 185, on: true },
  { id: '4U', label: '4U', name: '4번 유틸', d: 175, on: true },
  { id: '5I', label: '5I', name: '5번 아이언', d: 160, on: true },
  { id: '6I', label: '6I', name: '6번 아이언', d: 150, on: true },
  { id: '7I', label: '7I', name: '7번 아이언', d: 140, on: true },
  { id: '8I', label: '8I', name: '8번 아이언', d: 130, on: true },
  { id: '9I', label: '9I', name: '9번 아이언', d: 120, on: true },
  { id: 'PW', label: 'PW', name: '피칭', d: 105, on: true },
  { id: '52', label: '52°', name: '52도 웨지', d: 90, on: true },
  { id: '56', label: '56°', name: '56도 웨지', d: 75, on: true },
  { id: '58', label: '58°', name: '58도 웨지', d: 60, on: false },
  { id: 'PT', label: 'PT', name: '퍼터', d: 0, on: true },
];

export const DEFAULT_SETTINGS = {
  unit: 'm',
  bag: DEFAULT_BAG,
  capture: 'inapp', // inapp: 앱 안에서 바로 촬영 / native: 폰 카메라 앱(최고화질)
  quality: '1080',
  orientation: 'portrait',
};

export async function loadSettings() {
  const s = (await db.get('kv', 'settings')) || {};
  const merged = { ...DEFAULT_SETTINGS, ...s };
  if (!Array.isArray(merged.bag) || !merged.bag.length) merged.bag = DEFAULT_BAG;
  return merged;
}
export const saveSettings = (s) => db.put('kv', s, 'settings');

// ---------- 코스 ----------
let courseCache;
export async function loadCourses() {
  if (courseCache) return courseCache;
  const r = await fetch('data/courses.json');
  const j = await r.json();
  const custom = (await db.get('kv', 'customCourses')) || [];
  courseCache = { attribution: j.attribution, list: [...j.courses, ...custom] };
  return courseCache;
}
export async function saveCustomCourse(c) {
  const custom = (await db.get('kv', 'customCourses')) || [];
  const i = custom.findIndex((x) => x.osm === c.osm);
  if (i >= 0) custom[i] = c;
  else custom.push(c);
  await db.put('kv', custom, 'customCourses');
  courseCache = null;
}

export function newCustomCourse(name, holesCount = 18) {
  const holes = [];
  for (let i = 1; i <= holesCount; i++) holes.push({ ref: String(i), par: 4, hcp: null, nine: i <= 9 ? 'OUT' : 'IN', line: [], green: null });
  return { osm: 'custom/' + Date.now(), name, name_vi: '', boundary: [], center: null, holes, greens: [], bunkers: [], fairways: [], water: [], supported: true, custom: true };
}

export const holeKey = (h) => `${h.nine || ''}|${h.ref}`;

// 코스 + 사용자가 수정한 값(파, 티/그린 위치) → 실행용 홀 목록
export async function buildCourse(course) {
  const edits = (await db.get('kv', 'edits:' + course.osm)) || {};
  const holes = course.holes.map((h) => {
    const key = holeKey(h);
    const e = edits[key] || {};
    let green = h.green && h.green.length > 2 ? h.green : null;
    let gc = green ? centroid(green) : h.line?.length ? h.line.at(-1) : null;
    if (e.greenC) {
      if (green && gc) {
        const dy = e.greenC[0] - gc[0], dx = e.greenC[1] - gc[1];
        green = green.map((p) => [p[0] + dy, p[1] + dx]);
      }
      gc = e.greenC;
    }
    const tee = e.tee || (h.line?.length ? h.line[0] : null);
    return { key, ref: h.ref, nine: h.nine || '', par: e.par ?? h.par ?? 4, hcp: h.hcp, line: h.line || [], green, gc, tee };
  });
  const nineRank = (n) => (n === 'OUT' ? 0 : n === 'IN' ? 1 : 2);
  const num = (r) => parseInt(r, 10) || 99;
  holes.sort((a, b) => nineRank(a.nine) - nineRank(b.nine) || a.nine.localeCompare(b.nine) || num(a.ref) - num(b.ref) || a.ref.localeCompare(b.ref));
  const built = { ...course, edits, rt: holes, byKey: Object.fromEntries(holes.map((h) => [h.key, h])) };
  // 화면 표시용 코스 이름 (사용자가 바꾼 이름 우선)
  const names = edits.__units || {};
  for (const u of courseUnits(built)) for (const k of u.keys) built.byKey[k].disp = names[u.id] || '';
  for (const h of holes) if (!h.disp) h.disp = h.nine === 'OUT' || h.nine === 'IN' ? '' : h.nine;
  return built;
}

export async function saveHoleEdit(course, key, patch) {
  const edits = (await db.get('kv', 'edits:' + course.osm)) || {};
  edits[key] = { ...(edits[key] || {}), ...patch };
  await db.put('kv', edits, 'edits:' + course.osm);
}

export function nines(course) {
  const m = new Map();
  for (const h of course.rt) {
    if (!m.has(h.nine)) m.set(h.nine, []);
    m.get(h.nine).push(h);
  }
  return [...m.entries()];
}

// 현재 위치에서 가장 가까운 티
export function nearestTee(course, pos, maxM = 90, keys = null) {
  let best = null, bd = Infinity;
  for (const h of course.rt) {
    if (!h.tee || (keys && !keys.includes(h.key))) continue;
    const d = dist(pos, h.tee);
    if (d < bd) { bd = d; best = h; }
  }
  return bd <= maxM ? { hole: best, d: bd } : null;
}

// ---------- 라운드 ----------
export function newRound(course) {
  const d = new Date();
  return {
    id: 'r' + d.getTime(),
    courseOsm: course.osm,
    courseName: course.name || course.name_vi || '골프장',
    date: d.toISOString(),
    holes: {},
    order: [],
    current: null,
    finished: false,
  };
}

export function ensureHole(round, h) {
  if (!round.holes[h.key]) {
    round.holes[h.key] = { key: h.key, ref: h.ref, nine: h.disp ?? h.nine, par: h.par, shots: [], putts: null, puttClips: [], penalties: 0, finish: null, greenPos: null };
  }
  if (!round.order.includes(h.key)) round.order.push(h.key);
  return round.holes[h.key];
}

export function holeScore(hr) {
  if (!hr) return null;
  if (hr.finish == null && hr.putts == null && !hr.shots.length) return null;
  return hr.shots.length + (hr.penalties || 0) + (hr.putts || 0);
}
export const holeDone = (hr) => !!hr?.finish;

// 샷 i 의 비거리 = 다음 샷 위치(또는 그린 도착 위치)까지
export function shotCarry(hr, i) {
  const s = hr.shots[i];
  if (!s?.pos) return null;
  const next = hr.shots[i + 1]?.pos || hr.greenPos;
  return next ? dist(s.pos, next) : null;
}

export function totals(round, uptoKey) {
  let score = 0, par = 0, putts = 0, holed = 0, conceded = 0, n = 0;
  const keys = uptoKey ? round.order.slice(0, round.order.indexOf(uptoKey) + 1) : round.order;
  for (const k of keys) {
    const hr = round.holes[k];
    const sc = holeScore(hr);
    if (sc == null || !hr.finish) continue;
    n++;
    score += sc;
    par += hr.par;
    putts += hr.putts || 0;
    if (hr.finish === 'holed') holed++;
    if (hr.finish === 'conceded') conceded++;
  }
  return { score, par, diff: score - par, putts, holed, conceded, n };
}

export function scoreName(diff, sc) {
  if (sc === 1) return '홀인원';
  return { '-3': '알바트로스', '-2': '이글', '-1': '버디', 0: '파', 1: '보기', 2: '더블보기', 3: '트리플보기' }[diff] ?? (diff > 0 ? `+${diff}` : `${diff}`);
}

// ---------- 클럽 비거리 통계 (모든 라운드) ----------
export async function clubStats() {
  const rounds = await db.all('rounds');
  const m = {};
  for (const r of rounds) {
    for (const k of r.order) {
      const hr = r.holes[k];
      hr.shots.forEach((s, i) => {
        if (!s.club || s.club === 'PT' || s.penalty) return;
        const c = shotCarry(hr, i);
        if (c == null || c < 5 || c > 400) return;
        (m[s.club] ||= []).push(c);
      });
    }
  }
  const out = {};
  for (const [c, arr] of Object.entries(m)) {
    arr.sort((a, b) => a - b);
    out[c] = { n: arr.length, median: arr[Math.floor(arr.length / 2)], max: arr.at(-1), avg: arr.reduce((s, v) => s + v, 0) / arr.length };
  }
  return out;
}

export function recommendClub(bag, stats, remaining, isTee, par) {
  const clubs = bag.filter((c) => c.on && c.id !== 'PT');
  if (!clubs.length) return null;
  if (isTee && par >= 4 && clubs.some((c) => c.id === 'DR')) return 'DR';
  if (remaining == null) return null;
  const typ = (c) => (stats[c.id]?.n >= 3 ? stats[c.id].median : c.d);
  let best = clubs[0], bd = Infinity;
  for (const c of clubs) {
    const d = Math.abs(typ(c) - remaining);
    if (d < bd) { bd = d; best = c; }
  }
  if (remaining < 25 && clubs.length) return clubs.at(-1).id; // 짧으면 가장 짧은 웨지
  return best.id;
}

// ---------- 9홀 단위(코스) ----------
// 27홀: 코스 A/B/C, 36홀: Hill/Lake 전반·후반, 18홀: 전반(OUT)/후반(IN)
export function courseUnits(course) {
  const units = [];
  const num = (r) => parseInt(r, 10) || 0;
  for (const [nine, hs] of nines(course)) {
    const front = hs.filter((h) => num(h.ref) <= 9);
    const back = hs.filter((h) => num(h.ref) >= 10);
    const base = nine === 'OUT' || nine === 'IN' || !nine ? '' : nine;
    const names = course.edits?.__units || {};
    const push = (id, label, list) => list.length >= 5 && units.push({ id, label: names[id] || label, auto: label, keys: list.map((h) => h.key), par: list.reduce((s, h) => s + (h.par || 0), 0) });
    if (front.length >= 5 && back.length >= 5) {
      push(nine + '|F', base ? `${base} 전반 (1-9)` : '전반 OUT (1-9)', front);
      push(nine + '|B', base ? `${base} 후반 (10-18)` : '후반 IN (10-18)', back);
    } else if (nine === 'OUT') push('OUT', '전반 OUT (1-9)', hs);
    else if (nine === 'IN') push('IN', '후반 IN (10-18)', hs);
    else push(nine, base || '코스', hs);
  }
  return units;
}
