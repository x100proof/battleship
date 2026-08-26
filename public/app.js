'use strict';

// ======================================================================
// Config
// ======================================================================

const MIN_SIZE = 2;
const MAX_SIZE = 12;
const STORAGE_KEY = 'battleship-v1';

// SVG board geometry (viewBox units)
const CELL = 64;
const HDR = 52;
const PAD = 8;

const SHIP_COLORS = ['#5a6b7c', '#7c5a6b', '#4e7d5b', '#6b5a8a', '#8a7c4e', '#4e6b8a'];

// ======================================================================
// State
// ======================================================================

// Persistent game state
let state = {
  phase: 'welcome',          // 'welcome' | 'setup' | 'play' | 'won'
  cols: 5,
  rows: 5,
  painted: [],               // setup phase: ["c,r", ...]
  ships: [],                 // play phase: [{ cells: ["c,r",...], sunk: false }]
  shots: {},                 // { "c,r": 'hit' | 'miss' }
  shotCount: 0,
  lastShot: null,            // ref of most recent shot (gets the pop animation)
  lastSunk: null,            // index of ship sunk by the most recent shot
  pin: null,                 // 4-digit PIN chosen at OK time, valid for this game
};

// Transient UI state (not persisted)
const ui = {
  selCol: null,
  selRow: null,
  locked: false,             // true briefly while a shot resolves (disables FIRE only)
  dragging: false,
  paintValue: true,
  preview: false,            // setup: showing real ships behind the PIN modal
  pinMode: 'entry',          // 'entry' verifies state.pin; 'set' captures a new one
  pinBuf: '',
  pinCb: null,
  pinCancelCb: null,
};

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s && typeof s === 'object' && s.phase && s.cols >= MIN_SIZE && s.rows >= MIN_SIZE) {
      state = Object.assign(state, s);
    }
  } catch {}
}

// ======================================================================
// Helpers
// ======================================================================

const $ = (id) => document.getElementById(id);
const letter = (i) => String.fromCharCode(65 + i);
const ref = (c, r) => `${c},${r}`;
const parseRef = (s) => s.split(',').map(Number);

function components(refs) {
  const set = new Set(refs);
  const seen = new Set();
  const comps = [];
  for (const start of set) {
    if (seen.has(start)) continue;
    const comp = [];
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const cur = queue.pop();
      comp.push(cur);
      const [c, r] = parseRef(cur);
      for (const [nc, nr] of [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]]) {
        const n = ref(nc, nr);
        if (set.has(n) && !seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    comps.push(comp);
  }
  return comps;
}

function isStraight(cells) {
  const pts = cells.map(parseRef);
  return pts.every((p) => p[1] === pts[0][1]) || pts.every((p) => p[0] === pts[0][0]);
}

function shipAt(r) {
  return state.ships.find((s) => s.cells.includes(r));
}

// ======================================================================
// SVG builders
// ======================================================================

function starPath(cx, cy, spikes, outer, inner, rot = 0) {
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const rad = i % 2 === 0 ? outer : inner;
    const a = rot + (Math.PI * i) / spikes;
    pts.push(`${(cx + Math.cos(a) * rad).toFixed(1)},${(cy + Math.sin(a) * rad).toFixed(1)}`);
  }
  return `M${pts.join('L')}Z`;
}

function missIcon(cx, cy, fresh) {
  return `<g class="shot-icon${fresh ? ' fresh' : ''}">
    <circle cx="${cx}" cy="${cy}" r="17" fill="none" stroke="#f4fbff" stroke-width="3.5" opacity="0.9"/>
    <circle cx="${cx}" cy="${cy}" r="8" fill="none" stroke="#f4fbff" stroke-width="3" opacity="0.65"/>
    <circle cx="${cx - 11}" cy="${cy - 14}" r="3.2" fill="#f4fbff"/>
    <circle cx="${cx + 1}" cy="${cy - 19}" r="2.6" fill="#f4fbff"/>
    <circle cx="${cx + 12}" cy="${cy - 13}" r="3.2" fill="#f4fbff"/>
  </g>`;
}

