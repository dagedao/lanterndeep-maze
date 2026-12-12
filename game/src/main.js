// Lanterndeep — The Cartographer's Maze
// Ten procedural depths under a drowned city. You carry the last surveyor's
// lantern: walk the corridors, chart the map as it fills in behind you,
// gather ember gems, and reach the glowing stair before your time runs long.
// Keyboard (arrows / WASD), mouse (click a corridor to pathfind), touch (swipe).
// No assets, no network: every wall, glow and note is drawn or synthesised here.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
const SEED0 = Number(params.get('seed') || 0) || 0;

// ---------- deterministic rng (mulberry32) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- depth themes: each band of depths re-lights the stone ----------
const THEMES = [
  { name: 'The Flooded Archive', wall: '#2b3a5e', wallTop: '#42588c', floor: '#141c30', floorAlt: '#18223a', accent: '#ffb454', gem: '#ffcf6e', glow: '255,180,84' },
  { name: 'The Verdigris Vaults', wall: '#1f4a44', wallTop: '#2f6f63', floor: '#0f2422', floorAlt: '#132c2a', accent: '#7ef0c1', gem: '#a7ffd9', glow: '126,240,193' },
  { name: 'The Ember Galleries', wall: '#5e2b2b', wallTop: '#8c4242', floor: '#2a1414', floorAlt: '#331919', accent: '#ff8a5c', gem: '#ffc46e', glow: '255,138,92' },
  { name: 'The Violet Deep', wall: '#3d2b5e', wallTop: '#5a428c', floor: '#1b1430', floorAlt: '#211a3a', accent: '#c49aff', gem: '#e3c8ff', glow: '196,154,255' },
  { name: 'The Gilded Heart', wall: '#5e4a1f', wallTop: '#8c6f2f', floor: '#2a2110', floorAlt: '#332913', accent: '#ffd76e', gem: '#fff0a8', glow: '255,215,110' },
];
const DEPTHS = 10;
const depthSize = (d) => 11 + d * 2;            // 13 .. 31 cells across
const depthGems = (d) => 3 + Math.floor(d / 2); // 3 .. 7 ember gems

// ---------- maze generation: recursive backtracker + braiding ----------
// Grid cells carry wall flags N=1 E=2 S=4 W=8. Braiding knocks out extra
// walls at dead ends so routes loop and shortcuts exist.
const DIRS = [
  { dx: 0, dy: -1, bit: 1, opp: 4, key: 'up' },
  { dx: 1, dy: 0, bit: 2, opp: 8, key: 'right' },
  { dx: 0, dy: 1, bit: 4, opp: 1, key: 'down' },
  { dx: -1, dy: 0, bit: 8, opp: 2, key: 'left' },
];

function generateMaze(w, h, rand) {
  const walls = new Uint8Array(w * h).fill(15);
  const seen = new Uint8Array(w * h);
  const stack = [[0, 0]];
  seen[0] = 1;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[ny * w + nx];
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rand() * options.length)];
    const nx = x + d.dx, ny = y + d.dy;
    walls[y * w + x] &= ~d.bit;
    walls[ny * w + nx] &= ~d.opp;
    seen[ny * w + nx] = 1;
    stack.push([nx, ny]);
  }
  // braid: open ~35% of dead ends into loops
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const open = DIRS.filter((d) => !(walls[i] & d.bit)).length;
    if (open === 1 && rand() < 0.35) {
      const closed = DIRS.filter((d) => {
        const nx = x + d.dx, ny = y + d.dy;
        return (walls[i] & d.bit) && nx >= 0 && ny >= 0 && nx < w && ny < h;
      });
      if (closed.length) {
        const d = closed[Math.floor(rand() * closed.length)];
        walls[i] &= ~d.bit;
        walls[(y + d.dy) * w + (x + d.dx)] &= ~d.opp;
      }
    }
  }
  return walls;
}

// BFS distances / path over open passages. Returns dist array + prev array.
function bfs(walls, w, h, sx, sy) {
  const dist = new Int32Array(w * h).fill(-1);
  const prev = new Int32Array(w * h).fill(-1);
  const queue = [sy * w + sx];
  dist[sy * w + sx] = 0;
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head], x = i % w, y = (i / w) | 0;
    for (const d of DIRS) {
      if (walls[i] & d.bit) continue;
      const nx = x + d.dx, ny = y + d.dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (dist[ni] !== -1) continue;
      dist[ni] = dist[i] + 1;
      prev[ni] = i;
      queue.push(ni);
    }
  }
  return { dist, prev };
}

function pathTo(prev, w, tx, ty) {
  const cells = [];
  let i = ty * w + tx;
  while (i !== -1) { cells.push([i % w, (i / w) | 0]); i = prev[i]; }
  return cells.reverse();
}

