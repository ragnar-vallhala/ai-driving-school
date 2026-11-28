// =====================================================================
//  sim.js  —  the "AI" part: sensors, neural network brain, evolution.
//  There is no drawing code in here (that lives in index.html).
// =====================================================================
'use strict';

// ---------- World constants ----------
const W = 1000, H = 650;          // size of the game world (pixels)
const HW = 28;                    // half of the road width
const GATE_SP = 22;               // distance between reward checkpoints ("gates")
const CAR_L = 20, CAR_W = 10;     // car length / width
const MAX_SPEED = 5;              // pixels per step
const ACCEL = 0.15;               // how hard the gas pedal pushes
const TURN = 0.07;                // max steering (radians per step)
const FRICTION = 0.99;
const RAY_LEN = 160;              // how far the sensors can see
const RAY_ANGLES = [-90, -45, -20, 0, 20, 45, 90].map(d => d * Math.PI / 180);
const RAY_LABELS = ['L90°', 'L45°', 'L20°', 'Front', 'R20°', 'R45°', 'R90°'];
const STALL_STEPS = 180;          // die if no checkpoint reached in 3 seconds
const STEPS_PER_SEC = 60;

// ---------- Settings students can change (sliders in the UI) ----------
const cfg = {
  pop: 60,          // cars per generation
  mutRate: 0.10,    // chance each weight gets changed
  mutAmt: 0.5,      // how big those changes are
  hidden: 6,        // neurons in the hidden layer
  maxSec: 30,       // time limit per generation (seconds)
};

// ---------- Small math helpers ----------
function randn() { // random number from a bell curve (mean 0, std 1)
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Do segments AB and CD cross? Returns how far along AB (0..1), or -1 if not.
function segT(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (den === 0) return -1;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return (t >= 0 && t <= 1 && u >= 0 && u <= 1) ? t : -1;
}

// =====================================================================
//  THE BRAIN: a tiny neural network  (inputs -> hidden -> outputs)
//  Inputs : 7 sensor readings + current speed
//  Outputs: steering (-1 left .. +1 right) and gas (-1 brake .. +1 gas)
// =====================================================================
class Brain {
  constructor(sizes, weights) {
    this.sizes = sizes.slice();
    let n = 0;
    for (let l = 0; l < sizes.length - 1; l++) n += (sizes[l] + 1) * sizes[l + 1]; // +1 = bias
    this.w = weights ? Float64Array.from(weights)
                     : Float64Array.from({ length: n }, () => Math.random() * 2 - 1);
    this.acts = sizes.map(s => new Float64Array(s)); // last activations (for the picture)
  }

  // Think: turn sensor inputs into actions
  forward(input) {
    const a0 = this.acts[0];
    for (let i = 0; i < a0.length; i++) a0[i] = input[i];
    const w = this.w;
    let k = 0;
    for (let l = 0; l < this.sizes.length - 1; l++) {
      const nin = this.sizes[l], nout = this.sizes[l + 1];
      const prev = this.acts[l], cur = this.acts[l + 1];
      for (let j = 0; j < nout; j++) {
        let sum = 0;
        for (let i = 0; i < nin; i++) sum += prev[i] * w[k++];
        sum += w[k++];               // bias
        cur[j] = Math.tanh(sum);     // squash into -1..1
      }
    }
    return this.acts[this.acts.length - 1];
  }

  clone() { return new Brain(this.sizes, this.w); }

  // Mutation: randomly nudge some weights
  mutate(rate, amount) {
    for (let i = 0; i < this.w.length; i++) {
      if (Math.random() < rate) this.w[i] += randn() * amount;
    }
    return this;
  }

  // Crossover: child takes each neuron (all its weights) from mum or dad
  static crossover(a, b) {
    const child = a.clone();
    let k = 0;
    for (let l = 0; l < a.sizes.length - 1; l++) {
      const block = a.sizes[l] + 1;
      for (let j = 0; j < a.sizes[l + 1]; j++) {
        if (Math.random() < 0.5) for (let i = 0; i < block; i++) child.w[k + i] = b.w[k + i];
        k += block;
      }
    }
    return child;
  }

  toJSON() { return { sizes: this.sizes, w: Array.from(this.w) }; }
}

// =====================================================================
//  TRACKS
// =====================================================================
function fitToWorld(pts, margin = 55) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const sx = (W - 2 * margin) / (x1 - x0), sy = (H - 2 * margin) / (y1 - y0);
  return pts.map(([x, y]) => [margin + (x - x0) * sx, margin + (y - y0) * sy]);
}

