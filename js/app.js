import { db, requestPersist } from './db.js';
import { dist, greenFCB, fmtDist, unitLabel, pointInPoly } from './geo.js';
import {
  loadSettings, saveSettings, loadCourses, buildCourse, saveHoleEdit, saveCustomCourse, newCustomCourse,
  nines, courseUnits, nearestTee, newRound, ensureHole, holeScore, totals, scoreName, shotCarry, clubStats, recommendClub, DEFAULT_BAG,
} from './model.js';
import { HoleView } from './holeview.js';
import { InAppCamera, captureNative, extOf } from './recorder.js';
import { scorecardPNG, holeCardPNG } from './scorecard.js';
import { makeZip, splitForZip } from './zip.js';
import { isNative, saveFile, shareFile } from './native.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SIM = new URLSearchParams(location.search).has('sim');

const S = {
  settings: null,
  courses: null,
  course: null,
  round: null,
  stats: {},
  gps: { pos: null, acc: null, t: 0, fixes: [] },
  target: null,
  club: null,
  clubManual: false,
  mode: 'shot', // shot | green
  simMove: false,
  view: 'home',
};

// ---------------- 공통 ----------------
function show(view) {
  S.view = view;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('on', v.id === view));
}
let toastT;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}
function sheet(html, onClick) {
  const sh = $('#sheet');
  $('#sheetBody').innerHTML = html;
  sh.classList.add('on');
  sh.onclick = (e) => {
    if (e.target === sh) return closeSheet();
    const b = e.target.closest('[data-a]');
    if (b) onClick?.(b.dataset.a, b, e);
  };
}
const closeSheet = () => $('#sheet').classList.remove('on');
const D = (m) => fmtDist(m, S.settings.unit);
const U = () => unitLabel(S.settings.unit);
const bagOn = () => S.settings.bag.filter((c) => c.on);
const clubLabel = (id) => S.settings.bag.find((c) => c.id === id)?.label || id || '-';
const saveRound = () => S.round && db.put('rounds', S.round);
const vib = (ms = 30) => navigator.vibrate?.(ms);
const shotName = (n) => ['', '티샷', '세컨', '서드', '포스'][n] || `${n}번째샷`;

// ---------------- GPS ----------------
function startGPS() {
  if (SIM) return;
  if (!navigator.geolocation) return toast('GPS를 쓸 수 없는 브라우저입니다');
  navigator.geolocation.watchPosition(
    (p) => {
      const fix = { pos: [p.coords.latitude, p.coords.longitude], acc: p.coords.accuracy, t: Date.now() };
      S.gps.fixes.push(fix);
      S.gps.fixes = S.gps.fixes.filter((f) => fix.t - f.t < 15000);
      Object.assign(S.gps, fix);
      onGPS();
    },
    (e) => { $('#gpsBadge') && ($('#gpsBadge').textContent = 'GPS 꺼짐'); console.warn(e); },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
  );
}
function setSimPos(p) {
  Object.assign(S.gps, { pos: p, acc: 4, t: Date.now() });
  S.gps.fixes = [{ pos: p, acc: 4, t: Date.now() }];
  onGPS();
}
// 샷 위치: 최근 4초 안의 정확한 측정값 평균
function shotPos() {
  const now = Date.now();
  const rec = S.gps.fixes.filter((f) => now - f.t < 4000);
  if (!rec.length) return S.gps.pos ? { pos: S.gps.pos, acc: S.gps.acc, stale: now - S.gps.t > 15000 } : null;
  const best = Math.min(...rec.map((f) => f.acc));
  const good = rec.filter((f) => f.acc <= best * 1.5 + 1);
  const lat = good.reduce((s, f) => s + f.pos[0], 0) / good.length;
  const lon = good.reduce((s, f) => s + f.pos[1], 0) / good.length;
  return { pos: [lat, lon], acc: best };
}
let gpsRaf;
function onGPS() {
  if (gpsRaf) return;
  gpsRaf = requestAnimationFrame(() => {
    gpsRaf = null;
    if (S.view === 'round') { autoHole(); renderRound(); }
    if (S.view === 'cam') renderCamInfo();
    if (S.view === 'home') { renderNearby(); renderCourseDistances(); }
  });
}

// ---------------- 홈 ----------------
async function renderHome() {
  show('home');
  const rounds = (await db.all('rounds')).sort((a, b) => b.id.localeCompare(a.id));
  const active = rounds.find((r) => !r.finished);
  const list = S.courses.list;
  const sup = list.filter((c) => c.supported);
  const uns = list.filter((c) => !c.supported && c.name);
  $('#home .body').innerHTML = `
    ${active ? `<button class="card resume" data-a="resume" data-id="${active.id}">
      <div class="k">진행 중인 라운드</div><div class="t">${esc(active.courseName)}</div>
      <div class="s">${active.order.length}홀 진행 · ${new Date(active.date).toLocaleDateString('ko-KR')}</div><div class="go">이어하기 →</div></button>` : ''}
    <div id="nearby"></div>
    <h3>전체 골프장 <span class="hint">가까운 순</span></h3>
    <div class="courses" id="courseList">${sup.map(courseItem).join('')}</div>
    <details class="more"><summary>그린 데이터 없는 코스 / 직접 만들기</summary>
      ${uns.map(courseItem).join('')}
      <button class="btn ghost wide" data-a="newCourse">+ 새 코스 직접 만들기</button>
      <p class="hint">데이터 없는 코스는 라운드 중 홀 메뉴(⋯)에서 "현재 위치를 그린으로 저장"을 한 번 해두면 다음부터 거리가 나옵니다.</p>
    </details>
    ${rounds.length ? `<h3>지난 라운드</h3>${rounds.map((r) => {
      const T = totals(r);
      return `<button class="row" data-a="openRound" data-id="${r.id}"><span>${new Date(r.date).toLocaleDateString('ko-KR')} · ${esc(r.courseName)}</span><b>${T.n ? `${T.score} (${T.diff > 0 ? '+' : ''}${T.diff})` : '-'}</b></button>`;
    }).join('')}` : ''}
    <p class="attr">코스 데이터 ${esc(S.courses.attribution)}</p>`;
  nearbySig = '';
  renderNearby();
  renderCourseDistances();
}

