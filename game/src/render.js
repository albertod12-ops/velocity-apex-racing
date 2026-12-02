// render.js — Canvas rendering for Apex Foundry: the world, the cars, and
// every effect that makes speed readable in a still frame (skid marks baked
// onto an offscreen track canvas, drift smoke, scrape sparks, speed lines,
// brake lights, exhaust flames, and a look-ahead camera that zooms out as
// the player goes faster).

import { pointAt, TRACK_HALF_WIDTH } from './track.js';
import { CAR_LENGTH, CAR_WIDTH } from './car.js';

export function createCamera() {
  return { x: 0, y: 0, scale: 0.55, lookX: 0, lookY: 0 };
}

export function updateCamera(camera, player, canvasW, canvasH, dt) {
  const speed01 = Math.min(1, player.speed / 700);
  const targetScale = 0.62 - speed01 * 0.14;
  camera.scale += (targetScale - camera.scale) * Math.min(1, dt * 2.5);
  const look = 130 + player.speed * 0.35;
  const tx = player.x + Math.cos(player.angle) * look;
  const ty = player.y + Math.sin(player.angle) * look;
  camera.lookX += (tx - camera.lookX) * Math.min(1, dt * 4);
  camera.lookY += (ty - camera.lookY) * Math.min(1, dt * 4);
  camera.x = camera.lookX;
  camera.y = camera.lookY;
}

// ---- Effects layer: particles + persistent skid marks -----------------------

export function createEffects() {
  return {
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

export function addSkid(effects, x, y, angle) {
  if (!effects.skidCtx || effects.marks > 9000) return;
  const ctx = effects.skidCtx;
  ctx.save();
  ctx.translate(x - effects.skidOx, y - effects.skidOy);
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(12,12,16,0.55)';
  ctx.fillRect(-16, -11, 32, 5);
  ctx.fillRect(-16, 6, 32, 5);
  ctx.restore();
  effects.marks += 2;
}

export function spawnSmoke(effects, x, y, n = 1) {
  for (let i = 0; i < n; i++) {
    effects.particles.push({
      x: x + (Math.random() - 0.5) * 20, y: y + (Math.random() - 0.5) * 20,
      vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30 - 12,
      life: 0, maxLife: 0.7 + Math.random() * 0.5,
      size: 14 + Math.random() * 14, color: 'smoke', kind: 'smoke',
    });
  }
}

export function spawnSparks(effects, x, y, n = 8) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 120 + Math.random() * 260;
    effects.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0, maxLife: 0.25 + Math.random() * 0.25,
      size: 2 + Math.random() * 2.5, color: 'spark', kind: 'spark',
    });
  }
}

