// Works out how many taps were made before counting began.
//
// Until now the server kept only the newest KEPT taps of each person and
// deleted older ones. The database numbers every row it has ever inserted
// (rowid), and only the oldest rows were ever deleted, so the highest rowid is
// the exact number of taps ever recorded. What cannot be read back is who made
// each deleted tap and when; that part is estimated.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// `rows`: the taps still stored, as { rid, pair, person, ts }, in rowid order.
// `kept`: how many taps per person the old server kept.
// `startMs`: when tap history started being stored.
// Returns hourly buckets [{ pair, person, hour, n }] holding the stored taps
// (exact) plus the deleted ones (estimated), and a summary for logging.
export function rebuildCounts(rows, kept, startMs) {
  const buckets = new Map();
  const add = (pair, person, hour, n) => {
    if (n <= 0) return;
    const key = `${pair}|${person}|${hour}`;
    const entry = buckets.get(key) || { pair, person, hour, n: 0 };
    entry.n += n;
    buckets.set(key, entry);
  };

  // 1. The taps that are still there: exact.
  const groups = new Map();
  for (const row of rows) {
    add(row.pair, row.person, Math.floor(row.ts / HOUR_MS), 1);
    const key = `${row.pair}|${row.person}`;
    let group = groups.get(key);
    if (!group) {
      group = { pair: row.pair, person: row.person, firstRid: row.rid, firstTs: row.ts, stored: 0, deleted: 0 };
      groups.set(key, group);
    }
    group.stored += 1;
  }
  const top = rows.length ? rows[rows.length - 1].rid : 0;
  const totalDeleted = top - rows.length;

  // 2. The deleted taps. Only someone who reached the limit can have lost any,
  //    and never a tap newer than their oldest stored one.
  const full = [...groups.values()].filter((g) => g.stored >= kept).sort((a, b) => a.firstRid - b.firstRid);
  const rids = rows.map((r) => r.rid);
  const storedBetween = (from, to) => rids.filter((r) => r >= from && r < to).length;

  // Go through the rowid ranges from newest to oldest. In the range that ends
  // at person k's oldest stored tap, deleted taps can only belong to the people
  // whose oldest stored tap is newer.
  for (let k = full.length - 1; k >= 0; k--) {
    const from = k === 0 ? 1 : full[k - 1].firstRid;
    const to = full[k].firstRid;
    let missing = to - from - storedBetween(from, to);
    const owners = full.slice(k);
    if (missing <= 0) continue;
    // One possible owner: exact. Several: shared in proportion to how much each taps.
    const weight = owners.reduce((sum, g) => sum + g.stored + g.deleted, 0);
    const shares = owners.map((g) => Math.floor((missing * (g.stored + g.deleted)) / weight));
    let rest = missing - shares.reduce((a, b) => a + b, 0);
    for (let i = 0; rest > 0; i = (i + 1) % owners.length, rest--) shares[i] += 1;
    owners.forEach((g, i) => (g.deleted += shares[i]));
  }

  // 3. When the deleted taps happened is unknown: spread each person's evenly
  //    between the start of the history and their oldest stored tap.
  for (const group of full) {
    if (!group.deleted) continue;
    const span = Math.max(HOUR_MS, group.firstTs - startMs);
    const days = Math.max(1, Math.ceil(span / DAY_MS));
    for (let i = 0; i < days; i++) {
      const n = Math.floor(((i + 1) * group.deleted) / days) - Math.floor((i * group.deleted) / days);
      const when = Math.min(startMs + ((i + 0.5) * span) / days, group.firstTs - 1);
      add(group.pair, group.person, Math.floor(when / HOUR_MS), n);
    }
  }

  return {
    buckets: [...buckets.values()],
    summary: {
      everRecorded: top,
      stillStored: rows.length,
      deleted: totalDeleted,
      people: [...groups.values()].map((g) => ({ person: g.person, stored: g.stored, estimatedDeleted: g.deleted })),
    },
  };
}
