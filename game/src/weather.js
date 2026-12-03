// weather.js — Dynamic rain for Apex Foundry.
//
// A seeded rain layer: slanted drops blown sideways by the wind plus the
// little ring splashes where they land. The layer is inert until setRain is
// called and only ever draws when the game asks it to (?weather=1), so a dry
// race or a ?shot= capture never sees a drop. No canvas is created here;
// the caller passes its own 2d context and its own viewport size.

export const RAIN_MAX_DROPS = 180;
export const RAIN_MAX_SPLASHES = 90;

function makeStream(seed) {
  return { v: (seed >>> 0) || 0x2545f491 };
}

// SplitMix32: small, fast, and fully seeded — no unseeded randomness
// anywhere, so a rainy race replays exactly the same drops per seed.
function next01(stream) {
  stream.v = (stream.v + 0x9e3779b9) >>> 0;
  let z = stream.v;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  z = z ^ (z >>> 15);
  return (z >>> 0) / 4294967296;
}

export function makeWeather(seed, w, h) {
  return {
    width: w,
    height: h,
    strength: 0,
    windDeg: 0,
    windX: 0,
    drops: [],
    splashes: [],
    rng: makeStream(seed),
  };
}

function spawnDrop(wx, fromTop) {
  const r = wx.rng;
  return {
    x: next01(r) * (wx.width + 120) - 60,
    y: fromTop ? -20 - next01(r) * 40 : next01(r) * wx.height,
    len: 14 + next01(r) * 16,
    speed: 620 + next01(r) * 420,
    drift: (next01(r) - 0.5) * 30,
  };
}

// Arm the rain. strength 0..1 sets how many drops fall; windDeg tilts them
// sideways (positive blows drops toward +x). Returns the live drop count.
export function setRain(wx, strength, windDeg) {
  wx.strength = strength < 0 ? 0 : strength > 1 ? 1 : strength;
  wx.windDeg = windDeg;
  wx.windX = Math.sin((windDeg * Math.PI) / 180);
  const target = Math.round(wx.strength * RAIN_MAX_DROPS);
  while (wx.drops.length < target) wx.drops.push(spawnDrop(wx, false));
  while (wx.drops.length > target) wx.drops.pop();
  return wx.drops.length;
}

// Advance drops and splashes by dt seconds. A drop that hits the bottom
// edge becomes a short-lived splash ring and respawns above the screen.
export function updateWeather(wx, dt) {
  const step = dt > 0.05 ? 0.05 : dt;
  for (const d of wx.drops) {
    d.y += d.speed * step;
    d.x += (wx.windX * d.speed * 0.55 + d.drift) * step;
    if (d.y > wx.height - 4) {
      if (wx.splashes.length < RAIN_MAX_SPLASHES) {
        wx.splashes.push({ x: d.x, y: wx.height - 4, age: 0, life: 0.22 + next01(wx.rng) * 0.2 });
      }
      d.y = -20 - next01(wx.rng) * 40;
      d.x = next01(wx.rng) * (wx.width + 120) - 60;
    }
    if (d.x > wx.width + 60) d.x = -60;
    if (d.x < -60) d.x = wx.width + 60;
  }
  for (let i = wx.splashes.length - 1; i >= 0; i--) {
    wx.splashes[i].age += step;
    if (wx.splashes[i].age >= wx.splashes[i].life) wx.splashes.splice(i, 1);
  }
}

// Draw drops as thin slanted lines and splashes as small flat rings, in
// screen space (the caller's world transform is saved and restored).
export function drawWeather(ctx, wx) {
  if (wx.drops.length === 0 && wx.splashes.length === 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(174, 194, 224, 0.42)';
  ctx.beginPath();
  for (const d of wx.drops) {
    const slant = wx.windX * d.len * 0.9;
    ctx.moveTo(d.x, d.y);
    ctx.lineTo(d.x - slant, d.y + d.len);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(174, 194, 224, 0.30)';
  ctx.beginPath();
  for (const s of wx.splashes) {
    const grow = s.age / s.life;
    const r = 2 + grow * 7;
    ctx.ellipse(s.x, s.y, r, r * 0.32, 0, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

// Stop the rain and clear every drop and splash immediately.
export function calmWeather(wx) {
  wx.strength = 0;
  wx.drops.length = 0;
  wx.splashes.length = 0;
}

// Live drop count (0 when the rain is off).
export function dropCount(wx) {
  return wx.drops.length;
}

// Live splash-ring count.
export function splashCount(wx) {
  return wx.splashes.length;
}

// One-line human summary of the current weather.
export function weatherSummary(wx) {
  return 'Rain ' + Math.round(wx.strength * 100) + '% wind ' + wx.windDeg + 'deg — ' +
    wx.drops.length + ' drops, ' + wx.splashes.length + ' splashes';
}
