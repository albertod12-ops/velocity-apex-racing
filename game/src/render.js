// render.js — Canvas rendering for Apex Foundry v3: the world, the cars, and
// every effect that makes speed readable in a still frame.
//
// v3 framing (Gemini workflow): the camera sits ~2.5x closer than v1, so a
// car reads ~105 px long on the 1280x800 canvas and the racing corridor
// fills 75-85% of the frame; a dynamic look-ahead keeps 68-72% of the
// screen in front of the player. Three circuits carry extreme, instantly
// different themes: Harbor (blazing noon, teal water + docks), Sunset
// (terracotta desert, long shadows, zero green), Foundry (wet night asphalt,
// neon kerbs, headlight cones, steel overpass). Smoke only ever spawns while
// drifting, wheelspinning or off-track, from a seeded PRNG — no unseeded randomness
// anywhere in this file, so a staged shot renders byte-identical every time.

import { pointAt, TRACK_HALF_WIDTH, hairpinIndex } from './track.js';
import { CAR_LENGTH, CAR_WIDTH } from './car.js';

// Base zoom: 1.5 world units per screen pixel is ~2.5x v1's 0.55-0.62, and
// drops ~15% at Vmax so straights still read ahead.
export const CAMERA_BASE_SCALE = 1.5;
export const CAMERA_VMAX_SCALE = 1.28;

export function createCamera() {
  return { x: 0, y: 0, scale: CAMERA_BASE_SCALE, lookX: 0, lookY: 0, lookMul: 1 };
}

export function updateCamera(camera, player, canvasW, canvasH, dt) {
  const speed01 = Math.min(1, player.speed / 700);
  const targetScale = CAMERA_BASE_SCALE - speed01 * (CAMERA_BASE_SCALE - CAMERA_VMAX_SCALE);
  camera.scale += (targetScale - camera.scale) * Math.min(1, dt * 2.5);
  // Look-ahead: the camera centre sits ahead of the car along its heading,
  // so ~70% of the screen lies in front of the player (~4.5 car lengths).
  // lookMul (start shot: 0.35) pulls the camera back so the whole grid fits.
  const look = (120 + player.speed * 0.12) * (camera.lookMul ?? 1);
  const tx = player.x + Math.cos(player.angle) * look;
  const ty = player.y + Math.sin(player.angle) * look;
  camera.lookX += (tx - camera.lookX) * Math.min(1, dt * 4);
  camera.lookY += (ty - camera.lookY) * Math.min(1, dt * 4);
  camera.x = camera.lookX;
  camera.y = camera.lookY;
}

// ---- Seeded PRNG (mulberry32) --------------------------------------------
// One deterministic stream per effects object; every particle, spark and
// flame in the game draws from it, so staged screenshots are reproducible.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Effects layer: particles + persistent skid marks -----------------------

export function createEffects(seed = 7) {
  return {
    rnd: mulberry32(seed),
    particles: [], // {x, y, vx, vy, life, maxLife, size, color, kind}
    skidCanvas: null, skidCtx: null,
    marks: 0,
  };
}

export function initSkidCanvas(effects, track) {
  const pad = 500;
  const w = Math.ceil(track.bounds.w + pad * 2);
  const h = Math.ceil(track.bounds.h + pad * 2);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  effects.skidCanvas = c;
  effects.skidCtx = c.getContext('2d');
  effects.skidOx = track.bounds.minX - pad;
  effects.skidOy = track.bounds.minY - pad;
}

// Bold twin tyre strips, baked onto the offscreen track canvas.
export function addSkid(effects, x, y, angle) {
  if (!effects.skidCtx || effects.marks > 9000) return;
  const ctx = effects.skidCtx;
  ctx.save();
  ctx.translate(x - effects.skidOx, y - effects.skidOy);
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(10,10,14,0.55)';
  ctx.fillRect(-18, -13, 36, 7);
  ctx.fillRect(-18, 6, 36, 7);
  ctx.restore();
  effects.marks += 2;
}