// ---------- game state ----------
const S = {
  mode: 'title',           // title | play | paused | clear | victory
  depth: 1,
  w: 0, h: 0, walls: null, theme: THEMES[0],
  px: 0, py: 0,            // player cell
  rx: 0, ry: 0,            // rendered (tweened) position in cell units
  exit: [0, 0], gems: [],  // gems: {x,y,taken}
  explored: null,          // Uint8Array: charted cells (the filling map)
  trail: [],               // recent cells, drawn as chalk marks
  steps: 0, time: 0, score: 0, gemsGot: 0, hints: 0,
  par: 0, bestPath: 0,
  queue: [],               // click-to-move path cells
  held: null,              // held direction key
  moveT: 0,                // tween progress 0..1 toward px,py
  fromX: 0, fromY: 0,
  hintPath: null, hintUntil: 0,
  particles: [],
  muted: false,
  clearStats: null,
  best: loadBest(),
  buttons: [],             // clickable rects rebuilt each frame {x,y,w,h,id,label}
  hover: null,
  seedBase: SEED0 || (Math.random() * 1e9) | 0,
  startedAt: 0,
};

function loadBest() {
  try { return JSON.parse(localStorage.getItem('lanterndeep-best') || '{}'); }
  catch { return {}; }
}
function saveBest() {
  try { localStorage.setItem('lanterndeep-best', JSON.stringify(S.best)); } catch { /* private mode */ }
}

function startDepth(depth) {
  S.depth = depth;
  const size = depthSize(depth);
  S.w = size; S.h = size;
  S.theme = THEMES[Math.min(THEMES.length - 1, Math.floor((depth - 1) / 2))];
  const rand = mulberry32(S.seedBase + depth * 7919);
  S.walls = generateMaze(size, size, rand);
  S.px = 0; S.py = 0; S.rx = 0; S.ry = 0; S.fromX = 0; S.fromY = 0; S.moveT = 1;
  // exit: the farthest reachable cell from the entrance
  const { dist } = bfs(S.walls, size, size, 0, 0);
  let far = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] > dist[far]) far = i;
  S.exit = [far % size, (far / size) | 0];
  S.bestPath = dist[far];
  S.par = Math.round(S.bestPath * 1.6); // seconds of par time
  // gems: scattered far from entrance, spread apart, never on the exit
  S.gems = [];
  const candidates = [];
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] > S.bestPath * 0.35 && i !== far) candidates.push(i);
  }
  candidates.sort(() => rand() - 0.5);
  for (const i of candidates) {
    if (S.gems.length >= depthGems(depth)) break;
    const gx = i % size, gy = (i / size) | 0;
    if (S.gems.some((g) => Math.abs(g.x - gx) + Math.abs(g.y - gy) < size / 3)) continue;
    S.gems.push({ x: gx, y: gy, taken: false });
  }
  S.explored = new Uint8Array(size * size);
  S.trail = [[0, 0]];
  S.steps = 0; S.time = 0; S.gemsGot = 0; S.hints = 0;
  S.queue = []; S.held = null; S.hintPath = null; S.particles = [];
  chartAround(0, 0);
  S.mode = 'play';
  announce(`Depth ${depth}: ${S.theme.name}. Find the glowing stair.`);
}

function chartAround(x, y) {
  // The lantern charts the cell you stand in and every passage you can see.
  const R = 2;
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= S.w || ny >= S.h) continue;
    if (Math.abs(dx) + Math.abs(dy) <= R) S.explored[ny * S.w + nx] = 1;
  }
}

function announce(text) { statusEl.textContent = text; }
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------- synthesised sound (WebAudio, no assets) ----------
let audio = null;
function ensureAudio() {
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function tone(freq, dur = 0.12, type = 'sine', gain = 0.05, when = 0) {
  if (S.muted || !audio) return;
  const t = audio.currentTime + when;
  const osc = audio.createOscillator(), g = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t); osc.stop(t + dur + 0.02);
}
const sfx = {
  step: () => tone(180 + Math.random() * 40, 0.05, 'triangle', 0.015),
  bump: () => tone(90, 0.09, 'square', 0.02),
  gem: () => { tone(880, 0.14, 'sine', 0.05); tone(1318, 0.2, 'sine', 0.045, 0.07); },
  hint: () => tone(523, 0.16, 'sine', 0.04),
  clear: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.05, i * 0.1)),
  victory: () => [392, 523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.3, 'triangle', 0.05, i * 0.13)),
};

// ---------- movement ----------
function tryStep(dir) {
  if (S.mode !== 'play' || S.moveT < 1) return false;
  const i = S.py * S.w + S.px;
  if (S.walls[i] & dir.bit) { sfx.bump(); spawnBump(dir); return false; }
  S.fromX = S.px; S.fromY = S.py;
  S.px += dir.dx; S.py += dir.dy;
  S.moveT = 0;
  S.steps++;
  sfx.step();
  return true;
}

function arrive() {
  chartAround(S.px, S.py);
  const last = S.trail[S.trail.length - 1];
  if (!last || last[0] !== S.px || last[1] !== S.py) {
    S.trail.push([S.px, S.py]);
    if (S.trail.length > 400) S.trail.shift();
  }
  for (const g of S.gems) {
    if (!g.taken && g.x === S.px && g.y === S.py) {
      g.taken = true; S.gemsGot++; S.score += 150;
      sfx.gem(); burst(g.x, g.y, S.theme.gem, 22);
      announce(`Ember gem ${S.gemsGot} of ${S.gems.length}.`);
    }
  }
  if (S.px === S.exit[0] && S.py === S.exit[1]) clearDepth();
}