function hitIcon(cx, cy, fresh) {
  return `<g class="shot-icon${fresh ? ' fresh' : ''}">
    <path d="${starPath(cx, cy, 8, 24, 10)}" fill="#f2653f" stroke="#d24a27" stroke-width="2"/>
    <path d="${starPath(cx, cy, 5, 13, 6, 0.5)}" fill="#ffc94d"/>
    <circle cx="${cx}" cy="${cy}" r="4" fill="#fff6e0"/>
  </g>`;
}

function shipSvg(ship, fresh) {
  // Top-down deck view, drawn horizontally (bow to the right) and centred
  // on the ship's bounding box; the outer group rotates 90° for vertical
  // ships. The rotation must live on a DIFFERENT element from the CSS
  // reveal animation, whose `transform` keyframes would override it.
  const pts = ship.cells.map(parseRef);
  const horizontal = pts.every((p) => p[1] === pts[0][1]);
  const len = ship.cells.length;
  const minC = Math.min(...pts.map((p) => p[0]));
  const minR = Math.min(...pts.map((p) => p[1]));
  const cx = PAD + HDR + minC * CELL + ((horizontal ? len : 1) * CELL) / 2;
  const cy = PAD + HDR + minR * CELL + ((horizontal ? 1 : len) * CELL) / 2;
  const w = len * CELL - 12;
  const hh = (CELL - 22) / 2;          // half beam
  const x0 = cx - w / 2, x1 = cx + w / 2;
  const bowLen = len === 1 ? w * 0.42 : Math.min(CELL * 0.8, w * 0.35);
  const xb = x1 - bowLen;
  const r = 10;                        // stern corner radius
  const hull = `M ${x0} ${cy - hh + r}
    Q ${x0} ${cy - hh} ${x0 + r} ${cy - hh}
    H ${xb}
    Q ${x1 - 3} ${cy - hh} ${x1} ${cy}
    Q ${x1 - 3} ${cy + hh} ${xb} ${cy + hh}
    H ${x0 + r}
    Q ${x0} ${cy + hh} ${x0} ${cy + hh - r} Z`;

  const details = [];
  if (len === 1) {
    // Little dinghy: one bench, nothing else.
    details.push(`<rect x="${cx - 12}" y="${cy - 4}" width="16" height="8" rx="3" fill="#8194a5" stroke="#1b3a5b" stroke-width="1.5"/>`);
  } else {
    // Stern segment: bridge block with a funnel.
    details.push(`<rect x="${x0 + 8}" y="${cy - 11}" width="24" height="22" rx="5" fill="#8194a5" stroke="#1b3a5b" stroke-width="2"/>`);
    details.push(`<circle cx="${x0 + 20}" cy="${cy}" r="4.5" fill="#f2653f" stroke="#1b3a5b" stroke-width="1.5"/>`);
    // Mid segments: one identical cargo hatch per cell between stern and bow.
    for (let i = 1; i < len - 1; i++) {
      const sx = x0 + ((i + 0.5) / len) * w;
      details.push(`<rect x="${sx - 11}" y="${cy - 8}" width="22" height="16" rx="4" fill="#8194a5" stroke="#1b3a5b" stroke-width="1.5"/>`);
    }
    // Bow segment: deck chevrons tapering to the point.
    details.push(`<path d="M ${xb + 4} ${cy - 7} L ${x1 - 10} ${cy} L ${xb + 4} ${cy + 7}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`);
    details.push(`<circle cx="${xb - 2}" cy="${cy}" r="3" fill="#1b3a5b"/>`);
  }

  const rot = horizontal ? '' : ` transform="rotate(90 ${cx} ${cy})"`;
  return `<g${rot}><g class="${fresh ? 'ship-reveal' : ''}">
    <path d="${hull}" fill="#5a6b7c" stroke="#1b3a5b" stroke-width="2.5"/>
    ${details.join('')}
  </g></g>`;
}

