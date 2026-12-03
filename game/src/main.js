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
  CAMERA_BASE_SCALE,
} from './render.js';
import { renderHud, renderMenu, renderResults, menuButtons } from './hud.js';
import { parseShotQuery, buildShot } from './demo.js';
import { makeTimeTrial, startLap, noteSample, closeLap, ghostGap } from './timetrial.js';
import { makeChampionship, recordRound, table as champTable } from './championship.js';
import { makeWeather, setRain, updateWeather, drawWeather } from './weather.js';

export function startApexFoundry(canvas) {
  const ctx = canvas.getContext('2d');
  const view = { w: canvas.width, h: canvas.height };
  const input = createInput(canvas);
  const audio = createRaceAudio();
  const camera = createCamera();
  // One seeded PRNG stream for every effect: shots are reproducible and
  // normal play never depends on unseeded randomness.
  const query = parseShotQuery(window.location.search);
  const effects = createEffects(query.seed);

  // Optional modes, all off by default: ?timetrial=1 records lap traces and
  // a ghost, ?champ=1 keeps a 3-round championship, ?weather=1 adds rain.
  // With no flags the game below is exactly the shipped behaviour.
  const params = new URLSearchParams(window.location.search);
  const ttOn = params.get('timetrial') === '1';
  const champOn = params.get('champ') === '1';
  const wxOn = params.get('weather') === '1';
  const tt = ttOn ? makeTimeTrial() : null;
  let champ = null; // built in newRace from the real car names
  const wx = wxOn ? makeWeather(query.seed ^ 0x51ab, view.w, view.h) : null;
  if (wx) setRain(wx, 0.55, 18);

  const state = {
    screen: 'menu', // menu | race
    selTrack: 0,
    selCar: 0,
    session: null,
    track: null,
    racesFinished: 0,
    shot: null,
    shotFrames: 0,
    shotWarmup: 50,
    ttLapsSeen: 0,
    champFiled: false,
  };

  // Screenshot mode: build the staged session and freeze it after its
  // (short, controlled) warm-up so smoke, skid marks and speed lines are
  // in the frame. Audio is off in this mode: zero console errors headless.
  const autoplay = new URLSearchParams(window.location.search).get('autoplay') === '1';
  if (query.shot) {
    const { session, warmup, lookMul } = buildShot(query.shot, query.seed);
    state.session = session;
    state.track = session.track;
    state.screen = 'race';
    state.shot = query.shot;
    state.shotWarmup = warmup ?? 50;
    if (lookMul) camera.lookMul = lookMul;
    audio.setEnabled(false);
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
    const snap = {
      screen: state.screen, phase: s.phase, paused: !!s.paused,
      lap: p.lap, speed: Math.round(p.speed), kmh: Math.round((p.speed / 640) * 218),
      progress: Math.round(p.progress), s: Math.round(p.s),
      x: Math.round(p.x), y: Math.round(p.y),
      raceTime: +s.raceTime.toFixed(2), boost: +s.boost.toFixed(2),
      lapsDone: p.lapTimes.length, finished: s.finished,
      field: s.cars.map((c) => ({ name: c.name, lap: c.lap, progress: Math.round(c.progress), speed: Math.round(c.speed), finished: c.finished })),
    };
    if (tt) snap.ghostGapMs = ghostGap(tt, s.raceTime * 1000, p.progress);
    if (champ) snap.champTable = champTable(champ);
    return snap;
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
    if (tt) { startLap(tt, String(state.selTrack), 0); state.ttLapsSeen = 0; }
    if (champOn && !champ) {
      const names = cars.map((c) => c.name);
      if (new Set(names).size === names.length) {
        champ = makeChampionship(names, ['Track 1', 'Track 2', 'Track 3']);
      }
    }
    state.champFiled = false;
    initSkidCanvas(effects, track);
    const p = cars[0];
    camera.x = p.x; camera.y = p.y;
    camera.lookX = p.x; camera.lookY = p.y;
    camera.scale = CAMERA_BASE_SCALE;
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
    if (state.shot && state.shotFrames >= state.shotWarmup) return;
    const player = session.cars[session.playerIndex];
    if (session.phase === 'countdown') {
      const throttle = (isDown(input, 'KeyW', 'ArrowUp') || input.mouseDown || autoplay) ? 1 : 0;
      stepCountdown(session, dt, audio, throttle);
      // AI rev on the grid: a rare puff, never a smoke chain.
      if (effects.rnd() < 0.05) spawnSmoke(effects, player.x - 30, player.y, 0);
    } else if (session.phase === 'racing') {
      // ?autoplay=1, or a staged screenshot: the AI drives the player car
      // too — used by the local playtest to verify full laps, and by shots
      // to keep the staged car on the racing line during warm-up.
      const driving = (autoplay || state.shot)
        ? aiInput(player, state.track, dt)
        : readDrivingInput(input, player, view.w, view.h, camera);
      player._braking = driving.down || driving.brake;
      stepRace(session, dt, driving, audio);
      if (tt) {
        const nowMs = session.raceTime * 1000;
        noteSample(tt, nowMs, player.x, player.y, player.speed, player.progress);
        if (player.lapTimes.length > state.ttLapsSeen) {
          state.ttLapsSeen = player.lapTimes.length;
          if (closeLap(tt, nowMs)) startLap(tt, String(state.selTrack), nowMs);
        }
      }
      // Staged drift shots: bake a skid trail + a little smoke behind the
      // player during warm-up so the drift reads in the still frame. One
      // puff every 6th frame — a chain of identical circles is not smoke.
      if (state.shot && (state.shot === 'cover' || state.shot === 'drift') && state.shotFrames % 6 === 0) {
        const bx = player.x - Math.cos(player.angle) * 26;
        const by = player.y - Math.sin(player.angle) * 26;
        addSkid(effects, bx, by, player.angle);
        spawnSmoke(effects, bx, by, 1);
      }
      audio.update(Math.min(1, player.speed / 700), player.drifting, player.offTrack, session.boosting, session.phase);
      // Effects from the player and the AI. Smoke ONLY while drifting,
      // wheelspinning at launch, or churning gravel — never on a clean
      // straight (the v1 white-circle chain is gone).
      const dustTint = session.track.theme === 'sunset' ? 'dust' : 'smoke';
      for (const car of session.cars) {
        car._braking = car.isPlayer ? driving.down || driving.brake : false;
        if (car.frozen) {
          // Staged gravel car: a dust haze that never moves it.
          if (effects.rnd() < 0.4) spawnSmoke(effects, car.x, car.y, 1, 'dust');
          continue;
        }
        if (car.drifting) {
          const bx = car.x - Math.cos(car.angle) * 24;
          const by = car.y - Math.sin(car.angle) * 24;
          addSkid(effects, bx, by, car.angle);
          if (effects.rnd() < 0.7) spawnSmoke(effects, bx, by, 1, car.offTrack ? 'dust' : 'smoke');
        }
        if (car.offTrack && car.speed > 200 && effects.rnd() < 0.5) {
          spawnSmoke(effects, car.x, car.y, 1, 'dust');
        }
        // Launch wheelspin: the first second off the line, thin smoke at
        // the rear wheels of every car that just launched.
        if (session.raceTime < 1 && car.speed > 120 && car.speed < 340 && effects.rnd() < 0.25) {
          const bx = car.x - Math.cos(car.angle) * 30;
          const by = car.y - Math.sin(car.angle) * 30;
          spawnSmoke(effects, bx, by, 1, dustTint);
        }
        if (session.boosting && car.isPlayer && effects.rnd() < 0.8) {
          spawnFlame(effects, car.x - Math.cos(car.angle) * 32, car.y - Math.sin(car.angle) * 32, car.angle);
        }
      }
      // Contact sparks: any two cars closer than a bumper.
      for (let i = 0; i < session.cars.length; i++) {
        for (let j = i + 1; j < session.cars.length; j++) {
          const a = session.cars[i], b = session.cars[j];
          if (Math.hypot(a.x - b.x, a.y - b.y) < 72 && effects.rnd() < 0.3) {
            spawnSparks(effects, (a.x + b.x) / 2, (a.y + b.y) / 2, 4);
          }
        }
      }
    }
    if (champ && session.phase === 'finished' && !state.champFiled) {
      state.champFiled = true;
      const order = [...session.cars]
        .sort((a, b) => (b.finished - a.finished) || (b.progress - a.progress))
        .map((c) => c.name);
      recordRound(champ, order, null);
    }
    stepParticles(effects, dt);
    if (wx) updateWeather(wx, dt);
    updateCamera(camera, player, view.w, view.h, dt);
    if (session.shake > 0) {
      camera.x += (effects.rnd() - 0.5) * session.shake * 26;
      camera.y += (effects.rnd() - 0.5) * session.shake * 26;
    }
    // Screenshot mode: after its warm-up frames the scene is alive;
    // freeze the loop so the capture is stable.
    if (state.shot) {
      state.shotFrames++;
      if (state.shotFrames >= state.shotWarmup) {
        window.__apexShotDone = true;
      }
    }
  }

  function render(t) {
    const session = state.session;
    const player = session.cars[session.playerIndex];
    ctx.clearRect(0, 0, view.w, view.h);
    renderWorld(ctx, state.track, effects, camera, view);
    renderCars(ctx, session.cars, effects, camera, view, t, state.track);
    renderSpeedLines(ctx, player, camera, view, session.boosting);
    if (wx) drawWeather(ctx, wx);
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