// GPS 기준 근처 골프장 (골프장 안에 있으면 맨 위에 크게)
let nearbySig = '';
function renderNearby() {
  const box = $('#nearby');
  if (!box) return;
  const me = S.gps.pos;
  if (!me) {
    const sig = 'nogps';
    if (nearbySig === sig) return;
    nearbySig = sig;
    box.innerHTML = `<div class="nearby wait"><b>📍 GPS 수신 중…</b><span>위치 권한을 "허용"해야 근처 골프장이 나옵니다. 실외에서 더 빨리 잡힙니다.</span>
      <button class="btn" data-a="retryGps">위치 다시 요청</button></div>`;
    return;
  }
  const list = S.courses.list.filter((c) => c.center || c.boundary?.length).map((c) => {
    const inside = c.boundary?.length > 2 && pointInPoly(me, c.boundary);
    return { c, inside, d: inside ? 0 : dist(me, c.center || c.boundary[0]) };
  }).sort((a, b) => a.d - b.d);
  const here = list.find((x) => x.inside && x.c.supported) || list.find((x) => x.inside);
  const near = list.filter((x) => x !== here && x.d < 30000).slice(0, 4);
  const sig = (here?.c.osm || '') + near.map((x) => x.c.osm + Math.round(x.d / 500)).join();
  if (sig === nearbySig) return;
  nearbySig = sig;
  const km = (d) => (d < 1000 ? `${Math.round(d)}m` : `${(d / 1000).toFixed(1)}km`);
  box.innerHTML = `
    ${here ? `<button class="nearby here" data-a="startCourse" data-osm="${esc(here.c.osm)}">
      <span class="k">📍 지금 이 골프장에 있어요</span><b>${esc(here.c.name || here.c.name_vi)}</b>
      <span>${here.c.holes.length ? here.c.holes.length + '홀' : '그린 데이터 없음'} · 탭해서 코스 선택 →</span></button>` : ''}
    ${near.length ? `<h3>📍 근처 골프장</h3>${near.map((x) => `<button class="row course" data-a="startCourse" data-osm="${esc(x.c.osm)}">
      <span><b>${esc(x.c.name || x.c.name_vi)}</b><small>${x.c.holes.length ? x.c.holes.length + '홀' : '데이터 없음'}</small></span><span class="meta"><small class="km">${km(x.d)}</small></span></button>`).join('')}`
      : !here ? `<div class="nearby wait"><b>30km 안에 등록된 골프장이 없습니다</b><span>아래 목록에서 직접 고르거나 새 코스를 만드세요.</span></div>` : ''}`;
}

function courseItem(c) {
  const holes = c.holes.length;
  return `<button class="row course" data-a="startCourse" data-osm="${esc(c.osm)}" data-lat="${c.center?.[0] ?? ''}" data-lon="${c.center?.[1] ?? ''}">
    <span><b>${esc(c.name || c.name_vi)}</b>${c.name_vi && c.name_vi !== c.name ? `<small>${esc(c.name_vi)}</small>` : ''}</span>
    <span class="meta">${holes ? holes + '홀' : c.greens.length ? '그린만' : '데이터 없음'}<small class="km"></small></span></button>`;
}
function renderCourseDistances() {
  const me = S.gps.pos;
  const box = $('#courseList');
  if (!me || !box) return;
  const items = [...box.children];
  items.forEach((b) => {
    if (!b.dataset.lat) return;
    const d = dist(me, [+b.dataset.lat, +b.dataset.lon]);
    b.dataset.d = d;
    $('.km', b).textContent = d < 1000 ? '여기' : `${(d / 1000).toFixed(d < 10000 ? 1 : 0)}km`;
  });
  items.sort((a, b) => (+a.dataset.d || 1e9) - (+b.dataset.d || 1e9)).forEach((b) => box.appendChild(b));
}

async function startCourse(osm) {
  const c = S.courses.list.find((x) => x.osm === osm);
  const built = await buildCourse(c);
  chooseUnits(built, null);
}

// 코스(9홀 단위) 선택: 첫 9홀 → 다음 9홀
function chooseUnits(course, round) {
  const units = courseUnits(course);
  const begin = async (ids) => {
    S.course = course;
    const isNew = !round;
    S.round = round || newRound(course);
    const keys = ids.flatMap((id) => units.find((u) => u.id === id)?.keys || []);
    S.round.plan = ids.length ? { units: ids, labels: ids.map((id) => units.find((u) => u.id === id).label), keys } : null;
    if (isNew) {
      const near = S.gps.pos && nearestTee(course, S.gps.pos, 150, keys.length ? keys : null);
      S.round.current = near?.hole.key || keys[0] || course.rt[0]?.key;
    } else if (keys.length && !keys.includes(S.round.current)) {
      S.round.current = keys.find((k) => !S.round.holes[k]?.finish) || keys[0];
    }
    await saveRound();
    closeSheet();
    await enterRound();
  };
  if (units.length <= 1) return begin(units.map((u) => u.id));
  // 기본값: 가장 가까운 티가 있는 코스부터, 다음은 그다음 코스
  let first = units[0].id;
  const near = S.gps.pos && nearestTee(course, S.gps.pos, 400);
  if (near) first = units.find((u) => u.keys.includes(near.hole.key))?.id || first;
  if (round?.plan?.units?.[0]) first = round.plan.units[0];
  const fi = units.findIndex((u) => u.id === first);
  let second = round?.plan ? round.plan.units[1] || '' : units[(fi + 1) % units.length].id;
  const draw = () => sheet(`<h3>${esc(course.name || course.name_vi)}</h3>
    <p class="hint">오늘 도는 코스를 순서대로 고르세요${near ? ' · 가까운 티 기준으로 미리 골라뒀어요' : ''}</p>
    <div class="k">① 첫 9홀</div>
    <div class="units">${units.map((u) => `<button class="unit${u.id === first ? ' sel' : ''}" data-a="u1" data-id="${esc(u.id)}"><b>${esc(u.label)}</b><small>${u.keys.length}홀 · PAR ${u.par}</small></button>`).join('')}</div>
    <div class="k">② 다음 9홀</div>
    <div class="units">${units.filter((u) => u.id !== first).map((u) => `<button class="unit${u.id === second ? ' sel' : ''}" data-a="u2" data-id="${esc(u.id)}"><b>${esc(u.label)}</b><small>${u.keys.length}홀 · PAR ${u.par}</small></button>`).join('')}
      <button class="unit${!second ? ' sel' : ''}" data-a="u2" data-id=""><b>9홀만</b><small>여기서 끝</small></button></div>
    <button class="btn primary wide" data-a="go">${round ? '코스 변경' : '라운드 시작'}</button>
    <button class="btn ghost wide" data-a="rename">코스 이름 수정 (실제 이름과 다를 때)</button>`, async (a, el) => {
    if (a === 'rename') {
      const names = { ...(course.edits.__units || {}) };
      for (const u of units) {
        const v = prompt(`"${u.auto}" 의 실제 코스 이름 (홀 ${course.byKey[u.keys[0]].ref}~${course.byKey[u.keys.at(-1)].ref}, 비우면 기본값)`, names[u.id] || '');
        if (v === null) break;
        if (v.trim()) names[u.id] = v.trim(); else delete names[u.id];
      }
      const all = (await db.get('kv', 'edits:' + course.osm)) || {};
      all.__units = names;
      await db.put('kv', all, 'edits:' + course.osm);
      const raw = S.courses.list.find((x) => x.osm === course.osm);
      return chooseUnits(await buildCourse(raw), round);
    }
    if (a === 'u1') { first = el.dataset.id; if (second === first) second = units.find((u) => u.id !== first)?.id || ''; draw(); }
    if (a === 'u2') { second = el.dataset.id; draw(); }
    if (a === 'go') begin([first, second].filter(Boolean));
  });
  draw();
}
async function resumeRound(id) {
  S.round = await db.get('rounds', id);
  const c = S.courses.list.find((x) => x.osm === S.round.courseOsm);
  if (!c) return toast('코스 데이터를 찾을 수 없습니다');
  S.course = await buildCourse(c);
  await enterRound();
}
async function enterRound() {
  S.stats = await clubStats();
  S.target = null;
  S.clubManual = false;
  const hr = S.round.holes[S.round.current];
  S.mode = hr?.greenPos && !hr.finish ? 'green' : 'shot';
  show('round');
  if (SIM && !S.gps.pos) { const h = curHole(); if (h?.tee) setSimPos(h.tee); }
  wake();
  renderRound();
  requestPersist();
}
let wakeLock;
async function wake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (S.view === 'round' || S.view === 'cam')) wake(); });