function boardSvg(mode) {
  // mode: 'setup' | 'preview' | 'play'
  // 'preview' shows the painted fleet as real ships (behind the PIN modal).
  const { cols, rows } = state;
  const W = PAD * 2 + HDR + cols * CELL;
  const H = PAD * 2 + HDR + rows * CELL;
  const colX = (i) => PAD + HDR + i * CELL;
  const rowY = (j) => PAD + HDR + j * CELL;
  const parts = [];

  parts.push(`<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="grid" aria-label="Battleship board">`);
  parts.push(`<defs>
    <linearGradient id="seaGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4fb3e8"/><stop offset="1" stop-color="#2e8fcb"/>
    </linearGradient>
  </defs>`);

  // Sea frame
  parts.push(`<rect x="${colX(0) - 5}" y="${rowY(0) - 5}" width="${cols * CELL + 10}" height="${rows * CELL + 10}" rx="12" fill="#1e6fa8"/>`);

  // Setup component coloring
  let paintColor = {};
  let invalidSet = new Set();
  if (mode === 'setup') {
    const comps = components(state.painted);
    comps.forEach((comp, i) => {
      const bad = !isStraight(comp);
      comp.forEach((r) => {
        paintColor[r] = SHIP_COLORS[i % SHIP_COLORS.length];
        if (bad) invalidSet.add(r);
      });
    });
  }

  // Cells
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const r = ref(i, j);
      const x = colX(i), y = rowY(j);
      const painted = (mode === 'setup' || mode === 'preview') && state.painted.includes(r);
      const shot = mode === 'play' ? state.shots[r] : null;
      const sunkHere = mode === 'play' && shot === 'hit' && shipAt(r) && shipAt(r).sunk;
      let fill = 'url(#seaGrad)';
      if (painted && mode === 'setup') fill = invalidSet.has(r) ? '#f2653f' : paintColor[r];
      const interactive = mode === 'setup' ? ` class="paint-cell" data-cell="${r}"` : '';
      parts.push(`<rect${interactive} x="${x + 2}" y="${y + 2}" width="${CELL - 4}" height="${CELL - 4}" rx="7" fill="${fill}" stroke="rgba(255,255,255,0.35)" stroke-width="1.5"/>`);
      if (sunkHere) {
        parts.push(`<rect x="${x + 2}" y="${y + 2}" width="${CELL - 4}" height="${CELL - 4}" rx="7" fill="rgba(10,30,60,0.35)" pointer-events="none"/>`);
      }
      if (!painted && !shot) {
        const wy = y + CELL - 18;
        parts.push(`<path class="cell-wave" style="animation-delay:${(((i + j) % 6) * 0.4).toFixed(1)}s" d="M ${x + 13} ${wy} q 6.5 -7 13 0 t 13 0" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="3" stroke-linecap="round" pointer-events="none"/>`);
      }
    }
  }

  // Selection beams (play only)
  if (mode === 'play') {
    if (ui.selCol !== null) {
      parts.push(`<rect class="beam" x="${colX(ui.selCol) + 2}" y="${rowY(0)}" width="${CELL - 4}" height="${rows * CELL}" rx="7" fill="rgba(255,201,77,0.3)"/>`);
    }
    if (ui.selRow !== null) {
      parts.push(`<rect class="beam" x="${colX(0)}" y="${rowY(ui.selRow) + 2}" width="${cols * CELL}" height="${CELL - 4}" rx="7" fill="rgba(255,201,77,0.3)"/>`);
    }
    if (ui.selCol !== null && ui.selRow !== null) {
      const tx = colX(ui.selCol) + CELL / 2, ty = rowY(ui.selRow) + CELL / 2;
      parts.push(`<circle class="beam target-ring" cx="${tx}" cy="${ty}" r="23" fill="none" stroke="#f2653f" stroke-width="4.5" stroke-dasharray="10 7"/>`);
    }
  }

  // Sunk ships, then shot icons on top so explosions stay visible on the deck
  if (mode === 'play') {
    state.ships.forEach((ship, i) => {
      if (ship.sunk) parts.push(shipSvg(ship, i === state.lastSunk));
    });
    for (const [r, result] of Object.entries(state.shots)) {
      const [c, j] = parseRef(r);
      const cx = colX(c) + CELL / 2, cy = rowY(j) + CELL / 2;
      const fresh = r === state.lastShot;
      parts.push(result === 'miss' ? missIcon(cx, cy, fresh) : hitIcon(cx, cy, fresh));
    }
  }

  // Fleet preview: the painted cells rendered as the actual ships
  if (mode === 'preview') {
    components(state.painted)
      .filter(isStraight)
      .forEach((cells) => parts.push(shipSvg({ cells }, false)));
  }

  // Column letter headers (top)
  for (let i = 0; i < cols; i++) {
    const x = colX(i);
    const cls = mode === 'play'
      ? `hdr-btn${ui.selCol === i ? ' selected' : ''}`
      : 'hdr-btn static';
    const attrs = mode === 'play' ? ` data-col="${i}" role="button" tabindex="0" aria-label="Column ${letter(i)}"` : '';
    parts.push(`<g class="${cls}"${attrs}>
      <rect x="${x + 4}" y="${PAD + 3}" width="${CELL - 8}" height="${HDR - 6}" rx="12"/>
      <text x="${x + CELL / 2}" y="${PAD + HDR / 2}" font-size="30" text-anchor="middle" dy="0.36em">${letter(i)}</text>
    </g>`);
  }

  // Row number headers (left)
  for (let j = 0; j < rows; j++) {
    const y = rowY(j);
    const cls = mode === 'play'
      ? `hdr-btn${ui.selRow === j ? ' selected' : ''}`
      : 'hdr-btn static';
    const attrs = mode === 'play' ? ` data-row="${j}" role="button" tabindex="0" aria-label="Row ${j + 1}"` : '';
    parts.push(`<g class="${cls}"${attrs}>
      <rect x="${PAD + 3}" y="${y + 6}" width="${HDR - 6}" height="${CELL - 12}" rx="12"/>
      <text x="${PAD + HDR / 2}" y="${y + CELL / 2}" font-size="28" text-anchor="middle" dy="0.36em">${j + 1}</text>
    </g>`);
  }

  parts.push('</svg>');
  return parts.join('');
}

