// car.js — Arcade car physics and the AI driver for Velocity Apex.
//
// Physics model: a velocity vector with engine force along the heading,
// steering that scales with speed, lateral grip that bleeds into drift when
// the handbrake is held or the wheel is cranked at speed, and heavy drag off
// the asphalt. No hard walls: grass punishes with drag, so mistakes cost time
// instead of ending the race — but they always cost time.

import { pointAt, nearestOnTrack, cornerSpeed, TRACK_HALF_WIDTH, SHOULDER } from './track.js';

export const CAR_LENGTH = 70;
export const CAR_WIDTH = 36;

export const CARS = [
  {
    id: 'vipera', name: 'VIPERA-01', body: 'openwheel', color: '#f5c400', dark: '#8a6d00', accent: '#1c1c22',
    topSpeed: 660, accel: 440, grip: 4.2, steer: 3.1, skill: 0.95,
    blurb: 'Sharpest braking, best grip.',
  },
  {
    id: 'kodiak', name: 'KODIAK GT', body: 'gt', color: '#e8352c', dark: '#8f130c', accent: '#ffffff',
    topSpeed: 680, accel: 410, grip: 3.4, steer: 2.9, skill: 0.93,
    blurb: 'Balanced, wide stable drift.',
  },
  {
    id: 'mantis', name: 'MANTIS RS', body: 'hatch', color: '#1fae5f', dark: '#0b5e31', accent: '#d8ff6a',
    topSpeed: 610, accel: 510, grip: 3.9, steer: 3.2, skill: 0.96,
    blurb: 'Best launch, shrugs off kerbs.',
  },
  {
    id: 'solstice', name: 'SOLSTICE LM', body: 'proto', color: '#22c8d8', dark: '#0a5e68', accent: '#e8fbff',
    topSpeed: 730, accel: 370, grip: 3.0, steer: 2.6, skill: 0.92,
    blurb: 'Fastest straights, brakes early.',
  },
];

export const RIVALS = [
  { name: 'VEX', color: '#ff7a1a', dark: '#8a3c00', accent: '#ffe08a', skill: 0.94, topSpeed: 655 },
  { name: 'NOVA', color: '#b04df0', dark: '#5b1a86', accent: '#f3c6ff', skill: 0.94, topSpeed: 650 },
  { name: 'ORION', color: '#f2c200', dark: '#7a6200', accent: '#fff3a0', skill: 0.91, topSpeed: 640 },
  { name: 'LYRA', color: '#22c8d8', dark: '#0a5e68', accent: '#c8f6ff', skill: 0.88, topSpeed: 630 },
  { name: 'JUNO', color: '#ff4d8d', dark: '#8a1440', accent: '#ffc2da', skill: 0.85, topSpeed: 620 },
];

// Deterministic per-car lane offset: creation order is fixed (player first,
// then rivals in order), so a module counter gives the same offsets every
// run — no unseeded randomness anywhere in the race.
let carSeq = 0;
function detOffset(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s) - 0.5) * 110;
}

export function makeCar(spec, isPlayer) {
  const seq = carSeq++;
  return {
    ...spec,
    isPlayer: !!isPlayer,
    // The player's car gets +2.5% grip (v3 balance: the player should be
    // able to fight for the podium, not trail the pack).
    grip: spec.grip * (isPlayer ? 1.025 : 1),
    x: 0, y: 0, angle: 0,
    vx: 0, vy: 0,
    speed: 0, // forward speed along heading
    steer: 0, // current wheel position, -1..1 (NOT the spec's steer rate)
    steerRate: spec.steer ?? 2.8, // spec's steering authority, rad/s at full lock
    drifting: false,
    offTrack: false,
    lap: 1,
    progress: 0, // total arc distance covered this race
    s: 0, // arc position on the current lap
    lateral: 0,
    checkpoints: 0, // quarters of the lap passed, guards lap counting
    finished: false,
    finishTime: 0,
    lapTimes: [],
    lapStart: 0,
    bestLap: 0,
    // AI state
    aiOffset: detOffset(seq),
    aiBrake: 0,
    smoke: 0,
  };
}