// ---------------- 라운드 화면 ----------------
const curHole = () => S.course?.byKey[S.round?.current];
const curRec = () => S.round?.holes[S.round.current];
let view;

function autoHole() {
  // 현재 홀을 끝냈거나 아직 안 쳤을 때, 다른 홀 티 근처에 서 있으면 자동 이동
  if (!S.gps.pos || !S.round) return;
  const hr = curRec();
  if (hr && hr.shots.length && !hr.finish) return;
  const near = nearestTee(S.course, S.gps.pos, 35, S.round.plan?.keys);
  if (near && near.hole.key !== S.round.current && !S.round.holes[near.hole.key]?.finish) {
    gotoHole(near.hole.key, true);
    toast(`${holeTitle(near.hole)} 티잉 구역 — 자동 선택`);
  }
}
function holeTitle(h) {
  return `${h.disp ? h.disp + ' ' : ''}${h.ref}번홀`;
}
function gotoHole(key, silent) {
  S.round.current = key;
  S.target = null;
  S.clubManual = false;
  const hr = S.round.holes[key];
  S.mode = hr?.greenPos && !hr.finish ? 'green' : 'shot';
  saveRound();
  if (!silent) vib();
  renderRound();
}
function nextHoleKey() {
  const plan = S.round.plan?.keys;
  if (plan?.includes(S.round.current)) {
    const i = plan.indexOf(S.round.current);
    return plan.slice(i + 1).concat(plan.slice(0, i)).find((k) => !S.round.holes[k]?.finish) || null;
  }
  const h = curHole();
  const same = S.course.rt.filter((x) => x.nine === h.nine);
  const n = parseInt(h.ref, 10);
  let nx = same.find((x) => parseInt(x.ref, 10) === n + 1 && !S.round.holes[x.key]?.finish);
  if (!nx && h.nine === 'OUT') nx = S.course.rt.find((x) => x.nine === 'IN' && parseInt(x.ref, 10) === 10 && !S.round.holes[x.key]?.finish);
  return nx?.key || null;
}

function distances() {
  const h = curHole();
  const me = S.gps.pos;
  if (!h || !me) return null;
  return greenFCB(me, h.green, h.gc);
}

function renderRound() {
  if (S.view !== 'round') return;
  const h = curHole();
  if (!h) return;
  const hr = curRec();
  const T = totals(S.round);
  const d = distances();
  const isTee = !hr || hr.shots.length === 0;
  if (!S.clubManual) S.club = recommendClub(S.settings.bag, S.stats, d?.c, isTee, h.par) || S.club;
  const rec = recommendClub(S.settings.bag, S.stats, d?.c, isTee, h.par);

  $('#holeBtn').innerHTML = `<b>${esc(holeTitle(h))}</b><span>PAR ${h.par}${h.hcp ? ' · HCP ' + h.hcp : ''}</span>`;
  $('#totalBox').innerHTML = T.n ? `<b>${T.diff > 0 ? '+' : ''}${T.diff === 0 ? 'E' : T.diff}</b><span>${T.score}타 · ${T.n}홀</span>` : `<b>-</b><span>0홀</span>`;
  const acc = S.gps.acc;
  const badge = $('#gpsBadge');
  badge.textContent = SIM ? (S.simMove ? '탭=내 위치 이동' : '시뮬레이션') : S.gps.pos ? `GPS ±${Math.round(acc)}m` : 'GPS 찾는 중…';
  badge.className = 'badge ' + (SIM ? 'sim' : !S.gps.pos ? 'bad' : acc <= 8 ? 'good' : acc <= 20 ? 'mid' : 'bad');

  $('#dist').innerHTML = d
    ? `<div class="b"><small>뒤</small>${D(d.b)}</div><div class="c">${D(d.c)}<small>${U()}</small></div><div class="f"><small>앞</small>${D(d.f)}</div>`
    : `<div class="c none">${S.gps.pos ? '그린 위치 없음' : '–'}</div>`;
  $('#targetInfo').innerHTML = S.target
    ? `<span>목표 ${S.gps.pos ? D(dist(S.gps.pos, S.target)) : '-'}${U()} → 그린 ${h.gc ? D(dist(S.target, h.gc)) : '-'}${U()}</span><button data-a="clearTarget">✕</button>`
    : '';
  $('#targetInfo').classList.toggle('on', !!S.target);

  view.render(S.course, h, { me: S.gps.pos, acc: S.gps.acc, shots: hr?.shots || [], target: S.target, greenPos: hr?.greenPos, fmt: (m) => D(m) });

  // 샷 목록
  const shots = hr?.shots || [];
  $('#shots').innerHTML = shots.length || hr?.finish
    ? shots.map((s, i) => {
        const c = shotCarry(hr, i);
        return `<button class="shot" data-a="editShot" data-i="${i}"><i>${i + 1}</i><b>${esc(clubLabel(s.club))}</b>${c != null ? `<span>${D(c)}${U()}</span>` : '<span>…</span>'}${s.clipIds?.length ? '<em>●</em>' : ''}${s.penalty ? `<u>+${s.penalty}</u>` : ''}</button>`;
      }).join('') + (hr?.putts != null ? `<button class="shot putt" data-a="green"><i>P</i><b>${hr.putts}퍼트</b>${hr.finish ? `<span>${hr.finish === 'holed' ? '땡그랑' : 'OK'}</span>` : ''}</button>` : '')
    : `<span class="hint">${isTee ? '티샷 위치에서 촬영을 누르면 거리가 기록됩니다' : ''}</span>`;

  // 클럽 바
  $('#clubs').innerHTML = bagOn().filter((c) => c.id !== 'PT' || S.mode === 'green').map((c) =>
    `<button class="club${c.id === S.club ? ' sel' : ''}${c.id === rec ? ' rec' : ''}" data-a="club" data-id="${c.id}">${esc(c.label)}</button>`).join('');
  const selEl = $('#clubs .sel');
  if (selEl && !renderRound._scrolled) selEl.scrollIntoView({ inline: 'center', block: 'nearest' });

  // 액션
  const done = hr?.finish;
  if (done) {
    const sc = holeScore(hr);
    const nx = nextHoleKey();
    $('#actions').innerHTML = `<div class="donebar"><div><b>${sc}타 · ${scoreName(sc - hr.par, sc)}</b><span>${hr.putts}퍼트 ${hr.finish === 'holed' ? '땡그랑' : '컨시드'}</span></div>
      <button class="btn" data-a="green">수정</button>${nx ? `<button class="btn primary" data-a="goto" data-key="${esc(nx)}">다음 홀 →</button>` : `<button class="btn primary" data-a="pickHole">홀 선택</button>`}</div>`;
  } else if (S.mode === 'green') {
    $('#actions').innerHTML = greenPanel(hr);
  } else {
    const n = shots.length + 1;
    $('#actions').innerHTML = `
      <button class="rec-btn" data-a="shoot"><span class="dot"></span>${shotName(n)} 촬영<small>${esc(clubLabel(S.club))}${d ? ` · 남은 ${D(d.c)}${U()}` : ''}</small></button>
      <div class="sub">
        <button class="btn" data-a="logOnly">촬영 없이 기록</button>
        <button class="btn" data-a="penalty">벌타</button>
        <button class="btn green" data-a="green">그린 도착 ⛳</button>
      </div>`;
  }
}