// ======================================================================
// Sounds (all synthesized with WebAudio — no audio files)
// ======================================================================

let AC = null;
function ac() {
  if (!AC) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    AC = new Ctx();
  }
  if (AC.state === 'suspended') AC.resume();
  return AC;
}

function noiseBuffer(ctx, dur) {
  const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * dur)), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function tone(ctx, { type = 'sine', f0, f1, t0, dur, gain = 0.3 }) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t0);
  if (f1) osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(ctx, { t0, dur, gain = 0.5, fStart = 2000, fEnd = 300 }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, dur);
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.frequency.setValueAtTime(fStart, t0);
  filt.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filt).connect(g).connect(ctx.destination);
  src.start(t0);
}

function sndClick(i) {
  const ctx = ac(); if (!ctx) return;
  tone(ctx, { type: 'triangle', f0: 430 + i * 36, t0: ctx.currentTime, dur: 0.09, gain: 0.18 });
}

function sndNope() {
  const ctx = ac(); if (!ctx) return;
  const t = ctx.currentTime;
  tone(ctx, { type: 'square', f0: 210, t0: t, dur: 0.1, gain: 0.12 });
  tone(ctx, { type: 'square', f0: 165, t0: t + 0.13, dur: 0.14, gain: 0.12 });
}

function sndMiss() {
  const ctx = ac(); if (!ctx) return;
  const t = ctx.currentTime;
  // Falling whistle of the bomb...
  tone(ctx, { type: 'sine', f0: 1150, f1: 320, t0: t, dur: 0.45, gain: 0.1 });
  // ...then a harmless sploosh into the sea.
  noise(ctx, { t0: t + 0.42, dur: 0.55, gain: 0.4, fStart: 1300, fEnd: 250 });
  tone(ctx, { type: 'sine', f0: 270, f1: 70, t0: t + 0.44, dur: 0.2, gain: 0.3 });
}