function wrapAngle(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// One physics step. `input` is {up, down, left, right, brake} in [-1, 1].
export function stepCar(car, input, dt, track) {
  const forwardX = Math.cos(car.angle);
  const forwardY = Math.sin(car.angle);
  const rightX = -forwardY;
  const rightY = forwardX;

  // Split velocity into forward and lateral parts.
  let vF = car.vx * forwardX + car.vy * forwardY;
  let vL = car.vx * rightX + car.vy * rightY;

  const onAsphalt = Math.abs(car.lateral) <= TRACK_HALF_WIDTH;
  const onShoulder = Math.abs(car.lateral) <= TRACK_HALF_WIDTH + SHOULDER;
  car.offTrack = !onAsphalt;

  // Engine / brake.
  if (input.up > 0) vF += car.accel * input.up * dt;
  if (input.down > 0) {
    if (vF > 20) vF -= 620 * input.down * dt; // brake
    else vF -= 260 * input.down * dt; // reverse, capped below
  }
  if (vF < -160) vF = -160;

  // Drag: air drag always, rolling drag, and a heavy grass penalty.
  const drag = 0.22 + (onAsphalt ? 0 : onShoulder ? 1.15 : 2.4);
  vF -= vF * drag * dt * 0.55;
  if (vF > car.topSpeed) vF = Math.max(car.topSpeed, vF - 500 * dt);

  // Steering: sharper at low speed, and the handbrake breaks the rear loose.
  const speedFactor = Math.min(1, Math.abs(vF) / 260);
  const steerAuthority = car.steerRate * (1.25 - 0.75 * speedFactor);
  const targetSteer = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  car.steer += (targetSteer - car.steer) * Math.min(1, dt * 10);
  const reversing = vF < -5 ? -1 : 1;
  const yawRate = car.steer * steerAuthority * Math.min(1, Math.abs(vF) / 140) * reversing;
  car.angle += yawRate * dt;

  // Lateral grip: the handbrake (or a full-lock turn at speed) lets the tail
  // step out — velocity keeps its old direction while the nose turns.
  const wantDrift = input.brake > 0 || (Math.abs(car.steer) > 0.92 && Math.abs(vF) > 380);
  const grip = wantDrift ? car.grip * 0.16 : car.grip;
  vL -= vL * Math.min(1, grip * dt);
  car.drifting = wantDrift && Math.abs(vF) > 240 && Math.abs(vL) > 40;
  if (car.drifting) car.smoke = 1;

  // Recompose velocity in world space.
  const nx = Math.cos(car.angle), ny = Math.sin(car.angle);
  const rx = -ny, ry = nx;
  car.vx = nx * vF + rx * vL;
  car.vy = ny * vF + ry * vL;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = Math.hypot(car.vx, car.vy);

  // Soft push back when far off the road: the world has runoff, not walls,
  // but nobody drives to the horizon.
  if (Math.abs(car.lateral) > TRACK_HALF_WIDTH + SHOULDER + 320) {
    const p = pointAt(track, car.s);
    const nx2 = Math.cos(p.angle), ny2 = Math.sin(p.angle);
    const lx = -ny2, ly = nx2;
    const side = car.lateral > 0 ? 1 : -1;
    car.x = p.x + lx * side * (TRACK_HALF_WIDTH + SHOULDER + 300);
    car.y = p.y + ly * side * (TRACK_HALF_WIDTH + SHOULDER + 300);
    car.vx *= 0.4;
    car.vy *= 0.4;
  }
  return car;
}

// Place a car on the grid: staggered rows behind the start line.
export function placeOnGrid(car, track, slot) {
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1 : 1;
  const s = track.length - 70 - row * 95;
  const p = pointAt(track, s);
  const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
  car.x = p.x + lx * side * 62;
  car.y = p.y + ly * side * 62;
  car.angle = p.angle;
  car.vx = 0; car.vy = 0; car.speed = 0;
  car.s = s;
  car.lateral = side * 62;
  car.progress = s - track.length; // negative until the line is crossed
  car.lap = 1;
  car.checkpoints = 0;
  car.finished = false;
  car.lapTimes = [];
  car.bestLap = 0;
}

// Update lap/progress bookkeeping after movement.
export function updateProgress(car, track, raceTime) {
  const near = nearestOnTrack(track, car.x, car.y, car.s);
  const prevS = car.s;
  car.s = near.s;
  car.lateral = near.lateral;
  let ds = near.s - prevS;
  if (ds > track.length / 2) ds -= track.length;
  if (ds < -track.length / 2) ds += track.length;
  car.progress += ds;
  // Quarter-lap checkpoints, then the line: a lap only counts after the car
  // has actually driven around, not by cutting across the infield.
  const quarter = Math.floor((near.s / track.length) * 4);
  if (quarter === (car.checkpoints + 1) % 4) car.checkpoints++;
  if (car.checkpoints >= 3 && near.s < track.length * 0.08 && prevS > track.length * 0.9) {
    car.checkpoints = 0;
    car.lap++;
    const lapTime = raceTime - car.lapStart;
    car.lapTimes.push(lapTime);
    if (!car.bestLap || lapTime < car.bestLap) car.bestLap = lapTime;
    car.lapStart = raceTime;
  }
}

// AI driver: chase a point ahead on the racing line, brake for corners by
// curvature, and keep a personal lateral offset so the field spreads out.
export function aiInput(car, track, dt, leaderGap) {
  const lookAhead = 130 + car.speed * 0.55;
  const ahead = pointAt(track, car.s + lookAhead);
  const aheadFar = pointAt(track, car.s + lookAhead * 2.4);
  // Target point: the racing line, offset to this car's lane.
  const lx = -Math.sin(ahead.angle), ly = Math.cos(ahead.angle);
  const tx = ahead.x + lx * car.aiOffset;
  const ty = ahead.y + ly * car.aiOffset;
  const desired = Math.atan2(ty - car.y, tx - car.x);
  const diff = wrapAngle(desired - car.angle);
  const steer = Math.max(-1, Math.min(1, diff * 2.4));
  // Corner speed from the curvature ahead: brake early, carry speed out.
  // Cars without a skill (the player's car, when the AI drives it in
  // autoplay / screenshot warm-up) default to a strong-but-beatable 0.95.
  const skill = car.skill ?? 0.95;
  const target = cornerSpeed(aheadFar.curvature, car.topSpeed * skill)
    * (leaderGap !== undefined ? Math.max(0.94, Math.min(1.06, 1 + leaderGap * 0.0004)) : 1);
  const up = car.speed < target ? 1 : 0;
  const down = car.speed > target * 1.06 ? 1 : 0;
  return {
    up, down,
    left: steer < -0.08 ? 1 : 0,
    right: steer > 0.08 ? 1 : 0,
    brake: 0,
    steerAmount: steer,
  };
}

// Simple car-vs-car push-apart so the field does not interpenetrate.
export function resolveCollisions(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 78;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        const av = a.vx * ux + a.vy * uy;
        const bv = b.vx * ux + b.vy * uy;
        const swap = (av + bv) / 2;
        a.vx += ux * (swap - av) * 0.5; a.vy += uy * (swap - av) * 0.5;
        b.vx += ux * (swap - bv) * 0.5; b.vy += uy * (swap - bv) * 0.5;
      }
    }
  }
}