// Smoke only ever spawns while drifting, wheelspinning at launch, or
// churning gravel — never on a clean straight. Tint picks the dust colour
// for the surface the car is on (asphalt grey, sunset terracotta, gravel).
export function spawnSmoke(effects, x, y, n = 1, tint = 'smoke') {
  const rnd = effects.rnd;
  for (let i = 0; i < n; i++) {
    effects.particles.push({
      x: x + (rnd() - 0.5) * 22, y: y + (rnd() - 0.5) * 22,
      vx: (rnd() - 0.5) * 34, vy: (rnd() - 0.5) * 34 - 14,
      life: 0, maxLife: 0.7 + rnd() * 0.5,
      size: 10 + rnd() * 22, color: tint, kind: 'smoke',
    });
  }
}

export function spawnSparks(effects, x, y, n = 8) {
  const rnd = effects.rnd;
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const sp = 120 + rnd() * 260;
    effects.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0, maxLife: 0.25 + rnd() * 0.25,
      size: 2 + rnd() * 2.5, color: 'spark', kind: 'spark',
    });
  }
}

export function spawnFlame(effects, x, y, angle) {
  const rnd = effects.rnd;
  effects.particles.push({
    x, y, vx: -Math.cos(angle) * 90, vy: -Math.sin(angle) * 90,
    life: 0, maxLife: 0.16, size: 7 + rnd() * 5, color: 'flame', kind: 'flame',
  });
}

export function stepParticles(effects, dt) {
  const ps = effects.particles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life += dt;
    if (p.life >= p.maxLife) { ps.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // Smoke puffs grow 1x -> 2.4x as they fade; sparks fall.
    if (p.kind === 'smoke') { p.size += 30 * dt; p.vx *= 0.98; p.vy *= 0.98; }
    if (p.kind === 'spark') { p.vy += 300 * dt; }
  }
  if (ps.length > 500) ps.splice(0, ps.length - 500);
}

// ---- World rendering ------------------------------------------------------