const PRESETS = {
  oval:   t => 1,
  wiggly: t => 1 + 0.16 * Math.sin(3 * t) + 0.06 * Math.cos(5 * t),
  twisty: t => 1 + 0.22 * Math.sin(2 * t + 0.5) + 0.09 * Math.sin(5 * t),
  expert: t => 1 + 0.21 * Math.sin(4 * t) + 0.05 * Math.cos(6 * t),
};

function presetTrack(name) {
  const f = PRESETS[name] || PRESETS.wiggly, pts = [];
  for (let i = 0; i < 240; i++) {
    const t = i / 240 * Math.PI * 2, r = f(t);
    pts.push([Math.cos(t) * r, Math.sin(t) * r]);
  }
  return fitToWorld(pts);
}

// Re-space a closed loop of points so they are evenly `sp` apart
function resampleClosed(pts, sp) {
  const out = [pts[0].slice()];
  let prev = pts[0], need = sp;
  for (let i = 1; i <= pts.length; i++) {
    const cur = pts[i % pts.length];
    let len = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    while (len >= need) {
      const t = need / len;
      const p = [prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t];
      out.push(p); prev = p; len -= need; need = sp;
    }
    need -= len; prev = cur;
  }
  const last = out[out.length - 1];
  if (Math.hypot(last[0] - out[0][0], last[1] - out[0][1]) < sp * 0.5) out.pop();
  return out;
}

// Smooth a closed loop (Chaikin corner cutting)
function chaikinClosed(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
    out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  return out;
}

// From a centre line, build the two walls and the checkpoint gates
function buildTrack(raw) {
  const c = resampleClosed(raw, GATE_SP), n = c.length;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const p = c[(i - 1 + n) % n], q = c[(i + 1) % n];
    let tx = q[0] - p[0], ty = q[1] - p[1];
    const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
    left.push([c[i][0] - ty * HW, c[i][1] + tx * HW]);
    right.push([c[i][0] + ty * HW, c[i][1] - tx * HW]);
  }
  const walls = [];
  for (const side of [left, right]) {
    for (let i = 0; i < n; i++) {
      const a = side[i], b = side[(i + 1) % n];
      walls.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1],
        x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]),
        y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
    }
  }
  return { center: c, left, right, walls, n };
}

// =====================================================================
//  THE CAR
// =====================================================================
class Car {
  constructor(brain, kind, hue) {
    this.brain = brain;
    this.kind = kind;     // 'elite' = copied unchanged from last generation, 'child' = new
    this.hue = hue;
    this.sensors = new Float64Array(RAY_ANGLES.length).fill(1);
    this.input = new Float64Array(RAY_ANGLES.length + 1);
    this.place();
  }

  place() {
    const a = sim.track.center[0], b = sim.track.center[1];
    this.x = a[0]; this.y = a[1];
    this.angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    this.speed = 0;
    this.alive = true; this.crashed = false;
    this.next = 1;        // index of the next checkpoint to reach
    this.gates = 0;       // checkpoints passed (this is the reward!)
    this.laps = 0;
    this.stall = 0;
    this.fitness = 0;
    this.dt = 1;          // time speed: race mode uses < 1 to slow the AI down (difficulty)
    this.racing = false;  // in race mode a crash doesn't kill you: you restart at the last checkpoint
    this.penalty = 0;     // steps left frozen after a crash (race mode)
    this.crashes = 0;
  }

