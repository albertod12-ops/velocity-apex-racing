// championship.js — Three-round championship standings for Apex Foundry.
//
// Points per finishing place, accumulated standings for the six-car field,
// and the tie-break chain (wins, then podiums, then best lap). Pure
// arithmetic over plain objects; nothing here draws, plays audio, or mutates
// the race session. Only active when ?champ=1 is in the URL.

export const CHAMP_POINTS = [25, 18, 15, 12, 10, 8];
export const CHAMP_ROUNDS = 3;

export function makeChampionship(driverNames, circuitKeys) {
  if (!Array.isArray(driverNames) || driverNames.length === 0) {
    throw new Error('championship needs at least one driver');
  }
  const seen = new Set();
  for (const name of driverNames) {
    if (seen.has(name)) throw new Error('duplicate driver: ' + name);
    seen.add(name);
  }
  const rows = {};
  for (const name of driverNames) {
    rows[name] = { name, points: 0, wins: 0, podiums: 0, bestLapMs: null, finishes: [] };
  }
  return {
    drivers: driverNames.slice(),
    circuits: circuitKeys.slice(0, CHAMP_ROUNDS),
    rows,
    roundIndex: 0,
    done: false,
  };
}

// Points for a finishing place (1-based). Places past the table score 0.
export function pointsForPlace(place) {
  if (place < 1) return 0;
  return CHAMP_POINTS[place - 1] || 0;
}

// Label for the next round to run, or a completion note when all are done.
export function roundLabel(champ) {
  if (champ.roundIndex >= champ.circuits.length) return 'Championship complete';
  return 'Round ' + (champ.roundIndex + 1) + '/' + champ.circuits.length + ' — ' + champ.circuits[champ.roundIndex];
}

// Apply one finished race. finishOrder lists driver names first to last.
// bestLapMsByName maps names to their fastest lap in ms (may be null).
// Returns a per-round summary, or null when the championship is over.
export function recordRound(champ, finishOrder, bestLapMsByName) {
  if (champ.done) return null;
  const awarded = {};
  finishOrder.forEach((name, idx) => {
    const row = champ.rows[name];
    if (!row) return;
    const pts = pointsForPlace(idx + 1);
    row.points += pts;
    row.finishes.push(idx + 1);
    if (idx === 0) row.wins += 1;
    if (idx < 3) row.podiums += 1;
    awarded[name] = pts;
    const lap = bestLapMsByName ? bestLapMsByName[name] : null;
    if (typeof lap === 'number' && lap > 0 && (row.bestLapMs === null || lap < row.bestLapMs)) {
      row.bestLapMs = lap;
    }
  });
  const round = champ.roundIndex + 1;
  champ.roundIndex += 1;
  if (champ.roundIndex >= champ.circuits.length) champ.done = true;
  return { round, order: finishOrder.slice(), pointsAwarded: awarded };
}

// Standings order: points, then wins, then podiums, then fastest best lap.
// A driver with no recorded lap sorts behind one with a lap on equal points.
function compareRows(a, b) {
  if (b.points !== a.points) return b.points - a.points;
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (b.podiums !== a.podiums) return b.podiums - a.podiums;
  if (a.bestLapMs === null && b.bestLapMs === null) return 0;
  if (a.bestLapMs === null) return 1;
  if (b.bestLapMs === null) return -1;
  return a.bestLapMs - b.bestLapMs;
}

// Sorted standings rows (a fresh array; the stored rows are untouched).
export function table(champ) {
  return champ.drivers.map((name) => champ.rows[name]).sort(compareRows);
}

// Current leader plus the gap back to second place.
export function leader(champ) {
  const rows = table(champ);
  if (rows.length === 0) return null;
  const top = rows[0];
  const gap = rows.length > 1 ? top.points - rows[1].points : 0;
  return { name: top.name, points: top.points, gap };
}

// Points a driver trails the leader by, or null for an unknown driver.
export function gapBehind(champ, name) {
  const top = leader(champ);
  const row = champ.rows[name];
  if (!top || !row) return null;
  return top.points - row.points;
}

// Rounds still to run.
export function roundsLeft(champ) {
  return Math.max(0, champ.circuits.length - champ.roundIndex);
}

// True when the leader can no longer be caught: even a clean sweep of the
// remaining rounds (top points each) cannot close the gap to second.
export function titleDecided(champ) {
  const rows = table(champ);
  if (rows.length < 2) return champ.done;
  const maxCatchUp = roundsLeft(champ) * CHAMP_POINTS[0];
  return rows[0].points - rows[1].points > maxCatchUp;
}

// Champion's name once all rounds are run, otherwise null.
export function champion(champ) {
  if (!champ.done) return null;
  const top = leader(champ);
  return top ? top.name : null;
}

// Reset every row and the round counter, keeping the driver list.
export function wipeChampionship(champ) {
  for (const name of champ.drivers) {
    const row = champ.rows[name];
    row.points = 0;
    row.wins = 0;
    row.podiums = 0;
    row.bestLapMs = null;
    row.finishes = [];
  }
  champ.roundIndex = 0;
  champ.done = false;
}

// One-line human summary of one driver's standing.
export function driverLine(champ, name) {
  const row = champ.rows[name];
  if (!row) return null;
  const place = table(champ).findIndex((r) => r.name === name) + 1;
  return 'P' + place + ' ' + name + ' — ' + row.points + ' pts (' + row.wins + 'W, ' + row.podiums + ' podiums)';
}