function drawTrackPath(ctx, track) {
  ctx.beginPath();
  const pts = track.points;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

export function renderWorld(ctx, track, effects, camera, view) {
  const { w, h } = view;
  ctx.save();
  // The whole screen is ground: fill with the theme colour first so no
  // sky ever shows through at the edge of the world.
  ctx.fillStyle = track.night ? '#14161b' : track.ground;
  ctx.fillRect(0, 0, w, h);

  // Ground in world space, with mow/dune stripes.
  const b = track.bounds;
  const pad = 600;
  ctx.save();
  ctx.translate(w / 2 - camera.x * camera.scale, h / 2 - camera.y * camera.scale);
  ctx.scale(camera.scale, camera.scale);
  ctx.fillStyle = track.ground;
  ctx.fillRect(b.minX - pad, b.minY - pad, b.w + pad * 2, b.h + pad * 2);
  ctx.fillStyle = track.groundDark;
  const stripe = 260;
  for (let x = b.minX - pad; x < b.maxX + pad; x += stripe * 2) {
    ctx.fillRect(x, b.minY - pad, stripe, b.h + pad * 2);
  }
  // Theme decor: water + docks, desert cliffs, or the steel overpass.
  drawDecor(ctx, track);
  // Runoff sand/gravel ring, then asphalt.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  drawTrackPath(ctx, track);
  ctx.strokeStyle = track.sand;
  ctx.lineWidth = (TRACK_HALF_WIDTH + 46) * 2;
  ctx.stroke();
  ctx.strokeStyle = track.night ? '#23262d' : '#2b2e36';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2;
  ctx.stroke();
  // Asphalt texture: centre dashes + edge lines.
  ctx.strokeStyle = track.night ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 4;
  ctx.setLineDash([46, 54]);
  drawTrackPath(ctx, track);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2;
  drawTrackPath(ctx, track);
  ctx.stroke();
  ctx.strokeStyle = track.night ? '#23262d' : '#2b2e36';
  ctx.lineWidth = (TRACK_HALF_WIDTH - 5) * 2;
  ctx.stroke();
  // Kerbs: red/white on day tracks, neon orange/cyan at night.
  drawKerbs(ctx, track);
  // Skid marks baked earlier, drawn over the asphalt.
  if (effects.skidCanvas) {
    ctx.drawImage(effects.skidCanvas, effects.skidOx, effects.skidOy);
  }
  // Braking boards (100m / 50m) before the tightest corner.
  drawBrakeBoards(ctx, track);
  // Start/finish: checkered line + gantry.
  drawStartLine(ctx, track);
  ctx.restore();
  ctx.restore();
}

// Deterministic pseudo-random from an integer seed.
function seeded(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// Near-track test: is (x, y) within `dist` of any spline sample?
function nearTrack(track, x, y, dist) {
  for (let k = 0; k < track.count; k += 6) {
    const p = track.points[k];
    if (Math.abs(p.x - x) < dist && Math.abs(p.y - y) < dist) return true;
  }
  return false;
}

function drawDecor(ctx, track) {
  const b = track.bounds;
  if (track.theme === 'harbor') drawHarborDecor(ctx, track, b);
  else if (track.theme === 'sunset') drawSunsetDecor(ctx, track, b);
  else if (track.theme === 'foundry') drawFoundryDecor(ctx, track, b);
  // Labelled shipping containers stacked beside the start straight: ribs,
  // corner castings and a stencilled label, so they read as port cargo and
  // never as floating colour squares.
  const p0 = pointAt(track, track.length * 0.02);
  const labels = ['APEX', 'PORT 07', 'CARGO', 'FOUNDRY', 'APEX', 'PORT 07', 'CARGO', 'FOUNDRY'];
  const cols = ['#c23a28', '#2e7fc2', '#d8922a', '#3a9e55'];
  for (let i = 0; i < 8; i++) {
    const a = p0.angle + Math.PI / 2;
    const side = i % 2 === 0 ? 1 : -1;
    const ox = Math.cos(a) * side * (TRACK_HALF_WIDTH + 210 + (i % 3) * 95);
    const oy = Math.sin(a) * side * (TRACK_HALF_WIDTH + 210 + (i % 3) * 95);
    ctx.save();
    ctx.translate(p0.x + ox + i * 30, p0.y + oy + (i % 2) * 130);
    ctx.rotate(p0.angle + (i % 2 === 0 ? 0 : 0.06));
    ctx.fillStyle = cols[i % 4];
    ctx.fillRect(-70, -30, 140, 60);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 3;
    for (let r = -56; r <= 56; r += 14) {
      ctx.beginPath(); ctx.moveTo(r, -30); ctx.lineTo(r, 30); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-70, -30, 140, 60);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[i], 0, 1);
    ctx.restore();
  }
  // A direction billboard on the approach to the hairpin.
  const peak = hairpinIndex(track);
  const bp = pointAt(track, track.cum[peak] - 420);
  const lx = -Math.sin(bp.angle), ly = Math.cos(bp.angle);
  ctx.save();
  ctx.translate(bp.x + lx * (TRACK_HALF_WIDTH + 150), bp.y + ly * (TRACK_HALF_WIDTH + 150));
  ctx.rotate(bp.angle);
  ctx.fillStyle = '#22242c';
  ctx.fillRect(-8, -10, 16, 120);
  ctx.fillStyle = '#ffd23e';
  ctx.fillRect(-110, -118, 220, 108);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 5;
  ctx.strokeRect(-110, -118, 220, 108);
  ctx.fillStyle = '#111';
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(track.theme === 'foundry' ? 'HAIRPIN →' : 'APEX →', 0, -64);
  ctx.restore();
}

function drawHarborDecor(ctx, track, b) {
  // Teal harbour water along the whole east edge, with wave strokes and a
  // wooden pier reaching in from the start straight.
  ctx.fillStyle = track.water;
  ctx.fillRect(b.maxX - 260, b.minY - 600, 900, b.h + 1200);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 26; i++) {
    const y = b.minY - 500 + seeded(i + 31) * (b.h + 1000);
    const x = b.maxX - 220 + seeded(i + 77) * 700;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 40, y - 14, x + 90, y);
    ctx.stroke();
  }
  // Pier: planks + posts, jutting from the start straight toward the water.
  const p0 = pointAt(track, track.length * 0.06);
  ctx.save();
  ctx.translate(p0.x, p0.y);
  ctx.rotate(p0.angle);
  ctx.fillStyle = '#8a6a42';
  for (let k = 0; k < 9; k++) ctx.fillRect(180 + k * 26, -46, 20, 92);
  ctx.fillStyle = '#5d4527';
  ctx.fillRect(180, -52, 9 * 26, 8);
  ctx.fillRect(180, 44, 9 * 26, 8);
  ctx.restore();
  // A few harbour trees, kept well clear of the road.
  for (let i = 0; i < 90; i++) {
    const x = b.minX - 300 + seeded(i) * (b.w + 600);
    const y = b.minY - 300 + seeded(i + 500) * (b.h + 600);
    if (nearTrack(track, x, y, 300) || x > b.maxX - 300) continue;
    const r = 26 + seeded(i + 900) * 22;
    ctx.fillStyle = '#2c7a35';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.arc(x + r * 0.25, y + r * 0.3, r * 0.55, 0, Math.PI * 2); ctx.fill();
  }
}