  // Race mode: put the car back at the last checkpoint it passed
  respawn() {
    const t = sim.track, i = (this.next - 1 + t.n) % t.n, c = t.center[i], d = t.center[this.next];
    this.x = c[0]; this.y = c[1];
    this.angle = Math.atan2(d[1] - c[1], d[0] - c[0]);
    this.speed = 0;
    this.penalty = 45;
    this.crashes++;
  }

  nearbyWalls() {
    const out = [];
    for (const w of sim.track.walls) {
      if (w.x1 >= this.x - RAY_LEN && w.x0 <= this.x + RAY_LEN &&
          w.y1 >= this.y - RAY_LEN && w.y0 <= this.y + RAY_LEN) out.push(w);
    }
    return out;
  }

  // SENSORS: shoot 7 rays and measure how far away the walls are (0 = touching, 1 = far)
  sense(near) {
    for (let r = 0; r < RAY_ANGLES.length; r++) {
      const a = this.angle + RAY_ANGLES[r];
      const ex = this.x + Math.cos(a) * RAY_LEN, ey = this.y + Math.sin(a) * RAY_LEN;
      let best = 1;
      for (const w of near) {
        const t = segT(this.x, this.y, ex, ey, w.ax, w.ay, w.bx, w.by);
        if (t >= 0 && t < best) best = t;
      }
      this.sensors[r] = best;
    }
  }

  corners() {
    const c = Math.cos(this.angle), s = Math.sin(this.angle), hl = CAR_L / 2, hw = CAR_W / 2;
    return [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]]
      .map(([lx, ly]) => [this.x + c * lx - s * ly, this.y + s * lx + c * ly]);
  }

  hitsWall(near) {
    const cs = this.corners();
    for (let i = 0; i < 4; i++) {
      const a = cs[i], b = cs[(i + 1) % 4];
      for (const w of near) if (segT(a[0], a[1], b[0], b[1], w.ax, w.ay, w.bx, w.by) >= 0) return true;
    }
    return false;
  }

  // `human` = {steer, gas} from the keyboard. Without it, the brain drives.
  update(human) {
    if (!this.alive) return;
    if (this.penalty > 0) { this.penalty--; return; }
    const near = this.nearbyWalls();

    // 1. SEE
    this.sense(near);
    for (let r = 0; r < RAY_ANGLES.length; r++) this.input[r] = 1 - this.sensors[r]; // close wall = big number
    this.input[RAY_ANGLES.length] = this.speed / MAX_SPEED;

    // 2. THINK (or listen to the human player)
    const [steer, gas] = human ? [human.steer, human.gas] : this.brain.forward(this.input);

    // 3. ACT (simple car physics)
    const dt = this.dt;
    this.speed = Math.max(0, Math.min(MAX_SPEED, (this.speed + gas * ACCEL * dt) * Math.pow(FRICTION, dt)));
    this.angle += steer * TURN * Math.min(1, this.speed / 2) * dt;
    const px = this.x, py = this.y;
    this.x += Math.cos(this.angle) * this.speed * dt;
    this.y += Math.sin(this.angle) * this.speed * dt;
    this.stall++;

    // 4. REWARD: did we drive through the next checkpoint gate?
    const gl = sim.track.left[this.next], gr = sim.track.right[this.next];
    if (segT(px, py, this.x, this.y, gl[0], gl[1], gr[0], gr[1]) >= 0) {
      this.gates++;
      this.stall = 0;
      if (this.next === 0) this.laps++;
      this.next = (this.next + 1) % sim.track.n;
    }

    // 5. CRASH? or stuck?
    if (this.hitsWall(near)) {
      if (this.racing) this.respawn();
      else { this.alive = false; this.crashed = true; }
    } else if (!this.racing && this.stall > STALL_STEPS) this.alive = false;

    // FITNESS = checkpoints passed (+ a little bit for being close to the next one)
    const c = sim.track.center[this.next];
    const d = Math.hypot(c[0] - this.x, c[1] - this.y);
    this.fitness = this.gates + 0.5 * Math.max(0, 1 - d / (GATE_SP * 2));
  }
}