function greenPanel(hr) {
  const p = hr?.putts ?? 0;
  return `<div class="greenp">
    <div class="putts"><button class="btn round" data-a="putt-">−</button><div><b>${p}</b><small>퍼트</small></div><button class="btn round" data-a="putt+">＋</button>
      <button class="btn rec small" data-a="shootPutt"><span class="dot"></span>퍼팅 촬영</button></div>
    <div class="fin"><button class="btn gold" data-a="finish" data-f="holed">땡그랑 🏁</button><button class="btn" data-a="finish" data-f="conceded">컨시드 OK</button></div>
    <div class="sub"><button class="btn ghost" data-a="backShot">← 샷으로</button><span class="hint">컨시드는 마지막 1타 포함해서 퍼트 수 입력</span></div>
  </div>`;
}

async function onRoundAction(a, el) {
  const h = curHole();
  switch (a) {
    case 'home': return renderHome();
    case 'pickHole': return pickHole();
    case 'holeMenu': return holeMenu();
    case 'goto': return gotoHole(el.dataset.key);
    case 'clearTarget': S.target = null; return renderRound();
    case 'club': S.club = el.dataset.id; S.clubManual = true; vib(15); renderRound._scrolled = true; renderRound(); renderRound._scrolled = false; return;
    case 'shoot': return shoot(false);
    case 'logOnly': return shoot(true);
    case 'penalty': return penaltySheet();
    case 'green': return arriveGreen();
    case 'backShot': S.mode = 'shot'; return renderRound();
    case 'putt+': case 'putt-': {
      const hr = ensureHole(S.round, h);
      hr.putts = Math.max(0, (hr.putts ?? 0) + (a === 'putt+' ? 1 : -1));
      vib(15); saveRound(); return renderRound();
    }
    case 'shootPutt': return shootPutt();
    case 'finish': {
      const hr = ensureHole(S.round, h);
      hr.putts ??= 0;
      if (el.dataset.f === 'conceded' && hr.putts === 0) hr.putts = 1;
      hr.finish = el.dataset.f;
      S.mode = 'shot';
      vib([40, 60, 40]);
      await saveRound();
      const sc = holeScore(hr);
      toast(`${holeTitle(h)} ${sc}타 — ${scoreName(sc - hr.par, sc)}`);
      return renderRound();
    }
    case 'editShot': return editShot(+el.dataset.i);
    case 'scorecard': return openCard(S.round.id);
    case 'simMove': S.simMove = !S.simMove; return renderRound();
  }
}

function arriveGreen() {
  const h = curHole();
  const hr = ensureHole(S.round, h);
  if (!hr.greenPos && !hr.finish) {
    const p = shotPos();
    hr.greenPos = p?.pos || h.gc || null;
  }
  if (hr.finish) hr.finish = null; // 수정
  S.mode = 'green';
  saveRound();
  renderRound();
}

async function shoot(logOnly) {
  const h = curHole();
  let hr = curRec();
  const p = shotPos();
  // 첫 샷인데 다른 홀 티에 서 있으면 홀 자동 변경
  if ((!hr || !hr.shots.length) && p) {
    const near = nearestTee(S.course, p.pos, 90, S.round.plan?.keys);
    if (near && near.hole.key !== h.key && !S.round.holes[near.hole.key]?.shots?.length) {
      gotoHole(near.hole.key, true);
      toast(`${holeTitle(near.hole)}로 자동 변경`);
    }
  }
  const hole = curHole();
  hr = ensureHole(S.round, hole);
  if (!p) toast('GPS 위치가 없어 거리 없이 기록합니다');
  else if (p.acc > 25) toast(`GPS 오차 ±${Math.round(p.acc)}m — 거리가 부정확할 수 있어요`);
  const shot = {
    n: hr.shots.length + 1,
    club: S.club,
    clubLabel: clubLabel(S.club),
    pos: p?.pos || null,
    acc: p?.acc ?? null,
    t: new Date().toISOString(),
    toGreen: p ? greenFCB(p.pos, hole.green, hole.gc) : null,
    clipIds: [],
  };
  hr.shots.push(shot);
  S.clubManual = false;
  S.target = null;
  vib(40);
  await saveRound();
  if (logOnly) return renderRound();
  await recordFor({ hole, hr, shot, kind: 'shot' });
}