function drawSunsetDecor(ctx, track, b) {
  // Terracotta desert: red-rock cliffs and boulders outside the road, zero
  // green anywhere. Long dusk shadows are drawn per car in drawCar.
  for (let i = 0; i < 60; i++) {
    const x = b.minX - 300 + seeded(i + 11) * (b.w + 600);
    const y = b.minY - 300 + seeded(i + 511) * (b.h + 600);
    if (nearTrack(track, x, y, 320)) continue;
    const r = 40 + seeded(i + 911) * 70;
    ctx.fillStyle = '#8a4a22';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b0612f';
    ctx.beginPath(); ctx.arc(x - r * 0.15, y - r * 0.18, r * 0.72, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath(); ctx.arc(x + r * 0.3, y + r * 0.32, r * 0.5, 0, Math.PI * 2); ctx.fill();
  }
  // Scattered boulders close to the road edge.
  for (let i = 0; i < 46; i++) {
    const x = b.minX - 200 + seeded(i + 211) * (b.w + 400);
    const y = b.minY - 200 + seeded(i + 711) * (b.h + 400);
    if (!nearTrack(track, x, y, 260) || nearTrack(track, x, y, 190)) continue;
    const r = 12 + seeded(i + 991) * 16;
    ctx.fillStyle = '#7a3f1e';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
}

function drawFoundryDecor(ctx, track, b) {
  void b;
  // Steel overpass where the figure-eight crosses itself: a deck band over
  // the road with hazard-striped pillars and a hard shadow on the asphalt.
  const cross = pointAt(track, track.length * 0.52);
  ctx.save();
  ctx.translate(cross.x, cross.y);
  ctx.rotate(cross.angle + Math.PI / 2);
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(-(TRACK_HALF_WIDTH + 90), 26, (TRACK_HALF_WIDTH + 90) * 2, 46);
  ctx.fillStyle = '#3a3f4a';
  ctx.fillRect(-(TRACK_HALF_WIDTH + 90), -34, (TRACK_HALF_WIDTH + 90) * 2, 60);
  ctx.fillStyle = '#565e6e';
  ctx.fillRect(-(TRACK_HALF_WIDTH + 90), -34, (TRACK_HALF_WIDTH + 90) * 2, 12);
  ctx.strokeStyle = '#ffd23e';
  ctx.lineWidth = 4;
  ctx.setLineDash([26, 22]);
  ctx.beginPath(); ctx.moveTo(-(TRACK_HALF_WIDTH + 90), -4); ctx.lineTo(TRACK_HALF_WIDTH + 90, -4); ctx.stroke();
  ctx.setLineDash([]);
  // Pillars with hazard stripes at both road edges.
  for (const side of [-1, 1]) {
    const px = side * (TRACK_HALF_WIDTH + 62);
    ctx.fillStyle = '#2a2e38';
    ctx.fillRect(px - 18, -52, 36, 104);
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = k % 2 === 0 ? '#ffd23e' : '#111';
      ctx.save();
      ctx.translate(px, -40 + k * 26);
      ctx.rotate(0.5);
      ctx.fillRect(-18, -6, 36, 12);
      ctx.restore();
    }
  }
  ctx.restore();
  // Floodlight poles with glow pools along the straight.
  for (let i = 0; i < 8; i++) {
    const p = pointAt(track, track.length * (0.08 + i * 0.11));
    const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
    const side = i % 2 === 0 ? 1 : -1;
    const x = p.x + lx * side * (TRACK_HALF_WIDTH + 60);
    const y = p.y + ly * side * (TRACK_HALF_WIDTH + 60);
    ctx.fillStyle = 'rgba(255,240,180,0.10)';
    ctx.beginPath(); ctx.arc(x, y, 150, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a3f4a';
    ctx.fillRect(x - 5, y - 5, 10, 10);
    ctx.fillStyle = '#ffe9a0';
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
  }
}

function drawKerbs(ctx, track) {
  // Two tightest curvature peaks get kerb blocks on the outside edge.
  const peaks = [];
  for (let i = 0; i < track.count; i++) peaks.push([Math.abs(track.curve[i]), i]);
  peaks.sort((a, b) => b[0] - a[0]);
  const chosen = [hairpinIndex(track)];
  for (const [, idx] of peaks) {
    if (chosen.every((c) => Math.abs(c - idx) > 60 && Math.abs(c - idx) < track.count - 60)) chosen.push(idx);
    if (chosen.length >= 2) break;
  }
  const neon = track.night;
  for (const idx of chosen) {
    for (let k = -14; k <= 14; k++) {
      const i = (idx + k + track.count) % track.count;
      const p = track.points[i];
      const q = track.points[(i + 1) % track.count];
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      const lx = -Math.sin(ang), ly = Math.cos(ang);
      const side = track.curve[i] >= 0 ? 1 : -1;
      ctx.fillStyle = neon ? ((k % 2 === 0) ? '#ff7a1a' : '#19d3e6') : ((k % 2 === 0) ? '#d8232a' : '#f4f4f4');
      ctx.save();
      ctx.translate(p.x + lx * side * (TRACK_HALF_WIDTH + 8), p.y + ly * side * (TRACK_HALF_WIDTH + 8));
      ctx.rotate(ang);
      ctx.fillRect(-14, -14, 28, 28);
      ctx.restore();
    }
  }
}

function drawBrakeBoards(ctx, track) {
  // Find the hairpin; put 100m and 50m boards on its approach.
  const best = hairpinIndex(track);
  const sCorner = track.cum[best];
  for (const [dist, label] of [[300, '100'], [150, '50']]) {
    const p = pointAt(track, sCorner - dist);
    const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
    ctx.save();
    ctx.translate(p.x + lx * (TRACK_HALF_WIDTH + 70), p.y + ly * (TRACK_HALF_WIDTH + 70));
    ctx.rotate(p.angle);
    ctx.fillStyle = '#111';
    ctx.fillRect(-34, -24, 68, 48);
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 0, 1);
    ctx.restore();
  }
}

function drawStartLine(ctx, track) {
  const p = pointAt(track, 0);
  const lx = -Math.sin(p.angle), ly = Math.cos(p.angle);
  const sq = 22;
  const rows = Math.ceil((TRACK_HALF_WIDTH * 2) / sq);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#111' : '#fff';
      const ox = (c - 1) * sq;
      const oy = -TRACK_HALF_WIDTH + r * sq;
      ctx.save();
      ctx.translate(p.x + Math.cos(p.angle) * ox + lx * oy, p.y + Math.sin(p.angle) * ox + ly * oy);
      ctx.rotate(p.angle);
      ctx.fillRect(-sq / 2, -sq / 2, sq, sq);
      ctx.restore();
    }
  }
  // Gantry: two posts + a beam carrying the race name and a checkered strip.
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = '#1a1d24';
  ctx.fillRect(-16, -TRACK_HALF_WIDTH - 40, 32, 40);
  ctx.fillRect(-16, TRACK_HALF_WIDTH, 32, 40);
  ctx.fillRect(-18, -TRACK_HALF_WIDTH - 40, 36, 26);
  for (let c = 0; c < 8; c++) {
    ctx.fillStyle = c % 2 === 0 ? '#111' : '#fff';
    ctx.fillRect(-18 + c * 4.5, -TRACK_HALF_WIDTH - 18, 4.5, 8);
  }
  ctx.fillStyle = '#ffd23e';
  ctx.font = 'bold 21px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX FOUNDRY', 0, -TRACK_HALF_WIDTH - 27);
  ctx.restore();
}

