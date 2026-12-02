// race.js — Race session state for Apex Foundry: the 5-light start gantry,
// launch meter, lap timing, live positions and the finish table.
//
// The race is 3 laps. Positions come from total progress along the track
// (lap * length + s), so a car that cut the infield never gains a place it
// did not drive — laps only count after the checkpoint rule in car.js.

import { placeOnGrid, updateProgress, stepCar, aiInput, resolveCollisions } from './car.js';

export const TOTAL_LAPS = 3;
export const LIGHT_COUNT = 5;

export function createRaceSession(track, cars, playerIndex) {
  cars.forEach((car, i) => placeOnGrid(car, track, i));
  return {
    track,
    cars,
    playerIndex,
    phase: 'countdown', // countdown | racing | finished
    countdownT: 0, // seconds since the lights sequence started
    lightsOn: 0,
    raceTime: 0,
    results: [], // finished cars in order: {car, time, gap}
    boost: 0, // 0..1, fills while drafting or drifting
    boosting: false,
    perfectLaunch: false,
    launchRpm: 0,
    message: '',
    messageT: 0,
    positions: cars.map((_, i) => i), // car indices sorted best-first
    shake: 0,
    finished: false,
  };
}

export function formatTime(t) {
  if (!isFinite(t) || t < 0) return '--:--.---';
  if (t === 0) return '0:00.000';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export function kmh(car) {
  return Math.round((car.speed / 640) * 218);
}

// The 5 red lights come on one by one (0.5 s apart), then all go out = GO.
export function stepCountdown(session, dt, audio, throttleHeld) {
  session.countdownT += dt;
  const want = Math.min(LIGHT_COUNT, Math.floor(session.countdownT / 0.5) + 1);
  if (want > session.lightsOn) {
    session.lightsOn = want;
    if (audio) audio.beep(440, 0.1, 0.15);
  }
  // Launch RPM: holding the throttle in the green band at GO is a perfect launch.
  session.launchRpm = throttleHeld ? Math.min(1, session.launchRpm + dt * 1.4) : Math.max(0, session.launchRpm - dt * 2);
  if (session.countdownT >= LIGHT_COUNT * 0.5 + 0.6) {
    session.phase = 'racing';
    session.raceTime = 0;
    session.cars.forEach((c) => { c.lapStart = 0; });
    session.perfectLaunch = session.launchRpm > 0.45 && session.launchRpm < 0.92;
    if (audio) audio.beep(880, 0.35, 0.25);
    session.message = session.perfectLaunch ? 'PERFECT LAUNCH!' : 'GO!';
    session.messageT = 1.6;
  }
}

export function stepRace(session, dt, playerInput, audio) {
  session.raceTime += dt;
  if (session.messageT > 0) session.messageT -= dt;
  if (session.shake > 0) session.shake = Math.max(0, session.shake - dt * 3);

  const player = session.cars[session.playerIndex];
  // Positions before moving, for rubber-banding.
  updatePositions(session);

  session.cars.forEach((car, i) => {
    if (car.finished) return;
    let input;
    if (i === session.playerIndex) {
      input = playerInput;
      // Boost: Shift spends the meter for a surge.
      session.boosting = input.boost && session.boost > 0.05;
      if (session.boosting) session.boost = Math.max(0, session.boost - dt * 0.55);
    } else {
      const leader = session.cars[session.positions[0]];
      const gap = leader ? leader.progress - car.progress : 0;
      input = aiInput(car, session.track, dt, gap);
    }
    const before = car.speed;
    stepCar(car, input, dt, session.track);
    if (session.boosting && i === session.playerIndex) {
      const fx = Math.cos(car.angle), fy = Math.sin(car.angle);
      car.vx += fx * 260 * dt;
      car.vy += fy * 260 * dt;
    }
    // Drafting and drifting charge the boost meter.
    if (i === session.playerIndex) {
      if (car.drifting) session.boost = Math.min(1, session.boost + dt * 0.22);
      const ahead = nearestAhead(session, car);
      if (ahead && ahead < 150 && car.speed > 380) session.boost = Math.min(1, session.boost + dt * 0.16);
    }
    updateProgress(car, session.track, session.raceTime);
    // Scrape feedback: a hard lateral knock between cars.
    if (Math.abs(car.speed - before) > 260) {
      session.shake = Math.max(session.shake, 0.35);
      if (i === session.playerIndex && audio) audio.scrape();
    }
    if (car.lap > TOTAL_LAPS && !car.finished) {
      car.finished = true;
      car.finishTime = session.raceTime;
      session.results.push({ car, time: session.raceTime });
      if (i === session.playerIndex) {
        session.message = 'FINISH!';
        session.messageT = 2.5;
        if (audio) audio.fanfare();
      }
    }
  });

  resolveCollisions(session.cars);
  updatePositions(session);

  // Lap banners.
  if (player.lap === TOTAL_LAPS && !player.finished && player.checkpoints === 0 && player.lapTimes.length === TOTAL_LAPS - 1) {
    if (session.messageT <= 0) { session.message = 'FINAL LAP'; session.messageT = 1.8; }
  }
  if (session.results.length === session.cars.length) {
    session.phase = 'finished';
    session.finished = true;
  }
  return session;
}

function nearestAhead(session, car) {
  let best = Infinity;
  for (const other of session.cars) {
    if (other === car || other.finished) continue;
    const d = other.progress - car.progress;
    if (d > 0 && d < best) best = d;
  }
  return best === Infinity ? null : best;
}

export function updatePositions(session) {
  const order = session.cars
    .map((car, i) => ({ i, key: car.finished ? 1e9 + (1e6 - car.finishTime) : car.progress }))
    .sort((a, b) => b.key - a.key)
    .map((o) => o.i);
  session.positions = order;
  return order;
}

export function playerPosition(session) {
  return session.positions.indexOf(session.playerIndex) + 1;
}

// Results table rows: place, name, total time, gap to winner.
export function resultRows(session) {
  const done = [...session.results].sort((a, b) => a.time - b.time);
  const rows = done.map((r, i) => ({
    place: i + 1,
    name: r.car.name,
    color: r.car.color,
    isPlayer: r.car.isPlayer,
    time: formatTime(r.time),
    gap: i === 0 ? '—' : `+${(r.time - done[0].time).toFixed(2)}s`,
    bestLap: formatTime(r.car.bestLap),
  }));
  // Cars still racing, ordered by progress.
  const racing = session.cars
    .filter((c) => !c.finished)
    .sort((a, b) => b.progress - a.progress)
    .map((c, k) => ({
      place: rows.length + k + 1,
      name: c.name,
      color: c.color,
      isPlayer: c.isPlayer,
      time: `LAP ${Math.min(c.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`,
      gap: '',
      bestLap: formatTime(c.bestLap),
    }));
  return rows.concat(racing);
}
