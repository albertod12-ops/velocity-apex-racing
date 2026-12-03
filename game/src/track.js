// track.js — Track definitions and spline geometry for Velocity Apex.
//
// A track is a closed Catmull-Rom spline through control points. The spline is
// sampled into a dense polyline once; every lookup (position, tangent, width,
// nearest-point / lap progress) works on that polyline, so the race logic and
// the renderer share one source of truth about where the road is.

export const TRACK_HALF_WIDTH = 132; // half of the asphalt width, world units
export const SHOULDER = 46; // drivable runoff beyond the asphalt edge

// Catmull-Rom interpolation of four control points at t in [0, 1].
export function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

// Sample a closed control-point loop into a dense polyline.
export function sampleLoop(points, perSegment = 24) {
  const n = points.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let j = 0; j < perSegment; j++) out.push(catmullRom(p0, p1, p2, p3, j / perSegment));
  }
  return out;
}

// Build the runtime geometry for one track definition.
export function buildTrack(def) {
  const pts = sampleLoop(def.points, 28);
  const count = pts.length;
  const cum = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % count];
    cum[i + 1] = cum[i] + Math.hypot(b.x - a.x, b.y - a.y);
  }
  const length = cum[count];
  // Curvature at each sample, for AI braking and for the racing-line offset.
  const curve = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const a = pts[(i - 2 + count) % count];
    const b = pts[(i + 2) % count];
    const h1 = Math.atan2(pts[(i + 1) % count].y - pts[i].y, pts[(i + 1) % count].x - pts[i].x);
    const h0 = Math.atan2(pts[i].y - pts[(i - 1 + count) % count].y, pts[i].x - pts[(i - 1 + count) % count].x);
    let d = h1 - h0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    curve[i] = d / Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
  }
  // Bounding box, for the minimap and the camera.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    ...def,
    points: pts,
    count,
    cum,
    length,
    curve,
    bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY },
    halfWidth: TRACK_HALF_WIDTH,
  };
}

// Point + heading at arc distance s (wraps around the loop).
export function pointAt(track, s) {
  const L = track.length;
  s = ((s % L) + L) % L;
  // Binary search the segment.
  let lo = 0, hi = track.count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track.cum[mid + 1] < s) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.min(lo, track.count - 1);
  const segLen = track.cum[i + 1] - track.cum[i] || 1;
  const t = (s - track.cum[i]) / segLen;
  const a = track.points[i];
  const b = track.points[(i + 1) % track.count];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
    index: i,
    curvature: track.curve[i],
  };
}

// Nearest sample to (x, y); searches coarsely then refines. Returns arc distance
// and signed lateral offset (positive = left of travel direction).
export function nearestOnTrack(track, x, y, hintS = 0) {
  const L = track.length;
  const coarse = 48;
  let best = 0, bestD = Infinity;
  const start = Math.floor((hintS / L) * coarse);
  for (let k = 0; k < coarse; k++) {
    const i = ((start + k) % coarse) * Math.floor(track.count / coarse);
    const p = track.points[i % track.count];
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) { bestD = d; best = i % track.count; }
  }
  // Refine around the coarse winner.
  const span = Math.floor(track.count / coarse) + 2;
  for (let k = -span; k <= span; k++) {
    const i = (best + k + track.count) % track.count;
    const p = track.points[i];
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  const p = track.points[best];
  const q = track.points[(best + 1) % track.count];
  const ang = Math.atan2(q.y - p.y, q.x - p.x);
  const dx = x - p.x, dy = y - p.y;
  const lateral = -dx * Math.sin(ang) + dy * Math.cos(ang);
  return { s: track.cum[best], dist: Math.sqrt(bestD), lateral, angle: ang, index: best };
}

// Target speed (world units/s) for a corner of this curvature: tighter bends
// force earlier, harder braking — the heart of criterion 2.
export function cornerSpeed(curvature, topSpeed) {
  const k = Math.abs(curvature);
  if (k < 0.00012) return topSpeed;
  return Math.max(topSpeed * 0.34, Math.min(topSpeed, 620 / (k * 900 + 0.55)));
}

// Index of the tightest REAL corner: the sharpest bend whose point lies
// more than 300 units from the start line. On the Foundry figure-eight the
// raw curvature peak sits at the crossing, 150 units from the start —
// staging a drift shot there puts the checkered line in the frame. The
// hairpin (a loop end, ~870 units out) is the corner that reads.
export function hairpinIndex(track) {
  const p0 = track.points[0];
  let best = 0, bestK = 0;
  for (let i = 0; i < track.count; i++) {
    const p = track.points[i];
    if (Math.hypot(p.x - p0.x, p.y - p0.y) < 300) continue;
    if (Math.abs(track.curve[i]) > bestK) { bestK = Math.abs(track.curve[i]); best = i; }
  }
  return best;
}

export const TRACKS = [
  {
    id: 'harbor',
    name: 'HARBOR LOOP',
    tag: 'Technical · 3.9 km',
    description: 'Hairpin, esses, long straight.',
    sky: '#8fc3e8',
    theme: 'harbor',
    ground: '#45a24e',
    groundDark: '#37853f',
    sand: '#c9b078',
    water: '#1f9db4',
    shadowLen: 0.35,
    points: [
      { x: -1500, y: 300 }, { x: -900, y: 620 }, { x: -200, y: 700 }, { x: 500, y: 560 },
      { x: 1100, y: 640 }, { x: 1650, y: 300 }, { x: 1750, y: -350 }, { x: 1300, y: -700 },
      { x: 700, y: -620 }, { x: 250, y: -900 }, { x: -350, y: -820 }, { x: -900, y: -950 },
      { x: -1500, y: -700 }, { x: -1850, y: -200 },
    ],
  },
  {
    id: 'sunset',
    name: 'SUNSET OVAL',
    tag: 'High speed · 3.2 km',
    description: 'Fast sweepers, one late kink.',
    sky: '#f2a35e',
    theme: 'sunset',
    ground: '#c07a3e',
    groundDark: '#a8642f',
    sand: '#d9b48a',
    shadowLen: 1.6,
    points: [
      { x: -1600, y: -100 }, { x: -1200, y: 550 }, { x: -300, y: 750 }, { x: 800, y: 700 },
      { x: 1600, y: 400 }, { x: 1750, y: -150 }, { x: 1200, y: -650 }, { x: 300, y: -700 },
      { x: -500, y: -750 }, { x: -1300, y: -650 },
    ],
  },
  {
    id: 'foundry',
    name: 'FOUNDRY EIGHT',
    tag: 'Twilight · 3.6 km',
    description: 'Figure-eight, steel overpass.',
    sky: '#2c3a5e',
    theme: 'foundry',
    ground: '#22252b',
    groundDark: '#191c21',
    sand: '#6b6250',
    shadowLen: 0.5,
    night: true,
    points: [
      { x: -200, y: 0 }, { x: -900, y: 550 }, { x: -1500, y: 350 }, { x: -1400, y: -350 },
      { x: -800, y: -650 }, { x: -200, y: -150 }, { x: 400, y: -700 }, { x: 1200, y: -750 },
      { x: 1650, y: -250 }, { x: 1300, y: 350 }, { x: 700, y: 650 }, { x: 200, y: 250 },
    ],
  },
];
