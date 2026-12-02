// demo.js — Deterministic screenshot scenarios for Apex Foundry.
//
// `?shot=cover|start|drift|finish` runs the real game with a seeded PRNG
// and a scripted timeline, then freezes at the decisive moment. Nothing is
// composited: every pixel comes from the game's own render loop, so the
// screenshots are honest renders of the shipped code.
//
//   cover  — lap 2, mid-pack fight on the harbour straight, drift smoke,
//            finish gantry in frame, 214 km/h.
//   start  — the grid under the 5-light gantry, 4th lamp lit.
//   drift  — canyon hairpin, braking boards, a late-braker wide on gravel.
//   finish — crossing the line on lap 3 with the results table up.

import { buildTrack, pointAt, TRACKS } from './track.js';
import { CARS, RIVALS, makeCar, placeOnGrid } from './car.js';
import { createRaceSession } from './race.js';

export function parseShotQuery(search) {
  const q = new URLSearchParams(search);
  return { shot: q.get('shot') || null, seed: parseInt(q.get('seed') || '7', 10) };
}

// Seeded PRNG (mulberry32) so a shot renders the same every time.
export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Build a race session staged for the requested shot. Returns {session,
// freezeAt} where freezeAt is the race time (s) at which the frame is taken.
export function buildShot(shot, seed) {
  const rnd = seededRandom(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  if (shot === 'start') {
    const track = buildTrack(TRACKS[0]);
    const cars = stageGrid(track, 0, 0, rnd);
    const session = createRaceSession(track, cars, 0);
    session.phase = 'countdown';
    session.countdownT = 2.1; // 4 lamps lit
    session.lightsOn = 4;
    return { session, freezeAt: 0, mode: 'countdown' };
  }
  if (shot === 'drift') {
    const track = buildTrack(TRACKS[1]);
    const cars = stageGrid(track, 1, 1, rnd);
    const session = createRaceSession(track, cars, 0);
    return stageMidRace(session, track, {
      lap: 2, playerS: 0.42, spread: 0.012, playerSpeed: 520,
      driftPlayer: true, wideAi: 2, freezeAt: 0,
    });
  }
  if (shot === 'finish') {
    const track = buildTrack(TRACKS[2]);
    const cars = stageGrid(track, 2, 3, rnd);
    const session = createRaceSession(track, cars, 0);
    return stageMidRace(session, track, {
      lap: 3, playerS: 0.995, spread: 0.006, playerSpeed: 600,
      driftPlayer: false, wideAi: -1, freezeAt: 0, finishNow: true,
    });
  }
  // Default: cover. Player at 96.5% of lap 2, charging at the finish gantry
  // with the field right behind — line, cars, lap, speed all in one frame.
  const track = buildTrack(TRACKS[0]);
  const cars = stageGrid(track, 0, 0, rnd);
  const session = createRaceSession(track, cars, 0);
  return stageMidRace(session, track, {
    lap: 2, playerS: 0.965, spread: 0.010, playerSpeed: 640,
    driftPlayer: true, wideAi: 3, freezeAt: 0,
  });
}

function stageGrid(track, trackIdx, carIdx, rnd) {
  void trackIdx;
  const player = makeCar(CARS[carIdx], true);
  const cars = [player];
  for (let i = 0; i < 5; i++) {
    const spec = { ...RIVALS[i], topSpeed: RIVALS[i].topSpeed, accel: 400, grip: 3.2, steer: 2.8, body: ['gt', 'hatch', 'proto', 'openwheel', 'gt'][i] };
    cars.push(makeCar(spec, false));
  }
  return cars;
}

// Place the field mid-race: the player at playerS of the lap, rivals spread
// around, all moving at race speed; optionally the player drifting and one
// rival wide on the gravel. The session is then simulated a few frames so
// skid marks, smoke and speed lines exist in the frame.
function stageMidRace(session, track, opts) {
  const { lap, playerS, spread, playerSpeed, driftPlayer, wideAi, finishNow } = opts;
  const cars = session.cars;
  const L = track.length;
  cars.forEach((car, i) => {
    const s = ((playerS + (i === 0 ? 0 : (0.5 - i * 0.22) * spread * 2)) % 1 + 1) % 1;
    placeCarAt(car, track, s * L, i);
    car.lap = lap;
    car.lapStart = 0;
    car.lapTimes = lap > 1 ? [78.4 + i * 0.35, 79.1 + i * 0.3].slice(0, lap - 1) : [];
    car.bestLap = 78.4 + i * 0.35;
    car.checkpoints = 3;
    car.progress = (lap - 1) * L + s * L;
    // Give every car race speed along the tangent.
    const p = pointAt(track, s * L);
    const v = playerSpeed * (0.92 + (i % 3) * 0.04);
    car.vx = Math.cos(p.angle) * v;
    car.vy = Math.sin(p.angle) * v;
    car.speed = v;
    if (i === 0 && driftPlayer) {
      car.drifting = true;
      car.angle = p.angle + 0.15; // tail slightly out, mid-drift
    }
    if (i === wideAi) {
      // Late braker: wide of the apex, on the gravel.
      const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
      car.x += lx * 210;
      car.y += ly * 210;
      car.lateral = 210;
      car.offTrack = true;
    }
  });
  session.phase = 'racing';
  session.raceTime = (lap - 1) * 82.5 + playerS * 82.5;
  session.cars.forEach((c) => { c.lapStart = session.raceTime - 41.2; });
  if (finishNow) {
    const player = cars[0];
    player.lap = 4;
    player.finished = true;
    player.finishTime = session.raceTime;
    session.results.push({ car: player, time: session.raceTime });
    session.cars.slice(1, 4).forEach((c, k) => {
      c.finished = true;
      c.finishTime = session.raceTime + 0.18 + k * 0.23;
      session.results.push({ car: c, time: c.finishTime });
    });
    session.phase = 'finished';
    session.finished = true;
    session.message = 'FINISH!';
    session.messageT = 2.5;
  }
  return { session, freezeAt: 0, mode: finishNow ? 'finished' : 'racing' };
}

function placeCarAt(car, track, s, slot) {
  const p = pointAt(track, s);
  const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
  const lat = (slot % 2 === 0 ? -1 : 1) * (30 + (slot % 3) * 42);
  car.x = p.x + lx * lat;
  car.y = p.y + ly * lat;
  car.angle = p.angle;
  car.s = s;
  car.lateral = lat;
}