function clearDepth() {
  const timeBonus = Math.max(0, Math.round((S.par - S.time) * 10));
  const stepBonus = Math.max(0, (S.bestPath * 2 - S.steps)) * 5;
  const gemBonus = S.gemsGot === S.gems.length ? 300 : 0;
  const gained = 500 + timeBonus + stepBonus + gemBonus;
  S.score += gained;
  const stars = 1 + (S.time <= S.par ? 1 : 0) + (S.gemsGot === S.gems.length ? 1 : 0);
  const prevBest = S.best[S.depth];
  if (!prevBest || S.time < prevBest) { S.best[S.depth] = Math.round(S.time); saveBest(); }
  S.clearStats = { gained, timeBonus, stepBonus, gemBonus, stars, prevBest };
  burst(S.exit[0], S.exit[1], S.theme.accent, 60);
  if (S.depth >= DEPTHS) { S.mode = 'victory'; sfx.victory(); announce('You reached the Gilded Heart. Victory!'); }
  else { S.mode = 'clear'; sfx.clear(); announce(`Depth ${S.depth} charted in ${fmtTime(S.time)}.`); }
}

function useHint() {
  if (S.mode !== 'play') return;
  const { prev } = bfs(S.walls, S.w, S.h, S.px, S.py);
  S.hintPath = pathTo(prev, S.w, S.exit[0], S.exit[1]);
  S.hintUntil = performance.now() + 2600;
  S.hints++; S.score = Math.max(0, S.score - 40);
  sfx.hint();
  announce('A thread of light shows the way, briefly. Minus 40 points.');
}

function burst(cx, cy, color, n) {
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2, v = 0.6 + Math.random() * 2.2;
    S.particles.push({ x: cx + 0.5, y: cy + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.8, life: 1, color, r: 0.03 + Math.random() * 0.05 });
  }
}
function spawnBump(dir) {
  burst(S.px + dir.dx * 0.4, S.py + dir.dy * 0.4, '#8fa3c8', 4);
}

function update(dt) {
  if (S.mode === 'play') {
    S.time += dt;
    if (S.moveT < 1) {
      S.moveT = Math.min(1, S.moveT + dt * 7.5);
      const e = S.moveT * S.moveT * (3 - 2 * S.moveT); // smoothstep
      S.rx = S.fromX + (S.px - S.fromX) * e;
      S.ry = S.fromY + (S.py - S.fromY) * e;
      if (S.moveT >= 1) arrive();
    } else if (S.queue.length) {
      const [nx, ny] = S.queue[0];
      const dir = DIRS.find((d) => S.px + d.dx === nx && S.py + d.dy === ny);
      if (dir && tryStep(dir)) S.queue.shift(); else S.queue = [];
    } else if (S.held) {
      tryStep(S.held);
    }
  }
  for (const p of S.particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 2.4 * dt; p.life -= dt * 0.9;
  }
  S.particles = S.particles.filter((p) => p.life > 0);
}

// ---------- layout & rendering ----------
let VW = 0, VH = 0, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  VW = window.innerWidth; VH = window.innerHeight;
  canvas.width = Math.round(VW * DPR); canvas.height = Math.round(VH * DPR);
}
window.addEventListener('resize', resize);
resize();

