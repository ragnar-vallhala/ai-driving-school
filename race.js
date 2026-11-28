// =====================================================================
//  race.js  —  "Race the AI" mode: you drive one car with the keyboard,
//  your trained brains drive the others. Cars are ghosts (no bumping).
// =====================================================================
'use strict';

const DIFFICULTY = { easy: 0.6, normal: 0.8, hard: 1.0 };   // AI runs in slow motion (1 = full speed)
const COUNTDOWN_STEPS = 3 * STEPS_PER_SEC;

const race = {
  active: false, phase: 'idle',     // 'countdown' | 'racing' | 'finished'
  cars: [], player: null, laps: 3, steps: 0, countdown: 0, finishOrder: [],
};

// Opponent brains: the best brain ever + the top brains of the last generation
function raceBrains(k) {
  const list = [];
  if (sim.bestEver) list.push(sim.bestEver.brain);
  for (const b of sim.lastTop) list.push(b);
  if (!list.length) list.push(...sim.cars.slice().sort((a, b) => b.fitness - a.fitness).map(c => c.brain));
  const out = [];
  for (let i = 0; i < k; i++) {
    const b = list[i % list.length].clone();
    if (i >= list.length) b.mutate(0.05, 0.1);   // not enough different brains: tiny variations
    out.push(b);
  }
  return out;
}

// Starting grid: two cars per row, rows behind the start line
function gridSlot(i) {
  const t = sim.track, n = t.n, row = Math.floor(i / 2), side = i % 2 ? -1 : 1;
  const idx = (n - 2 * row) % n, c = t.center[idx], nx = t.center[(idx + 1) % n], l = t.left[idx];
  const ux = (l[0] - c[0]) / HW, uy = (l[1] - c[1]) / HW;
  return {
    x: c[0] + ux * 12 * side, y: c[1] + uy * 12 * side,
    angle: Math.atan2(nx[1] - c[1], nx[0] - c[0]),
    next: (idx + 1) % n,
    offset: 2 * row,          // checkpoints to pass before reaching the start line
  };
}

function startRace({ opponents = 3, difficulty = 'normal', laps = 3 } = {}) {
  const brains = raceBrains(opponents);
  race.cars = [];
  for (let i = 0; i <= opponents; i++) {
    const isPlayer = i === 0;
    const car = new Car(isPlayer ? null : brains[i - 1], 'race', (i * 83 + 200) % 360);
    const s = gridSlot(i);
    Object.assign(car, { x: s.x, y: s.y, angle: s.angle, next: s.next, offset: s.offset,
      racing: true, isPlayer, lapTimes: [], lapStart: 0, finished: false,
      dt: isPlayer ? 1 : DIFFICULTY[difficulty] });
    car.name = isPlayer ? 'You' : `AI #${i}`;
    race.cars.push(car);
  }
  race.player = race.cars[0];
  race.laps = laps;
  race.steps = 0;
  race.countdown = COUNTDOWN_STEPS;
  race.finishOrder = [];
  race.phase = 'countdown';
  race.active = true;
}

function endRace() { race.active = false; race.phase = 'idle'; race.cars = []; race.player = null; }

function raceStep(human) {
  if (race.phase === 'countdown') {
    if (--race.countdown <= 0) race.phase = 'racing';
    for (const c of race.cars) c.sense(c.nearbyWalls());   // sensors visible on the grid
    return;
  }
  if (race.phase !== 'racing') return;
  race.steps++;
  const n = sim.track.n;
  for (const c of race.cars) {
    if (c.finished) continue;
    const before = c.gates;
    c.update(c.isPlayer ? human : null);
    if (c.gates === before) continue;
    const done = c.gates - c.offset;              // checkpoints since the start line
    if (done > 0 && done % n === 0) {             // crossed the line: lap complete
      c.lapTimes.push(race.steps - c.lapStart);
      c.lapStart = race.steps;
      if (done / n >= race.laps) {
        c.finished = true;
        c.finishSteps = race.steps;
        race.finishOrder.push(c);
      }
    }
  }
  if (race.player.finished) race.phase = 'finished';
}

// Everyone sorted by position (finished cars first, by time)
function standings() {
  const prog = c => (c.fitness - c.offset);
  return race.cars.slice().sort((a, b) => {
    if (a.finished && b.finished) return a.finishSteps - b.finishSteps;
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    return prog(b) - prog(a);
  });
}

function currentLap(c) {
  return Math.min(race.laps, Math.max(0, Math.floor((c.gates - c.offset) / sim.track.n)) + 1);
}

function fmtTime(steps) {
  const s = steps / STEPS_PER_SEC, m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

if (typeof module !== 'undefined') {
  module.exports = { race, startRace, endRace, raceStep, standings, currentLap, fmtTime };
}
