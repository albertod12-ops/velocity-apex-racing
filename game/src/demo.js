// demo.js — Deterministic screenshot scenarios for Apex Foundry v3.
//
// `?shot=cover|start|drift|finish` runs the real game with a seeded PRNG
// and a scripted timeline, then freezes at the decisive moment. Nothing is
// composited: every pixel comes from the game's own render loop, so the
// screenshots are honest renders of the shipped code.
//
//   cover  — Harbor noon, lap 3, tight 5-car duel at the finish gantry.
//   start  — Sunset dusk, the GO! moment 0.6 s after the green lights.
//   drift  — Foundry night, player counter-steering through the hairpin
//            with one rival frozen in the gravel (it never drives back).
//   finish — Sunset straight, the player crossing the line at 200+ km/h
//            with the slim side results panel.
//
// Warm-up is short and controlled (8-50 frames per shot): enough to bake
// skid marks and smoke, never enough for a staged car to drive away from
// its mark. Every staged value comes from the shot seed, never unseeded randomness.

import { buildTrack, pointAt, TRACKS, hairpinIndex } from './track.js';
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
// freezeAt, mode, warmup} where warmup is how many simulated frames run
// before the capture freezes.
export function buildShot(shot, seed) {
  const rnd = seededRandom(seed);
  if (shot === 'start') {
    // Sunset Oval at dusk: the grid under the gantry, lights already out
    // 0.2 s into the 50-frame warm-up, so the capture lands ~0.6 s after
    // GO! with the field launching at 85-115 km/h and start smoke behind
    // every car. Never a dead 0 km/h grid again.
    const track = buildTrack(TRACKS[1]);
    const cars = stageGrid(track, 1, rnd);
    const session = createRaceSession(track, cars, 0);
    session.phase = 'countdown';
    session.countdownT = 2.9; // lights go out 0.2 s into warm-up
    session.lightsOn = 5;
    return { session, freezeAt: 0, mode: 'countdown', warmup: 50, lookMul: 0.35 };
  }
  if (shot === 'drift') {
    // Foundry Eight at night: the player counter-steers through the
    // tightest hairpin while one rival sits frozen in the gravel outside
    // it. The frozen car never gets AI input during warm-up, so the
    // gravel story stays in the frame.
    const track = buildTrack(TRACKS[2]);
    const cars = stageGrid(track, 2, rnd);
    const session = createRaceSession(track, cars, 0);
    const cornerS = tightestCornerS(track);
    return stageMidRace(session, track, {
      lap: 2, playerS: cornerS - 0.02, spread: 0.009, playerSpeed: 520,
      driftPlayer: true, driftAngle: 0.28, wideAi: 2, freezeAt: 0, warmup: 14,
    });
  }
  if (shot === 'finish') {
    // Sunset straight: the player has just crossed the checkered line at
    // 200+ km/h on lap 3, rivals a bumper behind, slim results panel right.
    const track = buildTrack(TRACKS[1]);
    const cars = stageGrid(track, 3, rnd);
    const session = createRaceSession(track, cars, 0);
    return stageMidRace(session, track, {
      lap: 3, playerS: 0.995, spread: 0.006, playerSpeed: 610,
      driftPlayer: false, wideAi: -1, freezeAt: 0, finishNow: true, warmup: 8,
    });
  }
  // Default: cover. Harbor Loop at noon, lap 3, a 5-car pack charging at
  // the finish gantry — line, cars, lap, speed and minimap in one frame.
  const track = buildTrack(TRACKS[0]);
  const cars = stageGrid(track, 0, rnd);
  const session = createRaceSession(track, cars, 0);
  return stageMidRace(session, track, {
    lap: 3, playerS: 0.93, spread: 0.016, playerSpeed: 640,
    driftPlayer: true, driftAngle: 0.28, wideAi: 3, freezeAt: 0, warmup: 50,
  });
}

function stageGrid(track, carIdx, rnd) {
  void track;
  void rnd;
  const player = makeCar(CARS[carIdx], true);
  const cars = [player];
  for (let i = 0; i < 5; i++) {
    const spec = { ...RIVALS[i], topSpeed: RIVALS[i].topSpeed, accel: 400, grip: 3.2, steer: 2.8, body: ['gt', 'hatch', 'proto', 'openwheel', 'gt'][i] };
    cars.push(makeCar(spec, false));
  }
  return cars;
}

// Arc position (0..1) of the hairpin: the tightest real corner, away from
// the start line and (on the figure-eight) away from the crossing pinch.
function tightestCornerS(track) {
  return track.cum[hairpinIndex(track)] / track.length;
}

// Place the field mid-race: the player at playerS of the lap, rivals spread
// around, all moving at race speed; optionally the player drifting and one
// rival wide on the gravel, frozen there for the whole warm-up. The session
// is then simulated a few frames so skid marks, smoke and speed lines exist
// in the frame.
function stageMidRace(session, track, opts) {
  const { lap, playerS, spread, playerSpeed, driftPlayer, driftAngle, wideAi, finishNow, warmup } = opts;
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
      car.angle = p.angle + (driftAngle || 0.15); // tail out, mid-drift
    }
    if (i === wideAi) {
      // Late braker: wide of the apex, on the gravel — and FROZEN there.
      // stepRace skips frozen cars, so the warm-up can never drive this
      // car back onto the asphalt (the v1 drift-shot bug).
      const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
      car.x += lx * 210;
      car.y += ly * 210;
      car.lateral = 210;
      car.offTrack = true;
      car.frozen = true;
      car.angle = p.angle + 0.12;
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
  return { session, freezeAt: 0, mode: finishNow ? 'finished' : 'racing', warmup: warmup ?? 50 };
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