// ---- Cars -----------------------------------------------------------------

export function renderCars(ctx, cars, effects, camera, view, raceTime, track) {
  const { w, h } = view;
  ctx.save();
  ctx.translate(w / 2 - camera.x * camera.scale, h / 2 - camera.y * camera.scale);
  ctx.scale(camera.scale, camera.scale);
  // Draw far cars first so nearer ones overlap.
  const sorted = [...cars].sort((a, b) => a.y - b.y);
  for (const car of sorted) drawCar(ctx, car, raceTime, track);
  // Particles in world space.
  for (const p of effects.particles) {
    const age = p.life / p.maxLife;
    if (p.kind === 'smoke') {
      // Soft puff: a radial gradient that fades to transparent, so the
      // trail reads as smoke instead of a chain of hard discs.
      const col = p.color === 'dust' ? '205,120,60' : p.color === 'gravel' ? '150,135,110' : '235,235,240';
      const a = 0.38 * (1 - age);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 1.4);
      g.addColorStop(0, `rgba(${col},${a.toFixed(3)})`);
      g.addColorStop(0.6, `rgba(${col},${(a * 0.55).toFixed(3)})`);
      g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * 1.4, 0, Math.PI * 2); ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.fillStyle = `rgba(255,${Math.floor(180 - age * 120)},40,${(1 - age).toFixed(3)})`;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    } else if (p.kind === 'flame') {
      ctx.fillStyle = `rgba(90,180,255,${(0.9 * (1 - age)).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1 - age * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// One car, top-down 2.5D: theme-length drop shadow, headlight cone at night,
// body with a distinct silhouette per class, wheels, wing, brake lights
// with glow, and exhaust flame.
function drawCar(ctx, car, raceTime, track) {
  void raceTime;
  const shadowLen = (track && track.shadowLen) || 0.35;
  const night = !!(track && track.night);
  ctx.save();
  ctx.translate(car.x, car.y);
  // Headlight cone first (under the car): a soft wedge of light ahead.
  // Only the player's car carries one — a cone per car turns into grey fog.
  // A linear gradient fades it out so it reads as light, not a grey slab.
  if (night && car.isPlayer) {
    ctx.save();
    ctx.rotate(car.angle);
    const gx = CAR_LENGTH / 2 - 4;
    const g = ctx.createLinearGradient(gx, 0, gx + 180, 0);
    g.addColorStop(0, 'rgba(255,240,180,0.16)');
    g.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(gx, -7);
    ctx.lineTo(gx + 180, -42);
    ctx.lineTo(gx + 180, 42);
    ctx.lineTo(gx, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  // Shadow: short and sharp at noon, long at dusk (Sunset ~1.6x car length).
  ctx.save();
  ctx.translate(CAR_LENGTH * shadowLen * 0.62, CAR_LENGTH * shadowLen * 0.48);
  ctx.rotate(car.angle);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  roundRect(ctx, -CAR_LENGTH / 2, -CAR_WIDTH / 2, CAR_LENGTH, CAR_WIDTH, 10);
  ctx.fill();
  ctx.restore();
  ctx.rotate(car.angle);
  const L = CAR_LENGTH, W = CAR_WIDTH;
  const body = car.body || 'gt';
  // Wheels (open-wheel cars show them outside the body).
  ctx.fillStyle = '#141414';
  const wheelW = 13, wheelL = 20;
  const wy = body === 'openwheel' ? W / 2 + 3 : W / 2 - 4;
  for (const [wx, wyy] of [[-L / 2 + 11, -wy], [L / 2 - 13, -wy], [-L / 2 + 11, wy], [L / 2 - 13, wy]]) {
    ctx.fillRect(wx - wheelL / 2, wyy - wheelW / 2, wheelL, wheelW);
  }
  // Body silhouette per class — each class reads at a glance.
  ctx.fillStyle = car.color;
  ctx.strokeStyle = car.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (body === 'openwheel') {
    // Slim needle nose, wide exposed wings front and rear.
    ctx.moveTo(L / 2 + 2, 0);
    ctx.lineTo(L / 2 - 10, -6);
    ctx.lineTo(-L / 2 + 16, -8);
    ctx.lineTo(-L / 2, -10);
    ctx.lineTo(-L / 2, 10);
    ctx.lineTo(-L / 2 + 16, 8);
    ctx.lineTo(L / 2 - 10, 6);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    ctx.fillRect(L / 2 - 18, -W / 2 - 1, 10, W + 2); // wide front wing
    ctx.fillRect(-L / 2 - 4, -W / 2 - 1, 8, W + 2); // wide rear wing
  } else if (body === 'proto') {
    // Long teardrop with a tall shark fin.
    ctx.moveTo(L / 2 + 8, 0);
    ctx.quadraticCurveTo(L / 4, -W / 2 + 2, -L / 4, -W / 2 + 4);
    ctx.quadraticCurveTo(-L / 2, -W / 2 + 6, -L / 2, 0);
    ctx.quadraticCurveTo(-L / 2, W / 2 - 6, -L / 4, W / 2 - 4);
    ctx.quadraticCurveTo(L / 4, W / 2 - 2, L / 2 + 8, 0);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    ctx.beginPath();
    ctx.moveTo(-L / 2 + 2, -3); ctx.lineTo(-L / 2 + 30, -3); ctx.lineTo(-L / 2 + 2, -19);
    ctx.closePath(); ctx.fill();
    ctx.fillRect(-L / 2 + 2, -3, 30, 6); // fin base
  } else if (body === 'hatch') {
    // Short boxy hatch, roof scoop and mudflaps.
    roundRect(ctx, -L / 2 + 4, -W / 2 + 2, L - 8, W - 4, 9);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    roundRect(ctx, -6, -W / 2 + 6, 22, W - 12, 4);
    ctx.fill();
    ctx.fillStyle = car.accent;
    ctx.fillRect(-L / 2 + 6, -5, 12, 10); // roof scoop
    ctx.fillStyle = '#141414';
    ctx.fillRect(-L / 2 + 2, -W / 2 - 2, 5, 6); // mudflaps
    ctx.fillRect(-L / 2 + 2, W / 2 - 4, 5, 6);
  } else {
    // GT coupe: wide body, long bonnet, twin stripes, broad rear wing.
    roundRect(ctx, -L / 2, -W / 2 + 2, L, W - 4, 11);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.accent;
    ctx.fillRect(-L / 2 + 6, -8, L - 12, 5);
    ctx.fillRect(-L / 2 + 6, 3, L - 12, 5);
    ctx.fillStyle = car.dark;
    ctx.fillRect(-L / 2 - 2, -W / 2 - 1, 8, W + 2); // broad rear wing
  }
  // Cockpit / canopy.
  ctx.fillStyle = 'rgba(20,24,32,0.92)';
  if (body === 'openwheel') {
    ctx.beginPath();
    ctx.ellipse(2, 0, 9, 6, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    roundRect(ctx, -8, -8, 22, 16, 6);
    ctx.fill();
  }
  // Headlights + brake lights (braking glows red).
  ctx.fillStyle = '#fff6c8';
  ctx.fillRect(L / 2 - 3, -W / 2 + 4, 4, 5);
  ctx.fillRect(L / 2 - 3, W / 2 - 9, 4, 5);
  const braking = car._braking;
  if (braking) {
    ctx.fillStyle = 'rgba(255,42,26,0.35)';
    ctx.beginPath(); ctx.arc(-L / 2, 0, 26, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = braking ? '#ff2a1a' : '#7a1010';
  ctx.fillRect(-L / 2 + 1, -W / 2 + 4, 4, 5);
  ctx.fillRect(-L / 2 + 1, W / 2 - 9, 4, 5);
  // Player marker: a small chevron above the car.
  if (car.isPlayer) {
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath();
    ctx.moveTo(0, -W / 2 - 30);
    ctx.lineTo(-10, -W / 2 - 16);
    ctx.lineTo(10, -W / 2 - 16);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---- Speed lines (screen space, edges only, boost / Vmax only) ------------
// Streaks live only in the outer 15% of the frame and only while boosting
// or at Vmax, so they never read as scratches across the grass.

export function renderSpeedLines(ctx, player, camera, view, boosting) {
  const speed01 = Math.min(1, player.speed / 700);
  if (speed01 < 0.8 && !boosting) return;
  const { w, h } = view;
  const n = Math.floor(6 + speed01 * 18);
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${(0.12 + speed01 * 0.22).toFixed(3)})`;
  ctx.lineWidth = 2;
  const ang = player.angle;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  for (let i = 0; i < n; i++) {
    const s1 = seeded(i * 3 + 1), s2 = seeded(i * 7 + 5);
    let rx = s1 * w, ry = s2 * h;
    // Keep only edge positions: outer 15% of the frame on any side.
    const edge = rx < w * 0.15 || rx > w * 0.85 || ry < h * 0.15 || ry > h * 0.85;
    if (!edge) continue;
    const len = 40 + speed01 * 110;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - dx * len, ry - dy * len);
    ctx.stroke();
  }
  ctx.restore();
}
