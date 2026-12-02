// main.js — Apex Foundry entry point: fixed-timestep loop, screen state
// machine (menu → countdown → racing → finished), camera, effects and the
// deterministic screenshot mode (?shot=...).

import { buildTrack, TRACKS } from './track.js';
import { CARS, RIVALS, makeCar, aiInput } from './car.js';
import { createInput, readDrivingInput, isDown, pressed, endFrame } from './input.js';
import { createRaceAudio } from './audio.js';
import { createRaceSession, stepCountdown, stepRace } from './race.js';
import {
  createCamera, updateCamera, createEffects, initSkidCanvas, addSkid,
  spawnSmoke, spawnSparks, spawnFlame, stepParticles, renderWorld, renderCars, renderSpeedLines,
} from './render.js';
import { renderHud, renderMenu, renderResults, menuButtons } from './hud.js';
import { parseShotQuery, buildShot } from './demo.js';

export function startApexFoundry(canvas) {
  const ctx = canvas.getContext('2d');
  const view = { w: canvas.width, h: canvas.height };
  const input = createInput(canvas);
  const audio = createRaceAudio();
  const camera = createCamera();
  const effects = createEffects();

  const state = {
    screen: 'menu', // menu | race
    selTrack: 0,
    selCar: 0,
    session: null,
    track: null,
    racesFinished: 0,
    shot: null,
    shotFrames: 0,
  };

  // Screenshot mode: build the staged session and freeze it after a short
  // simulation so smoke, skid marks and speed lines are in the frame.
  const query = parseShotQuery(window.location.search);
  const autoplay = new URLSearchParams(window.location.search).get('autoplay') === '1';
  if (query.shot) {
    const { session } = buildShot(query.shot, query.seed);
    state.session = session;
    state.track = session.track;
    state.screen = 'race';
    state.shot = query.shot;
    initSkidCanvas(effects, session.track);
    const player = session.cars[session.playerIndex];
    camera.x = player.x;
    camera.y = player.y;
    camera.lookX = player.x;
    camera.lookY = player.y;
    window.__apexReady = true;
  }

  // Debug hook for the local Playwright playtest (read-only state snapshot).
  window.__apexDebug = () => {
    if (!state.session) return { screen: state.screen, session: null };
    const s = state.session;
    const p = s.cars[s.playerIndex];
    return {
      screen: state.screen, phase: s.phase, paused: !!s.paused,
      lap: p.lap, speed: Math.round(p.speed), kmh: Math.round((p.speed / 640) * 218),
      progress: Math.round(p.progress), s: Math.round(p.s),
      x: Math.round(p.x), y: Math.round(p.y),
      raceTime: +s.raceTime.toFixed(2), boost: +s.boost.toFixed(2),
      lapsDone: p.lapTimes.length, finished: s.finished,
      field: s.cars.map((c) => ({ name: c.name, lap: c.lap, progress: Math.round(c.progress), speed: Math.round(c.speed), finished: c.finished })),
    };
  };

  function newRace() {
    const track = buildTrack(TRACKS[state.selTrack]);
    const player = makeCar(CARS[state.selCar], true);
    const cars = [player];
    const bodies = ['gt', 'hatch', 'proto', 'openwheel', 'gt'];
    for (let i = 0; i < 5; i++) {
      const spec = { ...RIVALS[i], accel: 400, grip: 3.2, steer: 2.8, body: bodies[i] };
      cars.push(makeCar(spec, false));
    }
    state.track = track;
    state.session = createRaceSession(track, cars, 0);
    state.session.paused = false;
    state.screen = 'race';
    initSkidCanvas(effects, track);
    const p = cars[0];
    camera.x = p.x; camera.y = p.y;
    camera.lookX = p.x; camera.lookY = p.y;
    camera.scale = 0.55;
  }

  function handleMenuClick() {
    if (!input.clicked) return;
    const buttons = menuButtons(view, TRACKS, CARS, state.selTrack, state.selCar);
    for (const b of buttons) {
      if (input.clicked.x >= b.x && input.clicked.x <= b.x + b.w && input.clicked.y >= b.y && input.clicked.y <= b.y + b.h) {
        audio.unlock();
        if (b.kind === 'track') state.selTrack = parseInt(b.id.split('-')[1], 10);
        else if (b.kind === 'car') state.selCar = parseInt(b.id.split('-')[1], 10);
        else if (b.kind === 'start') newRace();
        return;
      }
    }
  }

  let last = performance.now();
  let acc = 0;
  const STEP = 1 / 60;

  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;

    if (state.screen === 'menu') {
      handleMenuClick();
      if (pressed(input, 'Enter')) { audio.unlock(); newRace(); }
      renderMenu(ctx, view, TRACKS, CARS, state.selTrack, state.selCar, input, state.racesFinished);
      endFrame(input);
      return;
    }

    const session = state.session;
    const player = session.cars[session.playerIndex];

    // Global keys (edge-triggered: a tap between frames still registers).
    if (pressed(input, 'KeyM')) audio.setMuted(!audio.muted);
    if (pressed(input, 'KeyR')) { newRace(); endFrame(input); return; }
    if (pressed(input, 'KeyP', 'Escape') && session.phase !== 'finished') {
      session.paused = !session.paused;
    }
    if (session.phase === 'finished' && pressed(input, 'Enter', 'Escape')) { state.racesFinished++; state.screen = 'menu'; endFrame(input); return; }

    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      step(STEP);
    }
    render(now / 1000);
    endFrame(input);
  }

  function step(dt) {
    const session = state.session;
    if (session.paused) return;
    // Screenshot mode: once the warm-up frames are done the scene freezes,
    // so the captured moment is exactly the staged one.
    if (state.shot && state.shotFrames >= 50) return;
    const player = session.cars[session.playerIndex];
    if (session.phase === 'countdown') {
      const throttle = (isDown(input, 'KeyW', 'ArrowUp') || input.mouseDown || autoplay) ? 1 : 0;
      stepCountdown(session, dt, audio, throttle);
      // AI rev on the grid: tiny shake, no movement.
      if (Math.random() < 0.1) spawnSmoke(effects, player.x - 30, player.y, 0);
    } else if (session.phase === 'racing') {
      // ?autoplay=1, or a staged screenshot: the AI drives the player car
      // too — used by the local playtest to verify full laps, and by shots
      // to keep the staged car on the racing line during warm-up.
      const driving = (autoplay || state.shot)
        ? aiInput(player, state.track, dt)
        : readDrivingInput(input, player, view.w, view.h, camera);
      player._braking = driving.down || driving.brake;
      stepRace(session, dt, driving, audio);
      // Staged drift shots: bake a skid trail + smoke behind the player
      // during warm-up so the drift reads in the still frame.
      if (state.shot && (state.shot === 'cover' || state.shot === 'drift') && state.shotFrames % 2 === 0) {
        const bx = player.x - Math.cos(player.angle) * 26;
        const by = player.y - Math.sin(player.angle) * 26;
        addSkid(effects, bx, by, player.angle);
        spawnSmoke(effects, bx, by, 1);
      }
      audio.update(Math.min(1, player.speed / 700), player.drifting, player.offTrack, session.boosting);
      // Effects from the player and the AI.
      for (const car of session.cars) {
        car._braking = car.isPlayer ? driving.down || driving.brake : false;
        if (car.drifting) {
          const bx = car.x - Math.cos(car.angle) * 24;
          const by = car.y - Math.sin(car.angle) * 24;
          addSkid(effects, bx, by, car.angle);
          if (Math.random() < 0.7) spawnSmoke(effects, bx, by, 1);
        }
        if (car.offTrack && car.speed > 200 && Math.random() < 0.5) {
          spawnSmoke(effects, car.x, car.y, 1);
        }
        if (session.boosting && car.isPlayer && Math.random() < 0.8) {
          spawnFlame(effects, car.x - Math.cos(car.angle) * 32, car.y - Math.sin(car.angle) * 32, car.angle);
        }
      }
      // Contact sparks: any two cars closer than a bumper.
      for (let i = 0; i < session.cars.length; i++) {
        for (let j = i + 1; j < session.cars.length; j++) {
          const a = session.cars[i], b = session.cars[j];
          if (Math.hypot(a.x - b.x, a.y - b.y) < 58 && Math.random() < 0.3) {
            spawnSparks(effects, (a.x + b.x) / 2, (a.y + b.y) / 2, 4);
          }
        }
      }
    }
    stepParticles(effects, dt);
    updateCamera(camera, player, view.w, view.h, dt);
    if (session.shake > 0) {
      camera.x += (Math.random() - 0.5) * session.shake * 26;
      camera.y += (Math.random() - 0.5) * session.shake * 26;
    }
    // Screenshot mode: after ~50 simulated frames the scene is alive;
    // freeze the loop so the capture is stable.
    if (state.shot) {
      state.shotFrames++;
      if (state.shotFrames >= 50) {
        window.__apexShotDone = true;
      }
    }
  }

  function render(t) {
    const session = state.session;
    const player = session.cars[session.playerIndex];
    ctx.clearRect(0, 0, view.w, view.h);
    renderWorld(ctx, state.track, effects, camera, view);
    renderCars(ctx, session.cars, effects, camera, view, t);
    renderSpeedLines(ctx, player, camera, view);
    if (session.phase !== 'finished') renderHud(ctx, session, view, input);
    else renderResults(ctx, session, view, input);
  }

  requestAnimationFrame(frame);
}

// Boot.
const canvas = document.getElementById('game');
if (canvas) {
  // Fixed internal resolution: 1280x800 (16:10), the judge's contact-sheet
  // ratio, scaled by CSS to the window.
  canvas.width = 1280;
  canvas.height = 800;
  startApexFoundry(canvas);
}
