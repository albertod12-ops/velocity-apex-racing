// timetrial.js — Time-trial mode for Apex Foundry.
//
// Records the player's position trace once per physics step, keeps the best
// lap per circuit, and replays that lap as a ghost the player can chase.
// Pure data work: no canvas, no audio, no writes into the race session. The
// game only calls these helpers when ?timetrial=1 is in the URL, so normal
// races and every ?shot= capture never touch this code.

export const GHOST_MAX_SAMPLES = 720;
export const SECTOR_COUNT = 3;

function clamp01(v) {
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function makeTimeTrial() {
  return {
    activeTrack: null,
    lapStartMs: 0,
    liveTrace: [],
    bestByTrack: new Map(),
    lapsRun: 0,
  };
}

// Open a fresh lap on a circuit. A trace from an abandoned lap is dropped.
export function startLap(tt, trackKey, nowMs) {
  tt.activeTrack = trackKey;
  tt.lapStartMs = nowMs;
  tt.liveTrace = [];
}

// Append one position sample. Samples are stored relative to the lap start
// so a ghost replay lines up with the player's clock, not the wall clock.
// Samples closer than ~16 ms apart are skipped to bound the trace size.
export function noteSample(tt, nowMs, x, y, speed, progress) {
  if (tt.activeTrack === null) return;
  const rel = nowMs - tt.lapStartMs;
  if (rel < 0) return;
  const last = tt.liveTrace[tt.liveTrace.length - 1];
  if (last && rel - last.ms < 16) return;
  tt.liveTrace.push({ ms: rel, x, y, speed, progress });
}

// Close the running lap. Returns null when no lap is open. When the lap
// beats the stored best for its circuit the trace is kept as the ghost.
export function closeLap(tt, nowMs) {
  if (tt.activeTrack === null) return null;
  const lapMs = nowMs - tt.lapStartMs;
  const key = tt.activeTrack;
  tt.lapsRun += 1;
  const prev = tt.bestByTrack.get(key);
  const improved = !prev || lapMs < prev.ms;
  if (improved) {
    tt.bestByTrack.set(key, { ms: lapMs, trace: thinTrace(tt.liveTrace, GHOST_MAX_SAMPLES) });
  }
  const gapMs = prev ? lapMs - prev.ms : 0;
  tt.activeTrack = null;
  tt.liveTrace = [];
  return { ms: lapMs, improved, gapMs };
}

// Best lap time for a circuit, in milliseconds, or null when none exists.
export function bestMs(tt, trackKey) {
  const best = tt.bestByTrack.get(trackKey);
  return best ? best.ms : null;
}

// The stored ghost trace for a circuit, or null.
export function bestTrace(tt, trackKey) {
  const best = tt.bestByTrack.get(trackKey);
  return best ? best.trace : null;
}

// Interpolated ghost pose at a moment inside the ghost lap. Returns null
// for an empty trace; past the end of the trace it reports the final pose
// with ended set so the caller can fade the ghost out.
export function ghostPose(trace, ms) {
  if (!trace || trace.length === 0) return null;
  const first = trace[0];
  if (ms <= first.ms) {
    return { x: first.x, y: first.y, speed: first.speed, progress: first.progress, ended: false };
  }
  const last = trace[trace.length - 1];
  if (ms >= last.ms) {
    return { x: last.x, y: last.y, speed: last.speed, progress: last.progress, ended: true };
  }
  let lo = 0;
  let hi = trace.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trace[mid].ms <= ms) lo = mid;
    else hi = mid;
  }
  const a = trace[lo];
  const b = trace[hi];
  const t = clamp01((ms - a.ms) / (b.ms - a.ms || 1));
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    speed: lerp(a.speed, b.speed, t),
    progress: lerp(a.progress, b.progress, t),
    ended: false,
  };
}

// The moment (ms into the lap) the ghost first reached a given lap progress.
// Progress is monotonic along a lap, so a binary search finds it. Returns
// null when the trace never reaches that progress.
export function ghostTimeAtProgress(trace, progress) {
  if (!trace || trace.length === 0) return null;
  if (progress <= trace[0].progress) return trace[0].ms;
  const last = trace[trace.length - 1];
  if (progress > last.progress) return null;
  let lo = 0;
  let hi = trace.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trace[mid].progress <= progress) lo = mid;
    else hi = mid;
  }
  const a = trace[lo];
  const b = trace[hi];
  const t = clamp01((progress - a.progress) / (b.progress - a.progress || 1));
  return lerp(a.ms, b.ms, t);
}

// Live time gap against the ghost: how far the current lap is ahead
// (negative ms) or behind (positive ms) the best lap at the same point on
// the circuit. Null when no ghost exists for the active circuit.
export function ghostGap(tt, nowMs, progress) {
  if (tt.activeTrack === null) return null;
  const best = tt.bestByTrack.get(tt.activeTrack);
  if (!best) return null;
  const ghostMs = ghostTimeAtProgress(best.trace, progress);
  if (ghostMs === null) return null;
  return (nowMs - tt.lapStartMs) - ghostMs;
}

// Cumulative split times of a ghost lap: one mark per sector plus the total.
// A short trace yields fewer marks; the total is always the last mark.
export function sectorMarks(trace) {
  if (!trace || trace.length === 0) return [];
  const total = trace[trace.length - 1].ms;
  const marks = [];
  for (let s = 1; s <= SECTOR_COUNT; s++) {
    const cut = (total * s) / SECTOR_COUNT;
    let mark = total;
    for (let i = 0; i < trace.length; i++) {
      if (trace[i].ms >= cut) { mark = trace[i].ms; break; }
    }
    marks.push(mark);
  }
  return marks;
}

// Gap in one sector: current sector time minus the ghost's sector time.
// Negative means the player is up in that sector. Null without a ghost.
export function sectorGap(tt, nowMs, sectorIndex) {
  if (tt.activeTrack === null) return null;
  const best = tt.bestByTrack.get(tt.activeTrack);
  if (!best) return null;
  const marks = sectorMarks(best.trace);
  if (sectorIndex < 0 || sectorIndex >= marks.length) return null;
  const start = sectorIndex === 0 ? 0 : marks[sectorIndex - 1];
  const elapsed = nowMs - tt.lapStartMs;
  if (elapsed <= start) return 0;
  return (elapsed - start) - (marks[sectorIndex] - start);
}

// Evenly downsample a trace to at most `cap` samples. First and last
// samples are always kept so the ghost still starts and ends on the line.
export function thinTrace(trace, cap) {
  if (trace.length <= cap) return trace.slice();
  const out = [];
  const step = (trace.length - 1) / (cap - 1);
  for (let i = 0; i < cap; i++) {
    out.push(trace[Math.round(i * step)]);
  }
  return out;
}

// Total laps closed across all circuits in this session.
export function lapTotal(tt) {
  return tt.lapsRun;
}

// Forget the stored best for one circuit (for example after a track edit).
export function wipeTrack(tt, trackKey) {
  tt.bestByTrack.delete(trackKey);
}

// One-line human summary of the stored best for a circuit.
export function describeBest(tt, trackKey) {
  const best = tt.bestByTrack.get(trackKey);
  if (!best) return 'No best lap yet on ' + trackKey;
  const seconds = (best.ms / 1000).toFixed(2);
  return 'Best on ' + trackKey + ': ' + seconds + 's (' + best.trace.length + ' ghost samples)';
}
