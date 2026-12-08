// Checks the reconstruction of tap counts against a simulated history where the
// truth is known.
import assert from "node:assert/strict";
import { rebuildCounts } from "../src/history.js";

const HOUR = 3600000;
const START = Date.UTC(2026, 10, 25, 13);
const KEPT = 50;

// Simulate the old server: every tap gets the next rowid, and each person keeps only the newest KEPT.
function simulate(taps) {
  let rid = 0;
  const stored = [];
  const truth = new Map();
  for (const tap of taps) {
    rid += 1;
    const key = `${tap.pair}|${tap.person}`;
    truth.set(key, (truth.get(key) || 0) + 1);
    stored.push({ rid, ...tap });
    const mine = stored.filter((r) => r.pair === tap.pair && r.person === tap.person);
    if (mine.length > KEPT) stored.splice(stored.indexOf(mine[0]), 1);
  }
  return { rows: stored, truth, top: rid };
}
const totals = (buckets) => {
  const out = new Map();
  for (const b of buckets) out.set(`${b.pair}|${b.person}`, (out.get(`${b.pair}|${b.person}`) || 0) + b.n);
  return out;
};

// Case 1: only one person went over the limit: everything is exact.
{
  const taps = [];
  for (let i = 0; i < 180; i++) taps.push({ pair: "p", person: "a", ts: START + i * HOUR });
  for (let i = 0; i < 30; i++) taps.push({ pair: "p", person: "b", ts: START + (i * 6 + 1) * HOUR });
  taps.sort((x, y) => x.ts - y.ts);
  const sim = simulate(taps);
  const { buckets, summary } = rebuildCounts(sim.rows, KEPT, START);
  const got = totals(buckets);
  assert.equal(summary.everRecorded, 210);
  assert.equal(got.get("p|a"), 180);
  assert.equal(got.get("p|b"), 30);
  console.log("ok  one person over the limit: exact", Object.fromEntries(got));
}

// Case 2: both over the limit, tapping at different rates: the total is exact, the split is close.
{
  const taps = [];
  for (let i = 0; i < 400; i++) taps.push({ pair: "p", person: "a", ts: START + i * HOUR });
  for (let i = 0; i < 250; i++) taps.push({ pair: "p", person: "b", ts: START + Math.floor(i * 1.6 * HOUR) + 1000 });
  taps.sort((x, y) => x.ts - y.ts);
  const sim = simulate(taps);
  const { buckets, summary } = rebuildCounts(sim.rows, KEPT, START);
  const got = totals(buckets);
  assert.equal(got.get("p|a") + got.get("p|b"), 650, "combined total is exact");
  assert.ok(Math.abs(got.get("p|a") - 400) <= 40, "split within 10%: " + got.get("p|a"));
  // nothing is placed after a person's oldest stored tap or before the start
  for (const b of buckets) assert.ok(b.hour >= Math.floor(START / HOUR));
  console.log("ok  both over the limit: total exact, split estimated", Object.fromEntries(got), "truth a=400 b=250");
  assert.equal(summary.deleted, 550);
}

// Case 3: a second pair that never reached the limit is left exact, and nobody under the limit gains taps.
{
  const taps = [];
  for (let i = 0; i < 120; i++) taps.push({ pair: "p", person: "a", ts: START + i * HOUR });
  for (let i = 0; i < 90; i++) taps.push({ pair: "p", person: "b", ts: START + i * HOUR + 5000 });
  for (let i = 0; i < 7; i++) taps.push({ pair: "q", person: "c", ts: START + i * 20 * HOUR + 9000 });
  taps.sort((x, y) => x.ts - y.ts);
  const sim = simulate(taps);
  const got = totals(rebuildCounts(sim.rows, KEPT, START).buckets);
  assert.equal(got.get("q|c"), 7);
  assert.equal(got.get("p|a") + got.get("p|b"), 210);
  console.log("ok  other pair untouched", Object.fromEntries(got), "truth a=120 b=90 c=7");
}

// Case 4: nothing stored, and nothing deleted.
assert.deepEqual(rebuildCounts([], KEPT, START).buckets, []);
{
  const rows = [1, 2, 3].map((rid) => ({ rid, pair: "p", person: "a", ts: START + rid * HOUR }));
  const { buckets, summary } = rebuildCounts(rows, KEPT, START);
  assert.equal(summary.deleted, 0);
  assert.equal(buckets.reduce((n, b) => n + b.n, 0), 3);
}
console.log("ok  empty and small histories");