async function shootPutt() {
  const hole = curHole();
  const hr = ensureHole(S.round, hole);
  hr.putts = (hr.putts ?? 0) + 1;
  const pc = { n: hr.putts, t: new Date().toISOString(), clipIds: [] };
  hr.puttClips.push(pc);
  await saveRound();
  await recordFor({ hole, hr, shot: pc, kind: 'putt' });
}

// ---------------- 촬영 ----------------
let cam;
let camCtx = null;
async function recordFor(ctx) {
  camCtx = ctx;
  if (S.settings.capture === 'native' && !SIM) {
    const r = await captureNative();
    if (r) await saveClip(r);
    else toast('촬영 취소됨 (샷은 기록됨)');
    camCtx = null;
    return renderRound();
  }
  show('cam');
  renderCamInfo();
  try {
    cam ||= new InAppCamera($('#camVideo'));
    await cam.open({ quality: S.settings.quality, orientation: S.settings.orientation, fake: SIM });
    cam.start();
    $('#cam').classList.add('rec');
    tick();
  } catch (e) {
    toast('카메라를 열 수 없습니다: ' + e.message, 4000);
    closeCam();
  }
}
let tickT;
function tick() {
  clearInterval(tickT);
  const t0 = Date.now();
  tickT = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $('#camTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
}
function renderCamInfo() {
  if (!camCtx) return;
  const { hole, shot, kind } = camCtx;
  const d = distances();
  $('#camInfo').innerHTML = `<b>${esc(holeTitle(hole))} · PAR ${hole.par}</b><span>${kind === 'putt' ? `퍼팅 ${shot.n}` : shotName(shot.n)}${kind === 'shot' ? ' · ' + esc(clubLabel(shot.club)) : ''}${d && kind === 'shot' ? ` · 남은 ${D(shot.toGreen?.c ?? d.c)}${U()}` : ''}</span>`;
  $('#camClubs').innerHTML = kind === 'shot'
    ? bagOn().filter((c) => c.id !== 'PT').map((c) => `<button class="club${c.id === shot.club ? ' sel' : ''}" data-a="camClub" data-id="${c.id}">${esc(c.label)}</button>`).join('')
    : '';
}
async function stopRec() {
  if (!cam?.recording) return closeCam();
  clearInterval(tickT);
  $('#cam').classList.remove('rec');
  const r = await cam.stop();
  if (r) await saveClip(r);
  closeCam();
}
function closeCam() {
  cam?.close();
  clearInterval(tickT);
  $('#cam').classList.remove('rec');
  camCtx = null;
  show('round');
  renderRound();
}
async function saveClip(r) {
  const { hr, shot, kind } = camCtx;
  const id = 'c' + Date.now();
  await db.put('clips', { id, roundId: S.round.id, holeKey: hr.key, kind, n: shot.n, blob: r.blob, mime: r.mime, dur: r.dur, t: new Date().toISOString() });
  shot.clipIds.push(id);
  await saveRound();
  toast(`영상 저장됨 (${(r.blob.size / 1e6).toFixed(1)}MB)`);
  // APK: 폰 저장소(Documents/GolfCam)에도 바로 백업 → 앱이 지워져도 영상은 남음
  if (isNative) {
    const t = new Date();
    const hm = `${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
    const label = kind === 'putt' ? `퍼팅${shot.n}` : `${shotName(shot.n)}_${shot.clubLabel || shot.club || ''}`;
    const path = `GolfCam/${stamp(S.round)}_${safe(S.round.courseName)}/clips/${hm}_${safe(holeTitle(curHole() || { ref: hr.ref, disp: hr.nine }))}_${safe(label)}.${extOf(r.mime)}`;
    saveFile(r.blob, path).catch((e) => toast('폰 저장소 백업 실패: ' + e.message, 4000));
  }
}

// ---------------- 시트들 ----------------
function pickHole() {
  // 오늘 고른 코스 먼저, 나머지는 아래에
  const plan = S.round.plan;
  const groups = [];
  if (plan) {
    const units = courseUnits(S.course);
    plan.units.forEach((id, i) => { const u = units.find((x) => x.id === id); if (u) groups.push([`${i + 1}. ${u.label}`, u.keys.map((k) => S.course.byKey[k])]); });
    const rest = S.course.rt.filter((h) => !plan.keys.includes(h.key));
    if (rest.length) groups.push(['다른 코스', rest]);
  } else groups.push(...nines(S.course));
  sheet(`<h3>홀 선택</h3>${groups.map(([n, hs]) => `<div class="ninegrp"><div class="k">${esc(n || '코스')}</div><div class="grid">${hs.map((h) => {
    const hr = S.round.holes[h.key];
    const sc = holeScore(hr);
    return `<button class="hbtn${h.key === S.round.current ? ' cur' : ''}${hr?.finish ? ' done' : ''}" data-a="goto" data-key="${esc(h.key)}"><b>${esc(h.ref)}</b><small>P${h.par}${hr?.finish ? ' · ' + sc : ''}</small></button>`;
  }).join('')}</div></div>`).join('')}
  ${courseUnits(S.course).length > 1 ? '<button class="btn wide" data-a="units">코스(9홀) 변경</button>' : ''}
  <button class="btn wide" data-a="scorecard">스코어카드 / 내보내기</button>`, (a, el) => {
    closeSheet();
    if (a === 'units') return chooseUnits(S.course, S.round);
    if (a === 'goto') gotoHole(el.dataset.key);
    if (a === 'scorecard') openCard(S.round.id);
  });
}

function holeMenu() {
  const h = curHole();
  sheet(`<h3>${esc(holeTitle(h))} 설정</h3>
    <div class="k">파</div><div class="seg">${[3, 4, 5, 6].map((p) => `<button class="${p === h.par ? 'sel' : ''}" data-a="par" data-p="${p}">${p}</button>`).join('')}</div>
    <div class="k">위치 보정 (지금 서 있는 곳 기준)</div>
    <button class="btn wide" data-a="setTee">현재 위치를 티로 저장</button>
    <button class="btn wide" data-a="setGreen">현재 위치를 그린 중앙으로 저장</button>
    <button class="btn ghost wide" data-a="resetEdit">이 홀 보정값 지우기</button>
    ${SIM ? `<button class="btn wide" data-a="simMove">${S.simMove ? '시뮬레이션: 목표 지정 모드로' : '시뮬레이션: 탭으로 내 위치 이동'}</button>` : ''}
    ${courseUnits(S.course).length > 1 ? '<button class="btn wide" data-a="units">코스(9홀) 변경</button>' : ''}
    <button class="btn ghost wide" data-a="endRound">라운드 종료</button>`, async (a, el) => {
    if (a === 'units') return chooseUnits(S.course, S.round);
    const p = shotPos();
    if (a === 'par') {
      await saveHoleEdit(S.course, h.key, { par: +el.dataset.p });
      if (S.round.holes[h.key]) S.round.holes[h.key].par = +el.dataset.p;
    } else if (a === 'setTee' || a === 'setGreen') {
      if (!p) return toast('GPS 위치가 없습니다');
      await saveHoleEdit(S.course, h.key, a === 'setTee' ? { tee: p.pos } : { greenC: p.pos });
      toast('저장했습니다');
    } else if (a === 'resetEdit') {
      const edits = (await db.get('kv', 'edits:' + S.course.osm)) || {};
      delete edits[h.key];
      await db.put('kv', edits, 'edits:' + S.course.osm);
    } else if (a === 'simMove') {
      S.simMove = !S.simMove;
    } else if (a === 'endRound') {
      S.round.finished = true;
      await saveRound();
      closeSheet();
      return openCard(S.round.id);
    }
    const c = S.courses.list.find((x) => x.osm === S.course.osm);
    S.course = await buildCourse(c);
    await saveRound();
    closeSheet();
    renderRound();
  });
}

function penaltySheet() {
  const hr = curRec();
  const last = hr?.shots.at(-1);
  sheet(`<h3>벌타</h3><p class="hint">${last ? `직전 샷(${last.n}번 ${esc(clubLabel(last.club))})에 붙습니다. 비거리 통계에서는 제외돼요.` : '아직 샷이 없습니다'}</p>
    <div class="seg"><button data-a="p" data-v="0">없음</button><button data-a="p" data-v="1">+1 (해저드/언플레이어블)</button><button data-a="p" data-v="2">+2 (OB)</button></div>`, async (a, el) => {
    if (a !== 'p' || !last) return closeSheet();
    const v = +el.dataset.v;
    hr.penalties += v - (last.penalty || 0);
    last.penalty = v;
    await saveRound();
    closeSheet();
    renderRound();
  });
}

async function editShot(i) {
  const hr = curRec();
  const s = hr.shots[i];
  const carry = shotCarry(hr, i);
  const clips = await Promise.all((s.clipIds || []).map((id) => db.get('clips', id)));
  const urls = clips.filter(Boolean).map((c) => URL.createObjectURL(c.blob));
  sheet(`<h3>${shotName(s.n)} · ${esc(clubLabel(s.club))}</h3>
    <p class="hint">비거리 ${carry != null ? D(carry) + U() : '–'} · 당시 남은거리 ${s.toGreen ? D(s.toGreen.c) + U() : '–'}${s.acc ? ` · GPS ±${Math.round(s.acc)}m` : ''}</p>
    <div class="clubs wrap">${bagOn().map((c) => `<button class="club${c.id === s.club ? ' sel' : ''}" data-a="setClub" data-id="${c.id}">${esc(c.label)}</button>`).join('')}</div>
    ${urls.map((u) => `<video src="${u}" controls playsinline class="clipv"></video>`).join('')}
    <button class="btn wide" data-a="addClip">이 샷에 영상 추가 촬영</button>
    <button class="btn wide" data-a="repos">위치를 지금 위치로 수정</button>
    <button class="btn ghost wide danger" data-a="del">샷 삭제</button>`, async (a, el) => {
    if (a === 'setClub') { s.club = el.dataset.id; s.clubLabel = clubLabel(s.club); }
    if (a === 'repos') { const p = shotPos(); if (p) { s.pos = p.pos; s.acc = p.acc; s.toGreen = greenFCB(p.pos, curHole().green, curHole().gc); } }
    if (a === 'del') {
      if (!confirm('이 샷과 영상을 삭제할까요?')) return;
      for (const id of s.clipIds || []) await db.del('clips', id);
      hr.penalties -= s.penalty || 0;
      hr.shots.splice(i, 1);
      hr.shots.forEach((x, j) => (x.n = j + 1));
    }
    urls.forEach(URL.revokeObjectURL);
    await saveRound();
    closeSheet();
    if (a === 'addClip') return recordFor({ hole: curHole(), hr, shot: s, kind: 'shot' });
    renderRound();
  });
}

// ---------------- 스코어카드 / 내보내기 ----------------
let cardRound;
async function openCard(id) {
  cardRound = await db.get('rounds', id);
  show('card');
  const clips = await db.clipMeta(id);
  const size = clips.reduce((s, c) => s + c.size, 0);
  const T = totals(cardRound);
  $('#card .body').innerHTML = `
    <div class="sum"><div><small>${esc(cardRound.courseName)}</small><b>${T.n ? T.score : '-'}</b><span>${T.n ? (T.diff > 0 ? '+' : '') + T.diff : ''} · ${T.n}홀 · 퍼트 ${T.putts}</span></div></div>
    <div class="seg"><button data-a="orient" data-o="land" class="${S.cardPortrait ? '' : 'sel'}">가로 카드</button><button data-a="orient" data-o="port" class="${S.cardPortrait ? 'sel' : ''}">세로 카드</button></div>
    <img id="cardImg" class="cardimg" alt="스코어카드">
    <button class="btn wide" data-a="savePng">스코어카드 이미지 저장</button>
    <button class="btn primary wide" data-a="zip">전체 내보내기 (영상 ${clips.length}개 · ${(size / 1e6).toFixed(0)}MB + 정보파일 + 카드)</button>
    <p class="hint">ZIP 안에 round.json / clips.csv 에 홀·샷·클럽·비거리·남은거리가 들어 있고, 영상 파일명에도 같은 정보가 붙습니다. PC에서 Claude Code로 이 정보를 보고 영상을 합치면 됩니다.</p>
    ${!cardRound.finished ? `<button class="btn wide" data-a="resume">라운드로 돌아가기</button>` : ''}
    <button class="btn ghost wide danger" data-a="delRound">이 라운드 삭제</button>
    <div id="prog" class="prog"></div>`;
  await drawCard();
}
async function drawCard() {
  const stats = await clubStats();
  const blob = await scorecardPNG(cardRound, S.settings.unit, stats, !!S.cardPortrait);
  const img = $('#cardImg');
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
  S.cardBlob = blob;
}
async function download(blob, name) {
  if (isNative) {
    const path = `GolfCam/${name}`;
    await saveFile(blob, path, (p) => $('#prog') && setProg(`폰에 저장 중 ${Math.round(p * 100)}%`));
    toast('저장됨: 내 파일 > Documents > GolfCam', 3500);
    return path;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
function stamp(r) {
  const d = new Date(r.date);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}
const safe = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '_');

async function exportZip() {
  const r = cardRound;
  const unit = S.settings.unit, u = unitLabel(unit);
  const clips = await db.clipsOf(r.id);
  const byId = Object.fromEntries(clips.map((c) => [c.id, c]));
  const files = [];
  const fd = (m) => (m == null || !isFinite(m) ? '' : fmtDist(m, unit));
  const rows = [['seq', 'file', 'play_hole', 'course_hole', 'nine', 'par', 'kind', 'shot_no', 'shot_name', 'club', 'carry_' + u, 'remain_center_' + u, 'remain_front_' + u, 'remain_back_' + u, 'penalty', 'lat', 'lon', 'gps_acc_m', 'time', 'duration_s']];
  const outRound = JSON.parse(JSON.stringify(r));
  outRound.unit = u;
  let seq = 0;
  r.order.forEach((key, hi) => {
    const hr = r.holes[key];
    const ohr = outRound.holes[key];
    ohr.playNo = hi + 1;
    ohr.score = holeScore(hr);
    const H = `H${String(hi + 1).padStart(2, '0')}`;
    hr.shots.forEach((s, i) => {
      const carry = shotCarry(hr, i);
      const os = ohr.shots[i];
      os.carry_m = carry != null ? Math.round(carry * 10) / 10 : null;
      os.clipFiles = [];
      (s.clipIds || []).forEach((cid, k) => {
        const c = byId[cid];
        if (!c) return;
        seq++;
        const rem = s.toGreen?.c != null ? `_남은${fmtDist(s.toGreen.c, unit)}${u}` : '';
        const prev = i > 0 && shotCarry(hr, i - 1) != null ? `_직전${fmtDist(shotCarry(hr, i - 1), unit)}${u}` : '';
        const name = `clips/${String(seq).padStart(3, '0')}_${H}_${shotName(s.n)}_${safe(s.clubLabel || s.club || 'x')}${rem}${prev}${k ? '_' + (k + 1) : ''}.${extOf(c.mime)}`;
        files.push({ name, blob: c.blob });
        os.clipFiles.push(name);
        rows.push([seq, name, hi + 1, hr.ref, hr.nine, hr.par, 'shot', s.n, shotName(s.n), s.clubLabel || s.club, fd(carry), fd(s.toGreen?.c), fd(s.toGreen?.f), fd(s.toGreen?.b), s.penalty || 0, s.pos?.[0] ?? '', s.pos?.[1] ?? '', s.acc != null ? Math.round(s.acc) : '', s.t, c.dur ?? '']);
      });
    });
    (hr.puttClips || []).forEach((p, pi) => {
      ohr.puttClips[pi].clipFiles = [];
      (p.clipIds || []).forEach((cid) => {
        const c = byId[cid];
        if (!c) return;
        seq++;
        const name = `clips/${String(seq).padStart(3, '0')}_${H}_퍼팅${p.n}.${extOf(c.mime)}`;
        files.push({ name, blob: c.blob });
        ohr.puttClips[pi].clipFiles.push(name);
        rows.push([seq, name, hi + 1, hr.ref, hr.nine, hr.par, 'putt', p.n, `퍼팅${p.n}`, 'PT', '', '', '', '', '', '', '', '', p.t, c.dur ?? '']);
      });
    });
  });
  setProg('카드 이미지 만드는 중…');
  const stats = await clubStats();
  outRound.totals = totals(r);
  outRound.clubStats = stats;
  const portrait = !!S.cardPortrait;
  files.push({ name: 'scorecard.png', blob: await scorecardPNG(r, unit, stats, portrait) });
  for (let i = 0; i < r.order.length; i++) {
    const k = r.order[i];
    if (!r.holes[k].finish) continue;
    files.push({ name: `cards/H${String(i + 1).padStart(2, '0')}_card.png`, blob: await holeCardPNG(r, k, unit, portrait) });
  }
  const csv = '﻿' + rows.map((x) => x.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  files.push({ name: 'clips.csv', blob: new Blob([csv], { type: 'text/csv' }) });
  files.push({ name: 'round.json', blob: new Blob([JSON.stringify(outRound, null, 2)], { type: 'application/json' }) });
  files.push({ name: 'README.txt', blob: new Blob([README(r, u)], { type: 'text/plain' }) });
  const groups = splitForZip(files);
  for (let gi = 0; gi < groups.length; gi++) {
    const zip = await makeZip(groups[gi], (p) => setProg(`ZIP 만드는 중 ${groups.length > 1 ? `(${gi + 1}/${groups.length}) ` : ''}${Math.round(p * 100)}%`));
    const saved = await download(zip, `golf_${stamp(r)}_${safe(r.courseName)}${groups.length > 1 ? `_part${gi + 1}` : ''}.zip`);
    if (saved) S.lastExport = saved;
  }
  if (isNative) {
    setProg('완료 — 내 파일 > Documents > GolfCam 폴더에 저장됨');
    if (S.lastExport && confirm('ZIP을 카톡/드라이브/Quick Share로 바로 보낼까요?')) await shareFile(S.lastExport, 'GolfCam 라운드').catch((e) => toast('공유 실패: ' + e.message));
  } else setProg('완료 — 다운로드 폴더를 확인하세요');
}
const setProg = (t) => ($('#prog').textContent = t);
const README = (r, u) => `골프 라운드 내보내기
코스: ${r.courseName}
날짜: ${new Date(r.date).toLocaleString('ko-KR')}
거리 단위: ${u}

clips/        샷 영상. 파일명 = 순번_플레이홀_샷이름_클럽_남은거리_직전샷비거리
cards/        홀별 결과 카드 이미지 (영상 사이에 넣는 용도)
scorecard.png 전체 스코어카드
clips.csv     영상별 정보 (홀, 샷, 클럽, 비거리, 남은거리 앞/중앙/뒤, GPS)
round.json    라운드 전체 데이터 (퍼트 수, 땡그랑/컨시드, 벌타 포함)

PC에서 합치기: python merge_round.py 이_ZIP_파일_또는_폴더
`;

// ---------------- 설정 ----------------
async function renderSettings() {
  show('settings');
  const st = S.settings;
  const stats = await clubStats();
  const est = await navigator.storage?.estimate?.().catch(() => null);
  $('#settings .body').innerHTML = `
    <div class="k">거리 단위</div><div class="seg">${[['m', '미터'], ['yd', '야드']].map(([v, l]) => `<button data-a="unit" data-v="${v}" class="${st.unit === v ? 'sel' : ''}">${l}</button>`).join('')}</div>
    <div class="k">촬영 방식</div><div class="seg">
      <button data-a="capture" data-v="inapp" class="${st.capture === 'inapp' ? 'sel' : ''}">앱 안에서 바로<small>빠름 · 클럽 변경 가능</small></button>
      <button data-a="capture" data-v="native" class="${st.capture === 'native' ? 'sel' : ''}">폰 카메라 앱<small>최고 화질(4K/60)</small></button></div>
    <div class="k">앱 촬영 화질 / 방향</div><div class="seg">${['720', '1080', '2160'].map((q) => `<button data-a="quality" data-v="${q}" class="${st.quality === q ? 'sel' : ''}">${q === '2160' ? '4K' : q + 'p'}</button>`).join('')}</div>
    <div class="seg">${[['portrait', '세로'], ['landscape', '가로']].map(([v, l]) => `<button data-a="orientation" data-v="${v}" class="${st.orientation === v ? 'sel' : ''}">${l}</button>`).join('')}</div>
    <div class="k">내 클럽 (기본 비거리 ${U()} · 기록 3개 이상이면 실제 기록 사용)</div>
    <div class="bag">${st.bag.map((c, i) => `<div class="bagrow"><label><input type="checkbox" data-a="bagOn" data-i="${i}" ${c.on ? 'checked' : ''}> <b>${esc(c.label)}</b> <small>${esc(c.name)}</small></label>
      ${c.id !== 'PT' ? `<input type="number" inputmode="numeric" data-a="bagD" data-i="${i}" value="${fmtDist(c.d, st.unit)}">` : '<span></span>'}
      <span class="st">${stats[c.id] ? `기록 ${stats[c.id].n} · ${D(stats[c.id].median)}${U()}` : ''}</span></div>`).join('')}</div>
    <button class="btn ghost wide" data-a="bagReset">클럽 기본값으로</button>
    <p class="hint">저장공간 사용: ${est ? (est.usage / 1e6).toFixed(0) + 'MB / ' + (est.quota / 1e9).toFixed(0) + 'GB' : '알 수 없음'}<br>영상은 폰 브라우저 저장소에만 있습니다. 라운드 후 꼭 "전체 내보내기"로 백업하세요.</p>`;
}
async function onSettings(a, el) {
  const st = S.settings;
  if (a === 'back') return S.round && !S.round.finished && S.prevView === 'round' ? (show('round'), renderRound()) : renderHome();
  if (['unit', 'capture', 'quality', 'orientation'].includes(a)) st[a] = el.dataset.v;
  if (a === 'bagReset') st.bag = DEFAULT_BAG.map((c) => ({ ...c }));
  await saveSettings(st);
  renderSettings();
}
function onSettingsInput(e) {
  const el = e.target;
  const i = +el.dataset.i;
  const st = S.settings;
  if (el.dataset.a === 'bagOn') st.bag[i].on = el.checked;
  if (el.dataset.a === 'bagD') {
    const v = +el.value;
    if (v > 0) st.bag[i].d = st.unit === 'yd' ? v / 1.09361 : v;
  }
  saveSettings(st);
}

// ---------------- 이벤트 연결 ----------------
function bind() {
  view = new HoleView($('#map'), (ll) => {
    if (SIM && S.simMove) return setSimPos(ll);
    S.target = ll;
    renderRound();
  });
  $('#home').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'startCourse') {
      startCourse(b.dataset.osm);
    }
    if (a === 'resume') resumeRound(b.dataset.id);
    if (a === 'retryGps') {
      navigator.geolocation?.getCurrentPosition(() => toast('위치 확인됨'), (err) => toast(err.code === 1 ? '위치 권한이 거부됨 — 크롬 설정 > 사이트 설정 > 위치에서 허용하세요' : '위치를 아직 못 잡았습니다', 4000), { enableHighAccuracy: true, timeout: 15000 });
    }
    if (a === 'openRound') openCard(b.dataset.id);
    if (a === 'settings') { S.prevView = 'home'; renderSettings(); }
    if (a === 'newCourse') {
      const name = prompt('코스 이름');
      if (!name) return;
      await saveCustomCourse(newCustomCourse(name));
      S.courses = await loadCourses();
      renderHome();
    }
  });
  $('#round').addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b) onRoundAction(b.dataset.a, b);
  });
  $('#roundSettings').addEventListener('click', () => { S.prevView = 'round'; renderSettings(); });
  $('#cam').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'stop') stopRec();
    if (b.dataset.a === 'cancel') {
      if (cam?.recording) await cam.stop();
      toast('영상 취소 (샷 기록은 유지)');
      closeCam();
    }
    if (b.dataset.a === 'camClub' && camCtx) {
      camCtx.shot.club = b.dataset.id;
      camCtx.shot.clubLabel = clubLabel(b.dataset.id);
      S.club = b.dataset.id;
      vib(15);
      saveRound();
      renderCamInfo();
    }
  });
  $('#card').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'back') return S.round && !S.round.finished && S.round.id === cardRound.id ? (show('round'), renderRound()) : renderHome();
    if (a === 'orient') { S.cardPortrait = b.dataset.o === 'port'; return openCard(cardRound.id); }
    if (a === 'savePng') return download(S.cardBlob, `scorecard_${stamp(cardRound)}.png`);
    if (a === 'zip') { b.disabled = true; try { await exportZip(); } catch (err) { setProg('오류: ' + err.message); } b.disabled = false; }
    if (a === 'resume') return resumeRound(cardRound.id);
    if (a === 'delRound') {
      if (!confirm('이 라운드와 영상을 모두 삭제할까요? 되돌릴 수 없습니다.')) return;
      for (const c of await db.clipMeta(cardRound.id)) await db.del('clips', c.id);
      await db.del('rounds', cardRound.id);
      if (S.round?.id === cardRound.id) S.round = null;
      renderHome();
    }
  });
  $('#settings').addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b && b.tagName !== 'INPUT') onSettings(b.dataset.a, b);
  });
  $('#settings').addEventListener('change', onSettingsInput);
  window.addEventListener('resize', () => S.view === 'round' && renderRound());
}

async function init() {
  S.settings = await loadSettings();
  S.courses = await loadCourses();
  bind();
  startGPS();
  if (SIM) {
    document.body.classList.add('sim');
    const q = new URLSearchParams(location.search);
    if (q.get('lat')) setSimPos([+q.get('lat'), +q.get('lon')]);
  }
  await renderHome();
  if ('serviceWorker' in navigator && !SIM && !isNative && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
}
init();