function sndHit() {
  const ctx = ac(); if (!ctx) return;
  const t = ctx.currentTime;
  noise(ctx, { t0: t, dur: 0.5, gain: 0.8, fStart: 2800, fEnd: 160 });
  tone(ctx, { type: 'sine', f0: 130, f1: 42, t0: t, dur: 0.35, gain: 0.6 });
}

function sndSunk() {
  const ctx = ac(); if (!ctx) return;
  sndHit();
  const t = ctx.currentTime + 0.4;
  // Glug-glug as she goes down.
  tone(ctx, { type: 'sine', f0: 240, f1: 60, t0: t, dur: 0.8, gain: 0.2 });
  for (let i = 0; i < 7; i++) {
    tone(ctx, { type: 'sine', f0: 180 + ((i * 97) % 260), t0: t + 0.05 + i * 0.1, dur: 0.07, gain: 0.14 });
  }
}

function sndWin() {
  const ctx = ac(); if (!ctx) return;
  const t = ctx.currentTime;
  [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => {
    tone(ctx, { type: 'triangle', f0: f, t0: t + i * 0.14, dur: 0.28, gain: 0.22 });
  });
}

// ======================================================================
// Rendering
// ======================================================================

function boatIconSvg(sunk) {
  return `<svg viewBox="0 0 40 30" class="${sunk ? 'sunk-flag' : ''}" aria-hidden="true">
    <path d="M4 18h32l-5 8H9z" fill="#5a6b7c"/>
    <rect x="14" y="10" width="12" height="8" rx="2" fill="#8194a5"/>
    <rect x="18" y="4" width="4" height="7" rx="1" fill="#f2653f"/>
    ${sunk ? '<path d="M2 22c5-4 10 4 15 0s10 4 15 0" fill="none" stroke="#2e8fcb" stroke-width="4" stroke-linecap="round"/>' : ''}
  </svg>`;
}