function layout() {
  const panelW = VW > 900 ? 320 : 0;
  const availW = VW - panelW, availH = VH;
  const board = Math.min(availW, availH) - 36;
  return {
    panelW, board,
    bx: (availW - board) / 2, by: (availH - board) / 2,
    cell: board / Math.max(S.w, 1),
  };
}

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground(now) {
  const g = ctx.createRadialGradient(VW / 2, VH / 2, 80, VW / 2, VH / 2, Math.max(VW, VH) * 0.75);
  g.addColorStop(0, '#16203c'); g.addColorStop(0.55, '#0d1428'); g.addColorStop(1, '#070b18');
  ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
  // drifting dust motes in the lantern air
  ctx.fillStyle = 'rgba(255,214,150,0.35)';
  for (let i = 0; i < 46; i++) {
    const x = ((i * 173.3 + now * 0.008 * (1 + (i % 5))) % VW);
    const y = ((i * 97.7 + Math.sin(now / 2400 + i) * 14 + VH) % VH);
    ctx.globalAlpha = 0.12 + 0.2 * ((i * 7) % 10) / 10;
    ctx.beginPath(); ctx.arc(x, y, 1.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawMaze(L, now) {
  const { bx, by, board, cell } = L, T = S.theme;
  // board slab
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 34; ctx.shadowOffsetY = 10;
  rr(bx - 10, by - 10, board + 20, board + 20, 16);
  ctx.fillStyle = '#0b1020'; ctx.fill();
  ctx.restore();
  rr(bx - 10, by - 10, board + 20, board + 20, 16);
  ctx.strokeStyle = 'rgba(255,200,120,0.28)'; ctx.lineWidth = 1.5; ctx.stroke();

  // floor tiles
  for (let y = 0; y < S.h; y++) for (let x = 0; x < S.w; x++) {
    ctx.fillStyle = (x + y) % 2 ? T.floor : T.floorAlt;
    ctx.fillRect(bx + x * cell, by + y * cell, cell + 0.5, cell + 0.5);
  }
  // chalk trail of where you have walked
  ctx.fillStyle = 'rgba(240,230,200,0.5)';
  for (const [x, y] of S.trail) {
    ctx.beginPath();
    ctx.arc(bx + (x + 0.5) * cell, by + (y + 0.5) * cell, Math.max(1.6, cell * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }
  // hint thread
  if (S.hintPath && now < S.hintUntil) {
    ctx.strokeStyle = `rgba(${T.glow},${0.55 + 0.35 * Math.sin(now / 130)})`;
    ctx.lineWidth = Math.max(2, cell * 0.12); ctx.setLineDash([cell * 0.3, cell * 0.22]);
    ctx.beginPath();
    S.hintPath.forEach(([x, y], i) => {
      const px = bx + (x + 0.5) * cell, py = by + (y + 0.5) * cell;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.stroke(); ctx.setLineDash([]);
  }
  drawExit(L, now);
  for (const g of S.gems) if (!g.taken) drawGem(L, g, now);
  drawWalls(L);
  drawPlayer(L, now);
  // particles
  for (const p of S.particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(bx + p.x * cell, by + p.y * cell, p.r * cell, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // lantern darkness: bright near you, dim at the edges, never fully blind
  const cx = bx + (S.rx + 0.5) * cell, cy = by + (S.ry + 0.5) * cell;
  const flicker = 1 + Math.sin(now / 90) * 0.012 + Math.sin(now / 37) * 0.008;
  const rad = cell * 5.2 * flicker;
  const dark = ctx.createRadialGradient(cx, cy, rad * 0.25, cx, cy, rad * 1.9);
  dark.addColorStop(0, 'rgba(4,6,16,0)');
  dark.addColorStop(0.55, 'rgba(4,6,16,0.18)');
  dark.addColorStop(1, 'rgba(4,6,16,0.62)');
  ctx.save();
  rr(bx, by, board, board, 8); ctx.clip();
  ctx.fillStyle = dark; ctx.fillRect(bx, by, board, board);
  const warm = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
  warm.addColorStop(0, `rgba(${T.glow},0.20)`);
  warm.addColorStop(1, `rgba(${T.glow},0)`);
  ctx.fillStyle = warm; ctx.fillRect(bx, by, board, board);
  ctx.restore();
}

function drawWalls(L) {
  const { bx, by, cell } = L, T = S.theme;
  const thick = Math.max(3, cell * 0.17);
  ctx.lineCap = 'round';
  const seg = (x1, y1, x2, y2, style, width, dy = 0) => {
    ctx.strokeStyle = style; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1 + dy); ctx.lineTo(x2, y2 + dy); ctx.stroke();
  };
  // shadow pass, body pass, lit top edge — gives the stone depth
  for (const [style, width, dy] of [['rgba(0,0,0,0.45)', thick, thick * 0.32], [T.wall, thick, 0], [T.wallTop, thick * 0.42, -thick * 0.26]]) {
    for (let y = 0; y < S.h; y++) for (let x = 0; x < S.w; x++) {
      const wv = S.walls[y * S.w + x];
      const x0 = bx + x * cell, y0 = by + y * cell, x1 = x0 + cell, y1 = y0 + cell;
      if (wv & 1) seg(x0, y0, x1, y0, style, width, dy);
      if (wv & 8) seg(x0, y0, x0, y1, style, width, dy);
      if (y === S.h - 1 && (wv & 4)) seg(x0, y1, x1, y1, style, width, dy);
      if (x === S.w - 1 && (wv & 2)) seg(x1, y0, x1, y1, style, width, dy);
    }
  }
}

function drawExit(L, now) {
  const { bx, by, cell } = L, T = S.theme;
  const cx = bx + (S.exit[0] + 0.5) * cell, cy = by + (S.exit[1] + 0.5) * cell;
  const pulse = 0.5 + 0.5 * Math.sin(now / 420);
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * (1.1 + pulse * 0.35));
  glow.addColorStop(0, `rgba(${T.glow},0.75)`);
  glow.addColorStop(1, `rgba(${T.glow},0)`);
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, cell * 1.5, 0, Math.PI * 2); ctx.fill();
  // stair arch
  ctx.strokeStyle = T.accent; ctx.lineWidth = Math.max(2, cell * 0.09);
  ctx.beginPath(); ctx.arc(cx, cy + cell * 0.18, cell * 0.3, Math.PI, 0); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - cell * 0.3, cy + cell * 0.18); ctx.lineTo(cx - cell * 0.3, cy + cell * 0.34);
  ctx.moveTo(cx + cell * 0.3, cy + cell * 0.18); ctx.lineTo(cx + cell * 0.3, cy + cell * 0.34);
  ctx.stroke();
  ctx.fillStyle = '#fff6dd';
  ctx.beginPath(); ctx.arc(cx, cy - cell * 0.02, cell * (0.1 + pulse * 0.03), 0, Math.PI * 2); ctx.fill();
}

function drawGem(L, g, now) {
  const { bx, by, cell } = L, T = S.theme;
  const cx = bx + (g.x + 0.5) * cell;
  const cy = by + (g.y + 0.5) * cell + Math.sin(now / 500 + g.x * 2 + g.y) * cell * 0.05;
  const r = cell * 0.21;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.65);
  glow.addColorStop(0, `rgba(${T.glow},0.5)`); glow.addColorStop(1, `rgba(${T.glow},0)`);
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, cell * 0.65, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = T.gem;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.72, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.72, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(cx - r * 0.2, cy - r * 0.3, r * 0.22, 0, Math.PI * 2); ctx.fill();
}

function drawPlayer(L, now) {
  const { bx, by, cell } = L, T = S.theme;
  const cx = bx + (S.rx + 0.5) * cell;
  const bob = S.moveT < 1 ? Math.abs(Math.sin(now / 70)) * cell * 0.05 : Math.sin(now / 600) * cell * 0.02;
  const cy = by + (S.ry + 0.5) * cell - bob;
  // cloak
  ctx.fillStyle = '#3d5a8f';
  ctx.beginPath(); ctx.arc(cx, cy + cell * 0.08, cell * 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = T.accent; ctx.lineWidth = Math.max(1.5, cell * 0.05); ctx.stroke();
  // hood + face
  ctx.fillStyle = '#f2d7b6';
  ctx.beginPath(); ctx.arc(cx, cy - cell * 0.08, cell * 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#31456e';
  ctx.beginPath(); ctx.arc(cx, cy - cell * 0.14, cell * 0.19, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
  // lantern in hand
  const lx = cx + cell * 0.34, ly = cy + cell * 0.16 + Math.sin(now / 300) * cell * 0.03;
  const glow = ctx.createRadialGradient(lx, ly, 0, lx, ly, cell * 0.8);
  glow.addColorStop(0, `rgba(${T.glow},0.85)`); glow.addColorStop(1, `rgba(${T.glow},0)`);
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(lx, ly, cell * 0.8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3a2c14'; rr(lx - cell * 0.09, ly - cell * 0.13, cell * 0.18, cell * 0.26, cell * 0.04); ctx.fill();
  ctx.fillStyle = '#ffe9a8'; rr(lx - cell * 0.055, ly - cell * 0.08, cell * 0.11, cell * 0.16, cell * 0.03); ctx.fill();
}

// ---------- side panel: the chart that fills as you walk ----------
function button(x, y, w, h, id, label, accent = false) {
  const hot = S.hover === id;
  rr(x, y, w, h, 10);
  ctx.fillStyle = accent ? (hot ? '#ffc978' : '#ffb454') : (hot ? 'rgba(120,150,220,0.32)' : 'rgba(90,115,180,0.18)');
  ctx.fill();
  ctx.strokeStyle = accent ? '#ffe0ae' : 'rgba(160,185,240,0.45)';
  ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = accent ? '#2a1a05' : '#e8eefc';
  ctx.font = `600 ${Math.min(17, h * 0.42)}px Georgia, serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  S.buttons.push({ x, y, w, h, id });
}

function stat(x, y, label, value, color = '#f4ead2') {
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(190,205,240,0.75)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText(label.toUpperCase(), x, y);
  ctx.fillStyle = color;
  ctx.font = '700 24px Georgia, serif';
  ctx.fillText(value, x, y + 27);
}

function drawPanel(L, now) {
  if (!L.panelW) return;
  const x = VW - L.panelW + 22, w = L.panelW - 44;
  let y = 34;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd98f';
  ctx.font = '700 30px Georgia, serif';
  ctx.fillText('LANTERNDEEP', x, y + 24);
  ctx.fillStyle = 'rgba(205,218,248,0.85)';
  ctx.font = 'italic 14px Georgia, serif';
  ctx.fillText("The Cartographer's Maze", x, y + 48);
  y += 72;
  ctx.fillStyle = '#f4ead2';
  ctx.font = '700 19px Georgia, serif';
  ctx.fillText(`Depth ${S.depth} of ${DEPTHS}`, x, y);
  ctx.fillStyle = '#ffd98f';
  ctx.font = 'italic 16px Georgia, serif';
  ctx.fillText(S.theme.name, x + 118, y);
  // depth pips
  for (let d = 1; d <= DEPTHS; d++) {
    ctx.fillStyle = d < S.depth ? '#ffb454' : d === S.depth ? '#ffe9a8' : 'rgba(140,160,210,0.3)';
    ctx.beginPath(); ctx.arc(x + 8 + (d - 1) * 22, y + 20, d === S.depth ? 6 : 4.5, 0, Math.PI * 2); ctx.fill();
  }
  y += 48;
  const overPar = S.time > S.par;
  stat(x, y, 'Time', fmtTime(S.time), overPar ? '#ff9d7a' : '#f4ead2');
  stat(x + w / 2, y, 'Par', fmtTime(S.par));
  y += 62;
  stat(x, y, 'Steps', String(S.steps));
  stat(x + w / 2, y, 'Score', String(S.score), '#ffd98f');
  y += 62;
  // gems row
  ctx.fillStyle = 'rgba(190,205,240,0.75)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText('EMBER GEMS', x, y);
  S.gems.forEach((g, i) => {
    const gx = x + 12 + i * 30, gy = y + 22;
    ctx.fillStyle = g.taken ? S.theme.gem : 'rgba(140,160,210,0.28)';
    ctx.beginPath();
    ctx.moveTo(gx, gy - 10); ctx.lineTo(gx + 7, gy); ctx.lineTo(gx, gy + 10); ctx.lineTo(gx - 7, gy);
    ctx.closePath(); ctx.fill();
  });
  ctx.fillStyle = '#f4ead2'; ctx.font = '700 16px Georgia, serif';
  ctx.fillText(`${S.gemsGot}/${S.gems.length}`, x + 16 + S.gems.length * 30, y + 28);
  y += 58;
  // minimap: only charted cells appear — the map fills as you go
  ctx.fillStyle = 'rgba(190,205,240,0.75)';
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText('YOUR CHART — FILLS AS YOU WALK', x, y);
  y += 10;
  const mapSize = Math.min(w, VH - y - 210);
  if (mapSize > 90) {
    rr(x - 6, y - 6, mapSize + 12, mapSize + 12, 12);
    ctx.fillStyle = 'rgba(10,15,32,0.85)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,200,120,0.3)'; ctx.stroke();
    const mc = mapSize / S.w;
    for (let cy = 0; cy < S.h; cy++) for (let cx = 0; cx < S.w; cx++) {
      if (!S.explored[cy * S.w + cx]) continue;
      ctx.fillStyle = (cx + cy) % 2 ? '#2a3a63' : '#31456e';
      ctx.fillRect(x + cx * mc, y + cy * mc, mc + 0.5, mc + 0.5);
    }
    ctx.strokeStyle = 'rgba(220,232,255,0.75)';
    ctx.lineWidth = Math.max(1, mc * 0.16); ctx.lineCap = 'round';
    for (let cy = 0; cy < S.h; cy++) for (let cx = 0; cx < S.w; cx++) {
      if (!S.explored[cy * S.w + cx]) continue;
      const wv = S.walls[cy * S.w + cx];
      const x0 = x + cx * mc, y0 = y + cy * mc;
      ctx.beginPath();
      if (wv & 1) { ctx.moveTo(x0, y0); ctx.lineTo(x0 + mc, y0); }
      if (wv & 8) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + mc); }
      if (cy === S.h - 1 && (wv & 4)) { ctx.moveTo(x0, y0 + mc); ctx.lineTo(x0 + mc, y0 + mc); }
      if (cx === S.w - 1 && (wv & 2)) { ctx.moveTo(x0 + mc, y0); ctx.lineTo(x0 + mc, y0 + mc); }
      ctx.stroke();
    }
    // exit marker once charted (or always, faintly, as a rumour)
    const chartedExit = S.explored[S.exit[1] * S.w + S.exit[0]];
    ctx.fillStyle = chartedExit ? S.theme.accent : 'rgba(255,180,84,0.35)';
    const ex = x + (S.exit[0] + 0.5) * mc, ey = y + (S.exit[1] + 0.5) * mc;
    ctx.beginPath(); ctx.arc(ex, ey, Math.max(3, mc * 0.32) * (1 + 0.15 * Math.sin(now / 300)), 0, Math.PI * 2); ctx.fill();
    for (const g of S.gems) {
      if (g.taken || !S.explored[g.y * S.w + g.x]) continue;
      ctx.fillStyle = S.theme.gem;
      ctx.beginPath(); ctx.arc(x + (g.x + 0.5) * mc, y + (g.y + 0.5) * mc, Math.max(2, mc * 0.2), 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#fff6dd';
    ctx.beginPath(); ctx.arc(x + (S.rx + 0.5) * mc, y + (S.ry + 0.5) * mc, Math.max(3, mc * 0.3), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffb454'; ctx.lineWidth = 1.6; ctx.stroke();
    y += mapSize + 24;
  }
  const bw = (w - 10) / 2;
  button(x, y, bw, 40, 'hint', 'Hint  −40');
  button(x + bw + 10, y, bw, 40, 'pause', S.mode === 'paused' ? 'Resume' : 'Pause');
  y += 50;
  button(x, y, bw, 40, 'restart', 'Restart depth');
  button(x + bw + 10, y, bw, 40, 'sound', S.muted ? 'Sound: off' : 'Sound: on');
  y += 58;
  ctx.fillStyle = 'rgba(190,205,240,0.8)';
  ctx.font = '13px system-ui, sans-serif';
  ctx.fillText('Arrows / WASD walk · click a corridor', x, y);
  ctx.fillText('to pathfind · swipe on touch · H hint', x, y + 19);
  ctx.fillText('P pause · R restart · M mute', x, y + 38);
}

// ---------- overlays ----------
function overlayPanel(w, h) {
  const x = (VW - w) / 2, y = (VH - h) / 2;
  ctx.fillStyle = 'rgba(5,8,18,0.55)'; ctx.fillRect(0, 0, VW, VH);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12;
  rr(x, y, w, h, 20); ctx.fillStyle = 'rgba(16,24,48,0.96)'; ctx.fill();
  ctx.restore();
  rr(x, y, w, h, 20);
  ctx.strokeStyle = 'rgba(255,200,120,0.5)'; ctx.lineWidth = 1.6; ctx.stroke();
  return { x, y, w, h };
}

function centerText(text, y, font, color) {
  ctx.font = font; ctx.fillStyle = color;
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, VW / 2, y);
}

function drawTitle(now) {
  const p = overlayPanel(Math.min(680, VW - 40), 520);
  const cy = p.y;
  centerText('✦', cy + 62, '28px Georgia, serif', '#ffb454');
  centerText('LANTERNDEEP', cy + 122, '700 58px Georgia, serif', '#ffd98f');
  centerText("The Cartographer's Maze", cy + 158, 'italic 22px Georgia, serif', '#c9d6f5');
  const lines = [
    'Ten procedural depths sleep beneath the drowned city.',
    'Carry the surveyor\'s lantern down: chart each maze as',
    'your map fills in, gather the ember gems, and reach',
    'the glowing stair against par time.',
  ];
  lines.forEach((l, i) => centerText(l, cy + 202 + i * 27, '17px Georgia, serif', '#e8eefc'));
  centerText('Arrows / WASD to walk · click a corridor to pathfind · H for a hint thread', cy + 330, '14px system-ui, sans-serif', 'rgba(190,205,240,0.9)');
  button(VW / 2 - 150, cy + 356, 300, 56, 'begin', 'Begin the Descent', true);
  const cleared = Object.keys(S.best).length;
  centerText(cleared ? `Depths charted so far: ${cleared} of ${DEPTHS} · best times are kept on this device` : 'A fresh chart, a full lantern, no way but down.', cy + 458, 'italic 15px Georgia, serif', 'rgba(255,217,143,0.85)');
  void now;
}

function drawClear() {
  const st = S.clearStats;
  const p = overlayPanel(Math.min(560, VW - 40), 470);
  const cy = p.y;
  centerText('★'.repeat(st.stars) + '☆'.repeat(3 - st.stars), cy + 66, '34px Georgia, serif', '#ffd76e');
  centerText(`Depth ${S.depth} Charted`, cy + 116, '700 40px Georgia, serif', '#ffd98f');
  centerText(S.theme.name, cy + 148, 'italic 18px Georgia, serif', '#c9d6f5');
  const rows = [
    ['Time', `${fmtTime(S.time)}  (par ${fmtTime(S.par)})`],
    ['Steps', `${S.steps}  (shortest ${S.bestPath})`],
    ['Ember gems', `${S.gemsGot} of ${S.gems.length}${st.gemBonus ? '  — full set +300' : ''}`],
    ['Depth bonus', `+${st.gained}`],
    ['Score', String(S.score)],
  ];
  rows.forEach(([k, v], i) => {
    ctx.font = '16px Georgia, serif'; ctx.fillStyle = 'rgba(190,205,240,0.9)';
    ctx.textAlign = 'left'; ctx.fillText(k, VW / 2 - 190, cy + 196 + i * 34);
    ctx.fillStyle = '#f4ead2'; ctx.textAlign = 'right';
    ctx.fillText(v, VW / 2 + 190, cy + 196 + i * 34);
  });
  if (st.prevBest) centerText(`Previous best on this depth: ${fmtTime(st.prevBest)}`, cy + 196 + rows.length * 34 + 6, 'italic 14px Georgia, serif', 'rgba(255,217,143,0.8)');
  button(VW / 2 - 210, cy + 392, 200, 50, 'next', `Descend to Depth ${S.depth + 1}`, true);
  button(VW / 2 + 10, cy + 392, 200, 50, 'replay', 'Replay Depth');
}

function drawVictory() {
  const p = overlayPanel(Math.min(600, VW - 40), 460);
  const cy = p.y;
  centerText('✦ ✦ ✦', cy + 70, '30px Georgia, serif', '#ffd76e');
  centerText('The Gilded Heart', cy + 128, '700 46px Georgia, serif', '#ffd98f');
  centerText('All ten depths charted. The city below is yours,', cy + 172, '18px Georgia, serif', '#e8eefc');
  centerText('every corridor inked by lantern light.', cy + 200, '18px Georgia, serif', '#e8eefc');
  centerText(`Final score  ${S.score}`, cy + 262, '700 30px Georgia, serif', '#f4ead2');
  centerText(`Last depth: ${fmtTime(S.time)} · ${S.steps} steps · ${S.gemsGot}/${S.gems.length} gems`, cy + 300, '16px Georgia, serif', '#c9d6f5');
  button(VW / 2 - 150, cy + 340, 300, 54, 'again', 'Chart a New Descent', true);
}

function drawPaused() {
  const p = overlayPanel(Math.min(440, VW - 40), 300);
  centerText('Paused', p.y + 86, '700 42px Georgia, serif', '#ffd98f');
  centerText('The lantern waits, patient as stone.', p.y + 126, 'italic 17px Georgia, serif', '#c9d6f5');
  button(VW / 2 - 130, p.y + 164, 260, 50, 'resume', 'Resume', true);
  button(VW / 2 - 130, p.y + 226, 260, 46, 'quit', 'Back to Title');
}

// ---------- input ----------
const KEY_DIRS = {
  ArrowUp: DIRS[0], KeyW: DIRS[0],
  ArrowRight: DIRS[1], KeyD: DIRS[1],
  ArrowDown: DIRS[2], KeyS: DIRS[2],
  ArrowLeft: DIRS[3], KeyA: DIRS[3],
};

window.addEventListener('keydown', (e) => {
  ensureAudio();
  if (KEY_DIRS[e.code]) {
    e.preventDefault();
    S.queue = [];
    S.held = KEY_DIRS[e.code];
    if (S.mode === 'play') tryStep(S.held);
    return;
  }
  if (e.code === 'KeyH') useHint();
  else if (e.code === 'KeyM') S.muted = !S.muted;
  else if (e.code === 'KeyR' && (S.mode === 'play' || S.mode === 'paused')) startDepth(S.depth);
  else if (e.code === 'KeyP' || e.code === 'Escape') {
    if (S.mode === 'play') S.mode = 'paused';
    else if (S.mode === 'paused') S.mode = 'play';
  } else if (e.code === 'Enter' || e.code === 'Space') {
    e.preventDefault();
    if (S.mode === 'title') { S.score = 0; startDepth(1); }
    else if (S.mode === 'clear') startDepth(S.depth + 1);
    else if (S.mode === 'victory') { S.score = 0; S.seedBase = (Math.random() * 1e9) | 0; startDepth(1); }
    else if (S.mode === 'paused') S.mode = 'play';
  }
});
window.addEventListener('keyup', (e) => {
  if (KEY_DIRS[e.code] && S.held === KEY_DIRS[e.code]) S.held = null;
});

function activate(id) {
  ensureAudio();
  if (id === 'begin') { S.score = 0; startDepth(1); }
  else if (id === 'next') startDepth(S.depth + 1);
  else if (id === 'replay') startDepth(S.depth);
  else if (id === 'again') { S.score = 0; S.seedBase = (Math.random() * 1e9) | 0; startDepth(1); }
  else if (id === 'hint') useHint();
  else if (id === 'pause') { if (S.mode === 'play') S.mode = 'paused'; else if (S.mode === 'paused') S.mode = 'play'; }
  else if (id === 'resume') S.mode = 'play';
  else if (id === 'quit') { S.mode = 'title'; startDepth(S.depth); S.mode = 'title'; }
  else if (id === 'restart') startDepth(S.depth);
  else if (id === 'sound') S.muted = !S.muted;
}

let touchStart = null;
canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  touchStart = { x: e.clientX, y: e.clientY };
  const hit = S.buttons.find((b) => e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h);
  if (hit) { activate(hit.id); touchStart = null; return; }
  if (S.mode !== 'play') return;
  // click a corridor: pathfind there (only to charted cells — no cheating the dark)
  const L = layout();
  const cx = Math.floor((e.clientX - L.bx) / L.cell);
  const cy = Math.floor((e.clientY - L.by) / L.cell);
  if (cx < 0 || cy < 0 || cx >= S.w || cy >= S.h) return;
  if (!S.explored[cy * S.w + cx]) { announce('That corridor is not charted yet. Walk closer first.'); return; }
  const { prev } = bfs(S.walls, S.w, S.h, S.px, S.py);
  const path = pathTo(prev, S.w, cx, cy);
  if (path.length > 1) { S.held = null; S.queue = path.slice(1); }
});
canvas.addEventListener('pointerup', (e) => {
  if (!touchStart || S.mode !== 'play') return;
  const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
  touchStart = null;
  if (Math.hypot(dx, dy) < 24) return;
  const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIRS[1] : DIRS[3]) : (dy > 0 ? DIRS[2] : DIRS[0]);
  S.queue = [];
  tryStep(dir);
});
canvas.addEventListener('pointermove', (e) => {
  const hit = S.buttons.find((b) => e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h);
  S.hover = hit ? hit.id : null;
  canvas.style.cursor = hit ? 'pointer' : 'default';
});

// ---------- screenshot staging (?shot=title|play|deep|win) ----------
function stageShot() {
  if (!SHOT) { startDepth(1); S.mode = 'title'; return; }
  if (SHOT === 'title') { startDepth(1); S.mode = 'title'; return; }
  if (SHOT === 'deep') {
    startDepth(7);
    walkToward(0.55);
    S.score = 2840; S.time = 96; S.steps = 88;
    return;
  }
  if (SHOT === 'win') {
    startDepth(3);
    walkToward(1);
    return;
  }
  startDepth(2);
  walkToward(0.4);
  S.score = 1150; S.time = 47; S.steps = 39;
  useHintSilent();
}
function useHintSilent() {
  const { prev } = bfs(S.walls, S.w, S.h, S.px, S.py);
  S.hintPath = pathTo(prev, S.w, S.exit[0], S.exit[1]);
  S.hintUntil = performance.now() + 60000;
}
function walkToward(fraction) {
  // Teleport-walk along the true shortest path so screenshots show a real
  // mid-run: charted map, chalk trail, gems collected on the way.
  const { prev } = bfs(S.walls, S.w, S.h, 0, 0);
  const path = pathTo(prev, S.w, S.exit[0], S.exit[1]);
  const stop = Math.min(path.length - 1, Math.floor(path.length * fraction));
  for (let i = 0; i <= stop; i++) {
    const [x, y] = path[i];
    S.px = x; S.py = y; S.rx = x; S.ry = y; S.fromX = x; S.fromY = y; S.moveT = 1;
    chartAround(x, y);
    S.trail.push([x, y]);
    for (const g of S.gems) if (!g.taken && g.x === x && g.y === y) { g.taken = true; S.gemsGot++; }
  }
  if (fraction >= 1) {
    S.time = Math.round(S.par * 0.72);
    S.steps = Math.round(S.bestPath * 1.25);
    S.score = 1900;
    clearDepth();
  }
}

// ---------- main loop ----------
stageShot();
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  S.buttons = [];
  drawBackground(now);
  const L = layout();
  if (S.walls) drawMaze(L, now);
  drawPanel(L, now);
  if (S.mode === 'title') drawTitle(now);
  else if (S.mode === 'clear') drawClear();
  else if (S.mode === 'victory') drawVictory();
  else if (S.mode === 'paused') drawPaused();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Test hook: lets automated playtests read state without reaching into closures.
window.__lanterndeep = S;