// =====================================================================
//  EVOLUTION (the genetic algorithm)
// =====================================================================
const sim = { track: null, cars: [], gen: 1, genSteps: 0, history: [], bestEver: null, lastTop: [], trackChanged: false };
const ELITES = 2;

function brainSizes() { return [RAY_ANGLES.length + 1, cfg.hidden, 2]; }

function startPopulation(brains, eliteCount) {
  sim.cars = brains.map((b, i) => new Car(b, i < eliteCount ? 'elite' : 'child', (i * 137.508) % 360));
  sim.genSteps = 0;
}

function resetAll() {
  sim.gen = 1; sim.history = []; sim.bestEver = null; sim.lastTop = [];
  startPopulation(Array.from({ length: cfg.pop }, () => new Brain(brainSizes())), 0);
}

// Start a population from one saved brain (+ mutated copies of it)
function populationFrom(brain) {
  cfg.hidden = brain.sizes[1];
  sim.gen = 1; sim.history = []; sim.bestEver = null; sim.lastTop = [];
  const brains = [brain.clone()];
  while (brains.length < cfg.pop) brains.push(brain.clone().mutate(cfg.mutRate, cfg.mutAmt));
  startPopulation(brains, 1);
}

function setTrack(raw) {
  sim.track = buildTrack(raw);
  sim.bestEver = null;              // fitness on a new track isn't comparable
  sim.trackChanged = sim.cars.length > 0;
  for (const c of sim.cars) c.place();
  sim.genSteps = 0;
}

// Pick a parent: grab 4 random cars, keep the best one
function tournament(cars) {
  let best = null;
  for (let i = 0; i < 4; i++) {
    const c = cars[Math.floor(Math.random() * cars.length)];
    if (!best || c.fitness > best.fitness) best = c;
  }
  return best;
}

function nextGeneration() {
  const sorted = sim.cars.slice().sort((a, b) => b.fitness - a.fitness);
  const best = sorted[0];
  const avg = sorted.reduce((s, c) => s + c.fitness, 0) / sorted.length;
  sim.history.push({ best: best.fitness, avg, mark: sim.trackChanged });
  sim.trackChanged = false;
  if (!sim.bestEver || best.fitness > sim.bestEver.fitness) {
    sim.bestEver = { fitness: best.fitness, laps: best.laps, gen: sim.gen, brain: best.brain.clone() };
  }
  sim.lastTop = sorted.slice(0, 5).map(c => c.brain.clone());   // race opponents

  const brains = [];
  const elites = Math.min(ELITES, cfg.pop);
  for (let i = 0; i < elites; i++) brains.push(sorted[i].brain.clone());   // keep the champions
  while (brains.length < cfg.pop) {                                        // make children
    const mum = tournament(sorted), dad = tournament(sorted);
    brains.push(Brain.crossover(mum.brain, dad.brain).mutate(cfg.mutRate, cfg.mutAmt));
  }
  sim.gen++;
  startPopulation(brains, elites);
}

function simStep() {
  for (const c of sim.cars) c.update();
  sim.genSteps++;
  if (sim.genSteps >= cfg.maxSec * STEPS_PER_SEC || !sim.cars.some(c => c.alive)) nextGeneration();
}

function leader() {
  let L = null;
  for (const c of sim.cars) if (c.alive && (!L || c.fitness > L.fitness)) L = c;
  if (!L) for (const c of sim.cars) if (!L || c.fitness > L.fitness) L = c;
  return L;
}

if (typeof module !== 'undefined') {
  module.exports = { sim, cfg, Brain, Car, presetTrack, setTrack, resetAll, simStep, nextGeneration,
    leader, buildTrack, resampleClosed, chaikinClosed, GATE_SP, HW, STEPS_PER_SEC };
}