export function spawnFlame(effects, x, y, angle) {
  effects.particles.push({
    x, y, vx: -Math.cos(angle) * 90, vy: -Math.sin(angle) * 90,
    life: 0, maxLife: 0.16, size: 7 + Math.random() * 5, color: 'flame', kind: 'flame',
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
    if (p.kind === 'smoke') { p.size += 26 * dt; p.vx *= 0.98; p.vy *= 0.98; }
    if (p.kind === 'spark') { p.vy += 300 * dt; }
  }
  if (ps.length > 500) ps.splice(0, ps.length - 500);
}

// ---- World rendering ------------------------------------------------------

function drawTrackPath(ctx, track, halfWidth) {
  ctx.beginPath();
  const pts = track.points;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

export function renderWorld(ctx, track, effects, camera, view) {
  const { w, h } = view;
  ctx.save();
  // Top-down view: the whole screen is ground. Fill with grass first so no
  // sky ever shows through at the edge of the world.
  ctx.fillStyle = track.night ? '#1d3a2a' : track.grass;
  ctx.fillRect(0, 0, w, h);

  // Ground: grass with mow stripes, in world space.
  const b = track.bounds;
  const pad = 600;
  ctx.save();
  ctx.translate(w / 2 - camera.x * camera.scale, h / 2 - camera.y * camera.scale);
  ctx.scale(camera.scale, camera.scale);
  ctx.fillStyle = track.grass;
  ctx.fillRect(b.minX - pad, b.minY - pad, b.w + pad * 2, b.h + pad * 2);
  ctx.fillStyle = track.grassDark;
  const stripe = 260;
  for (let x = b.minX - pad; x < b.maxX + pad; x += stripe * 2) {
    ctx.fillRect(x, b.minY - pad, stripe, b.h + pad * 2);
  }
  // Decor: trees, containers, grandstands — seeded, deterministic.
  drawDecor(ctx, track);
  // Runoff sand/gravel ring, then asphalt.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  drawTrackPath(ctx, track, TRACK_HALF_WIDTH);
  ctx.strokeStyle = track.sand;
  ctx.lineWidth = (TRACK_HALF_WIDTH + 46) * 2;
  ctx.stroke();
  ctx.strokeStyle = '#2b2e36';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2;
  ctx.stroke();
  // Asphalt texture: centre dashes + edge lines.
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 4;
  ctx.setLineDash([46, 54]);
  drawTrackPath(ctx, track, TRACK_HALF_WIDTH);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = TRACK_HALF_WIDTH * 2;
  drawTrackPath(ctx, track, TRACK_HALF_WIDTH);
  ctx.stroke();
  ctx.strokeStyle = '#2b2e36';
  ctx.lineWidth = (TRACK_HALF_WIDTH - 5) * 2;
  ctx.stroke();
  // Kerbs: red/white blocks on the outside of the two tightest corners.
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

function drawDecor(ctx, track) {
  const b = track.bounds;
  // Trees scattered outside the road (skip if too close to the centreline).
  for (let i = 0; i < 260; i++) {
    const x = b.minX - 300 + seeded(i) * (b.w + 600);
    const y = b.minY - 300 + seeded(i + 500) * (b.h + 600);
    // Cheap distance check against a few spline samples.
    let near = false;
    for (let k = 0; k < track.count; k += 8) {
      const p = track.points[k];
      if (Math.abs(p.x - x) < 260 && Math.abs(p.y - y) < 260) { near = true; break; }
    }
    if (near) continue;
    const r = 26 + seeded(i + 900) * 22;
    ctx.fillStyle = track.night ? '#1d4a2c' : '#2c7a35';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.arc(x + r * 0.25, y + r * 0.3, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  // Harbour containers / foundry crates near the start straight.
  const p0 = pointAt(track, track.length * 0.02);
  for (let i = 0; i < 10; i++) {
    const cols = ['#d84a35', '#2e7fc2', '#e8a13a', '#3aa655'];
    ctx.fillStyle = cols[i % 4];
    const a = p0.angle + Math.PI / 2;
    const ox = Math.cos(a) * (TRACK_HALF_WIDTH + 190 + (i % 3) * 90);
    const oy = Math.sin(a) * (TRACK_HALF_WIDTH + 190 + (i % 3) * 90);
    ctx.save();
    ctx.translate(p0.x + ox + i * 40, p0.y + oy + (i % 2) * 120);
    ctx.rotate(p0.angle);
    ctx.fillRect(-70, -30, 140, 60);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(-70, -30, 140, 10);
    ctx.restore();
  }
}

function drawKerbs(ctx, track) {
  // Two tightest curvature peaks get kerb blocks on the outside edge.
  const peaks = [];
  for (let i = 0; i < track.count; i++) peaks.push([Math.abs(track.curve[i]), i]);
  peaks.sort((a, b) => b[0] - a[0]);
  const chosen = [];
  for (const [, idx] of peaks) {
    if (chosen.every((c) => Math.abs(c - idx) > 60 && Math.abs(c - idx) < track.count - 60)) chosen.push(idx);
    if (chosen.length >= 2) break;
  }
  for (const idx of chosen) {
    for (let k = -14; k <= 14; k++) {
      const i = (idx + k + track.count) % track.count;
      const p = track.points[i];
      const q = track.points[(i + 1) % track.count];
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      const lx = -Math.sin(ang), ly = Math.cos(ang);
      const side = track.curve[i] >= 0 ? 1 : -1;
      ctx.fillStyle = (k % 2 === 0) ? '#d8232a' : '#f4f4f4';
      ctx.save();
      ctx.translate(p.x + lx * side * (TRACK_HALF_WIDTH + 8), p.y + ly * side * (TRACK_HALF_WIDTH + 8));
      ctx.rotate(ang);
      ctx.fillRect(-14, -14, 28, 28);
      ctx.restore();
    }
  }
}

function drawBrakeBoards(ctx, track) {
  // Find the single tightest corner; put 100m and 50m boards on its approach.
  let best = 0, bestK = 0;
  for (let i = 0; i < track.count; i++) {
    if (Math.abs(track.curve[i]) > bestK) { bestK = Math.abs(track.curve[i]); best = i; }
  }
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
  // Gantry: two posts + beam with the race name, drawn across the line.
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = '#1a1d24';
  ctx.fillRect(-14, -TRACK_HALF_WIDTH - 34, 28, 34);
  ctx.fillRect(-14, TRACK_HALF_WIDTH, 28, 34);
  ctx.fillRect(-16, -TRACK_HALF_WIDTH - 34, 32, 22);
  ctx.fillStyle = '#ffd23e';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX FOUNDRY', 0, -TRACK_HALF_WIDTH - 23);
  ctx.restore();
}

// ---- Cars -----------------------------------------------------------------

export function renderCars(ctx, cars, effects, camera, view, raceTime) {
  const { w, h } = view;
  ctx.save();
  ctx.translate(w / 2 - camera.x * camera.scale, h / 2 - camera.y * camera.scale);
  ctx.scale(camera.scale, camera.scale);
  // Draw far cars first so nearer ones overlap.
  const sorted = [...cars].sort((a, b) => a.y - b.y);
  for (const car of sorted) drawCar(ctx, car, raceTime);
  // Particles in world space.
  for (const p of effects.particles) {
    const age = p.life / p.maxLife;
    if (p.kind === 'smoke') {
      ctx.fillStyle = `rgba(235,235,240,${(0.55 * (1 - age)).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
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

// One car, top-down 2.5D: drop shadow, body with a distinct silhouette per
// class, wheels, wing, brake lights and exhaust flame.
function drawCar(ctx, car, raceTime) {
  ctx.save();
  ctx.translate(car.x, car.y);
  // Shadow (offset down-right, soft).
  ctx.save();
  ctx.translate(7, 9);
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
  const wheelW = 12, wheelL = 18;
  const wy = body === 'openwheel' ? W / 2 + 2 : W / 2 - 4;
  for (const [wx, wyy] of [[-L / 2 + 10, -wy], [L / 2 - 12, -wy], [-L / 2 + 10, wy], [L / 2 - 12, wy]]) {
    ctx.fillRect(wx - wheelL / 2, wyy - wheelW / 2, wheelL, wheelW);
  }
  // Body silhouette per class.
  ctx.fillStyle = car.color;
  ctx.strokeStyle = car.dark;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (body === 'openwheel') {
    // Narrow nose, wide wings front and rear.
    ctx.moveTo(L / 2, 0);
    ctx.lineTo(L / 2 - 12, -7);
    ctx.lineTo(-L / 2 + 14, -9);
    ctx.lineTo(-L / 2, -11);
    ctx.lineTo(-L / 2, 11);
    ctx.lineTo(-L / 2 + 14, 9);
    ctx.lineTo(L / 2 - 12, 7);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    ctx.fillRect(L / 2 - 16, -W / 2 + 2, 10, W - 4); // front wing
    ctx.fillRect(-L / 2 - 2, -W / 2 + 2, 8, W - 4); // rear wing
  } else if (body === 'proto') {
    // Long teardrop with a shark fin.
    ctx.moveTo(L / 2 + 6, 0);
    ctx.quadraticCurveTo(L / 4, -W / 2 + 2, -L / 4, -W / 2 + 4);
    ctx.quadraticCurveTo(-L / 2, -W / 2 + 6, -L / 2, 0);
    ctx.quadraticCurveTo(-L / 2, W / 2 - 6, -L / 4, W / 2 - 4);
    ctx.quadraticCurveTo(L / 4, W / 2 - 2, L / 2 + 6, 0);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    ctx.fillRect(-L / 2 + 2, -3, 26, 6); // shark fin base
    ctx.beginPath();
    ctx.moveTo(-L / 2 + 4, -3); ctx.lineTo(-L / 2 + 26, -3); ctx.lineTo(-L / 2 + 4, -14);
    ctx.closePath(); ctx.fill();
  } else if (body === 'hatch') {
    // Short boxy hatch with a roof scoop.
    roundRect(ctx, -L / 2 + 4, -W / 2 + 2, L - 8, W - 4, 9);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.dark;
    roundRect(ctx, -6, -W / 2 + 6, 22, W - 12, 4);
    ctx.fill();
    ctx.fillStyle = car.accent;
    ctx.fillRect(-L / 2 + 8, -4, 10, 8); // roof scoop
  } else {
    // GT coupe: wide body, long bonnet, twin stripes.
    roundRect(ctx, -L / 2, -W / 2 + 2, L, W - 4, 11);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = car.accent;
    ctx.fillRect(-L / 2 + 6, -7, L - 12, 5);
    ctx.fillRect(-L / 2 + 6, 2, L - 12, 5);
    ctx.fillStyle = car.dark;
    ctx.fillRect(-L / 2 + 2, -W / 2 + 2, 6, W - 4); // rear wing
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
  // Headlights + brake lights.
  ctx.fillStyle = '#fff6c8';
  ctx.fillRect(L / 2 - 3, -W / 2 + 4, 4, 5);
  ctx.fillRect(L / 2 - 3, W / 2 - 9, 4, 5);
  const braking = car._braking;
  ctx.fillStyle = braking ? '#ff2a1a' : '#7a1010';
  ctx.fillRect(-L / 2 + 1, -W / 2 + 4, 4, 5);
  ctx.fillRect(-L / 2 + 1, W / 2 - 9, 4, 5);
  // Player marker: a small chevron above the car.
  if (car.isPlayer) {
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath();
    ctx.moveTo(0, -W / 2 - 26);
    ctx.lineTo(-9, -W / 2 - 14);
    ctx.lineTo(9, -W / 2 - 14);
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

// ---- Speed lines (screen space, only when fast) ---------------------------

export function renderSpeedLines(ctx, player, camera, view) {
  const speed01 = Math.min(1, player.speed / 700);
  if (speed01 < 0.45) return;
  const { w, h } = view;
  const n = Math.floor((speed01 - 0.45) * 26);
  ctx.save();
  ctx.strokeStyle = `rgba(255,255,255,${(0.10 + speed01 * 0.22).toFixed(3)})`;
  ctx.lineWidth = 2;
  const ang = player.angle;
  for (let i = 0; i < n; i++) {
    const seed = i * 137.5;
    const rx = ((seed * 7.3) % 1) * w;
    const ry = ((seed * 3.1) % 1) * h;
    const len = 30 + speed01 * 90;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - dx * len, ry - dy * len);
    ctx.stroke();
  }
  ctx.restore();
}