function renderChips() {
  const fleet = $('fleetChip');
  fleet.innerHTML = state.ships
    .map((s) => `<span class="fleet-boat${s.sunk ? ' sunk' : ''}">${boatIconSvg(s.sunk)}<span class="fleet-boat-len">${s.cells.length}</span></span>`)
    .join('');
  const left = state.ships.filter((s) => !s.sunk).length;
  fleet.setAttribute('aria-label', `${left} ships left to find`);
  $('shotChip').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="#1b3a5b" stroke-width="2.5"/>
      <path d="M12 1v6M12 17v6M1 12h6M17 12h6" stroke="#1b3a5b" stroke-width="2.5"/>
    </svg><span>${state.shotCount}</span>`;
}

function renderReadout() {
  $('readoutLetter').textContent = ui.selCol !== null ? letter(ui.selCol) : '·';
  $('readoutNumber').textContent = ui.selRow !== null ? String(ui.selRow + 1) : '·';
  const both = ui.selCol !== null && ui.selRow !== null;
  const already = both && state.shots[ref(ui.selCol, ui.selRow)];
  $('fireBtn').disabled = !both || !!already || ui.locked || state.phase !== 'play';
}

function renderSetup() {
  $('colsVal').textContent = state.cols;
  $('rowsVal').textContent = state.rows;
  const comps = components(state.painted);
  const bad = comps.filter((c) => !isStraight(c));
  const good = comps.filter((c) => isStraight(c));
  $('fleetSummary').innerHTML = good.length
    ? good
        .map((c) => c.length)
        .sort((a, b) => b - a)
        .map((n) => `<span class="fleet-pill">${n === 1 ? '1 cell' : `${n} cells`}</span>`)
        .join('')
    : '<span class="fleet-pill">No ships yet</span>';
  const err = $('setupError');
  if (bad.length) {
    err.textContent = 'Ships must be straight lines — fix the red ones!';
    err.hidden = false;
  } else {
    err.hidden = true;
  }
  $('okBtn').disabled = bad.length > 0 || good.length === 0;
  $('setupBoard').innerHTML = boardSvg(ui.preview ? 'preview' : 'setup');
  const svg = $('setupBoard').querySelector('svg');
  if (svg) svg.style.touchAction = 'none';
}

function renderPlay() {
  $('playBoard').innerHTML = boardSvg('play');
  renderChips();
  renderReadout();
}

function renderAll() {
  const phase = state.phase;
  document.body.classList.toggle('phase-play', phase === 'play' || phase === 'won');
  $('screen-welcome').hidden = phase !== 'welcome';
  $('screen-setup').hidden = phase !== 'setup';
  $('screen-play').hidden = phase !== 'play' && phase !== 'won';
  $('statusRow').hidden = phase !== 'play' && phase !== 'won';
  $('deck').hidden = phase !== 'play' && phase !== 'won';
  $('victory').hidden = phase !== 'won';
  if (phase === 'setup') renderSetup();
  if (phase === 'play' || phase === 'won') renderPlay();
  if (phase === 'won') showVictory(false);
}

// ======================================================================
// Victory
// ======================================================================

function fireworksSvg() {
  const colors = ['#ffc94d', '#f2653f', '#7cc6ea', '#2fa46a', '#ff8fb2', '#f4fbff'];
  let html = '';
  for (let i = 0; i < 7; i++) {
    const left = 5 + ((i * 37) % 80);
    const top = 4 + ((i * 53) % 55);
    const color = colors[i % colors.length];
    const delay = ((i * 0.23) % 1.4).toFixed(2);
    let lines = '';
    for (let k = 0; k < 10; k++) {
      const a = (Math.PI * 2 * k) / 10;
      lines += `<line x1="${50 + Math.cos(a) * 12}" y1="${50 + Math.sin(a) * 12}" x2="${50 + Math.cos(a) * 42}" y2="${50 + Math.sin(a) * 42}" stroke="${color}" stroke-width="5"/>`;
    }
    html += `<svg viewBox="0 0 100 100" style="left:${left}%;top:${top}%">
      <g class="fw-burst" style="animation-delay:${delay}s">${lines}<circle cx="50" cy="50" r="7" fill="${color}"/></g>
    </svg>`;
  }
  return html;
}

function showVictory(withSound) {
  $('fireworks').innerHTML = fireworksSvg();
  $('victoryStats').textContent =
    `You found ${state.ships.length === 1 ? 'the ship' : `all ${state.ships.length} ships`} in ${state.shotCount} shot${state.shotCount === 1 ? '' : 's'}!`;
  $('victory').hidden = false;
  if (withSound) sndWin();
}

// ======================================================================
// Actions
// ======================================================================

function fire() {
  if (ui.selCol === null || ui.selRow === null || ui.locked) return;
  const r = ref(ui.selCol, ui.selRow);
  if (state.shots[r]) { sndNope(); return; }
  ui.locked = true;
  // Clear the target now so the next coordinates can be picked while the
  // shot animation plays; locked only keeps FIRE disabled meanwhile.
  ui.selCol = null;
  ui.selRow = null;
  const ship = shipAt(r);
  state.shots[r] = ship ? 'hit' : 'miss';
  state.shotCount += 1;
  state.lastShot = r;
  state.lastSunk = null;
  let justWon = false;
  if (ship) {
    if (ship.cells.every((c) => state.shots[c] === 'hit')) {
      ship.sunk = true;
      state.lastSunk = state.ships.indexOf(ship);
      sndSunk();
    } else {
      sndHit();
    }
    justWon = state.ships.every((s) => s.sunk);
  } else {
    sndMiss();
  }
  save();
  renderPlay();
  setTimeout(() => {
    // Stop the pop/reveal animations replaying on later re-renders.
    state.lastShot = null;
    state.lastSunk = null;
    if (justWon) {
      // Show the whole revealed fleet for a beat (FIRE stays locked),
      // then bring up the victory overlay.
      renderPlay();
      setTimeout(() => {
        ui.locked = false;
        state.phase = 'won';
        save();
        renderAll();
        showVictory(true);
      }, 2000);
    } else {
      ui.locked = false;
      renderPlay();
    }
  }, ship && state.lastSunk !== null ? 1400 : 900);
}

function selectCol(i) {
  ui.selCol = ui.selCol === i ? null : i;
  sndClick(i);
  afterSelect();
}

function selectRow(j) {
  ui.selRow = ui.selRow === j ? null : j;
  sndClick(j + 3);
  afterSelect();
}

function afterSelect() {
  renderPlay();
  if (ui.selCol !== null && ui.selRow !== null && state.shots[ref(ui.selCol, ui.selRow)]) {
    sndNope();
    const readout = $('readout');
    readout.classList.remove('wiggle');
    void readout.offsetWidth;
    readout.classList.add('wiggle');
  }
}

function paintCell(r, value) {
  const has = state.painted.includes(r);
  if (value && !has) state.painted.push(r);
  else if (!value && has) state.painted = state.painted.filter((x) => x !== r);
  else return;
  save();
  renderSetup();
}

function confirmSetup() {
  const comps = components(state.painted);
  if (!comps.length || comps.some((c) => !isStraight(c))) return;
  // Show the fleet as real ships while the parent sets the game PIN.
  ui.preview = true;
  renderSetup();
  openPin('set', startGame, () => {
    ui.preview = false;
    renderSetup();
  });
}

function startGame(pin) {
  const comps = components(state.painted);
  if (!comps.length || comps.some((c) => !isStraight(c))) return;
  ui.preview = false;
  state.pin = pin;
  state.ships = comps.map((cells) => ({ cells, sunk: false }));
  state.shots = {};
  state.shotCount = 0;
  state.lastShot = null;
  state.lastSunk = null;
  state.phase = 'play';
  ui.selCol = null;
  ui.selRow = null;
  save();
  renderAll();
}

function gotoSetup() {
  state.phase = 'setup';
  state.pin = null;
  ui.preview = false;
  state.painted = [];
  state.ships = [];
  state.shots = {};
  state.shotCount = 0;
  state.lastShot = null;
  state.lastSunk = null;
  save();
  renderAll();
}

// ======================================================================
// PIN modal
// ======================================================================

function openPin(mode, cb, cancelCb) {
  ui.pinMode = mode;
  ui.pinBuf = '';
  ui.pinCb = cb;
  ui.pinCancelCb = cancelCb || null;
  $('pinTitle').textContent = mode === 'set' ? 'Set a PIN for this game' : 'Grown-ups only';
  updatePinDots();
  $('pinModal').hidden = false;
}

function closePin(cancelled) {
  $('pinModal').hidden = true;
  const cancelCb = ui.pinCancelCb;
  ui.pinCb = null;
  ui.pinCancelCb = null;
  if (cancelled && cancelCb) cancelCb();
}

function updatePinDots() {
  const dots = $('pinDots').children;
  for (let i = 0; i < dots.length; i++) {
    dots[i].classList.toggle('filled', i < ui.pinBuf.length);
  }
}

function pinDigit(d) {
  if (ui.pinBuf.length >= 4) return;
  ui.pinBuf += d;
  updatePinDots();
  if (ui.pinBuf.length === 4) {
    // 'set' accepts any 4 digits; 'entry' must match the game's PIN
    // (games saved before PINs existed have none — let those through).
    if (ui.pinMode === 'set' || !state.pin || ui.pinBuf === state.pin) {
      const pin = ui.pinBuf;
      const cb = ui.pinCb;
      closePin(false);
      if (cb) cb(pin);
    } else {
      sndNope();
      const dots = $('pinDots');
      dots.classList.remove('shake');
      void dots.offsetWidth;
      dots.classList.add('shake');
      ui.pinBuf = '';
      setTimeout(updatePinDots, 350);
    }
  }
}

function buildPinPad() {
  const pad = $('pinPad');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  pad.innerHTML = keys
    .map((k) =>
      k === ''
        ? '<span></span>'
        : `<button type="button" data-key="${k}">${k}</button>`
    )
    .join('');
  pad.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-key]');
    if (!btn) return;
    const k = btn.dataset.key;
    if (k === '⌫') {
      ui.pinBuf = ui.pinBuf.slice(0, -1);
      updatePinDots();
    } else {
      pinDigit(k);
    }
  });
}

// ======================================================================
// Wiring
// ======================================================================

function wire() {
  buildPinPad();

  // Play board: letter/number header buttons. Selection happens on
  // pointerdown (not click) so a tap still registers when a pending
  // re-render replaces the SVG before the finger lifts.
  const selectFromBtn = (btn) => {
    if (btn.dataset.col !== undefined) selectCol(Number(btn.dataset.col));
    else if (btn.dataset.row !== undefined) selectRow(Number(btn.dataset.row));
  };
  $('playBoard').addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.hdr-btn');
    if (!btn || state.phase !== 'play') return;
    selectFromBtn(btn);
  });
  $('playBoard').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const btn = e.target.closest('.hdr-btn');
    if (!btn || state.phase !== 'play') return;
    e.preventDefault();
    selectFromBtn(btn);
  });

  // Setup board: paint with click or drag
  const setupBoard = $('setupBoard');
  setupBoard.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('[data-cell]');
    if (!cell) return;
    e.preventDefault();
    const r = cell.dataset.cell;
    ui.dragging = true;
    ui.paintValue = !state.painted.includes(r);
    paintCell(r, ui.paintValue);
  });
  setupBoard.addEventListener('pointermove', (e) => {
    if (!ui.dragging) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest ? el.closest('[data-cell]') : null;
    if (cell) paintCell(cell.dataset.cell, ui.paintValue);
  });
  window.addEventListener('pointerup', () => { ui.dragging = false; });
  window.addEventListener('pointercancel', () => { ui.dragging = false; });

  // Steppers
  document.querySelectorAll('.step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.step;
      const next = state[key] + Number(btn.dataset.dir);
      if (next < MIN_SIZE || next > MAX_SIZE) return;
      state[key] = next;
      state.painted = state.painted.filter((r) => {
        const [c, j] = parseRef(r);
        return c < state.cols && j < state.rows;
      });
      save();
      renderSetup();
    });
  });

  $('clearBtn').addEventListener('click', () => {
    state.painted = [];
    save();
    renderSetup();
  });

  $('okBtn').addEventListener('click', confirmSetup);
  $('fireBtn').addEventListener('click', fire);
  // The PIN only guards a game in progress; otherwise setup opens freely.
  $('grownupBtn').addEventListener('click', () => {
    if (state.phase === 'play') openPin('entry', gotoSetup);
    else gotoSetup();
  });
  $('welcomeSetupBtn').addEventListener('click', gotoSetup);
  $('playAgainBtn').addEventListener('click', gotoSetup);
  $('pinCancel').addEventListener('click', () => closePin(true));
  $('pinModal').addEventListener('click', (e) => {
    if (e.target === $('pinModal')) closePin(true);
  });

  // Wake the audio context on the first interaction (autoplay policy).
  document.addEventListener('pointerdown', () => ac(), { once: true });
}

// ======================================================================
// Boot
// ======================================================================

load();
if (state.phase === 'setup') {
  // A refresh during setup stays in setup (it's PIN-gated to reach, and
  // the child never sees this device mid-setup).
} else if (state.phase !== 'play' && state.phase !== 'won') {
  state.phase = 'welcome';
}
state.lastShot = null;   // no pop/reveal replay on page load
state.lastSunk = null;
wire();
renderAll();
