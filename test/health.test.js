const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Archive } = require('../metrics.js');
const { due, entries, plan, toText, linkFor } = require('../health.js');
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime() / 1000;
const rec = (type, start, end, value) => ({ type, start, end, value });

const byType = {
  heartRate: Array.from({ length: 48 * 60 }, (_, i) => rec('heartRate', at(23, 0) + i * 60, at(23, 0) + i * 60, 60 + i % 10)),
  sleep: [rec('sleep', at(23, 23), at(24, 3), 1), rec('sleep', at(24, 3), at(24, 6), 1)],
  steps: [rec('steps', at(24, 9, 5), at(24, 9, 10), 100), rec('steps', at(24, 9, 50), at(24, 9, 55), 50), rec('steps', at(24, 23, 40), at(24, 23, 45), 9)],
  distance: [], floors: [],
};

const stored = new Archive(Object.values(byType).flat()).byType; // as the page keeps them

test('numbers are gathered into finished slots', () => {
  assert.deepEqual(entries(byType.steps, 'steps', at(24, 23, 30)), [{ kind: 'steps', start: at(24, 9), end: at(24, 10), value: 150 }]);
  assert.deepEqual(entries(byType.sleep, 'sleep', at(24, 12)), [{ kind: 'sleep', start: at(23, 23), end: at(24, 6) }]);
  const beats = entries(byType.heartRate, 'heart', at(24, 1));
  assert.equal(beats.length, 25 * 6);
  assert.equal(beats[0].value, 65);
});

test('a test, then every entry exactly once in both directions', () => {
  const on = ['heart', 'sleep'], seen = [];
  let { part, after } = plan(stored, on, {}, at(24, 12), 'test');
  assert.equal(part.length, 2);
  seen.push(...part);
  for (const way of ['earlier', 'new']) {
    for (let i = 0; i < 9; i++) {
      const step = plan(stored, on, after, at(25, 0), way);
      if (!step.part.length) break;
      seen.push(...step.part);
      after = step.after;
    }
  }
  const names = seen.map(e => e.kind + e.start);
  assert.equal(new Set(names).size, names.length);
  assert.equal(names.length, 48 * 6 + 1);
});

test('what the shortcut gets', () => {
  const part = [{ kind: 'heart', start: at(24, 9), end: at(24, 9, 10), value: 71 }, { kind: 'sleep', start: at(23, 23), end: at(24, 6) }];
  assert.deepEqual(JSON.parse(toText(part)), {
    heart: [{ v: 71, a: '2026-12-24 09:00' }], sleep: [{ a: '2026-12-23 23:00', b: '2026-12-24 06:00' }], steps: [], distance: [], floors: [], workouts: [],
  });
  const link = new URL(linkFor(part));
  assert.equal(link.searchParams.get('name'), 'Watch to Health');
  assert.equal(link.searchParams.get('text'), toText(part));
});

test('hands over by itself only when set up, answered and an hour has passed', () => {
  const sent = { heart: { from: 1, to: 2 } }, now = 10 * 3600_000;
  assert.equal(due({ sent }, now), true);
  assert.equal(due({}, now), false);
  assert.equal(due({ sent, auto: false }, now), false);
  assert.equal(due({ sent, pending: { way: 'new' } }, now), false);
  assert.equal(due({ sent, triedAt: now - 3599_000 }, now), false);
  assert.equal(due({ sent, triedAt: now - 3600_000 }, now), true);
});

test('workouts, each once, however late they come in', () => {
  const run = (start, sport = 'Outdoor Run') => ({ sport, start, end: start + 2000, active: 1800, kcal: 402.4, distance: 5098 });
  const source = [run(at(24, 18), 'Strength'), run(at(22, 8)), run(at(23, 8), 'Something new')], on = ['workouts'], seen = [];
  const newest = at(24, 18);
  let sent = { workouts: { from: newest, to: newest } };
  for (const way of ['new', 'earlier', 'new', 'earlier']) {
    const step = plan({ workouts: source }, on, sent, 0, way);
    seen.push(step.part.map(e => e.workout.t));
    sent = step.after;
  }
  assert.deepEqual(seen, [['Traditional Strength Training'], ['Other', 'Running'], [], []]);
  source.push(run(at(25, 9), 'Outdoor Walk'));
  const { part } = plan({ workouts: source }, on, sent, 0, 'new');
  assert.deepEqual(JSON.parse(toText(part)).workouts, [{ t: 'Walking', s: 1800, k: 402, d: 5.1, a: '2026-12-25 09:00' }]);
  const none = plan({ workouts: [] }, on, {}, at(25, 0), 'test');
  assert.equal(plan({ workouts: source }, on, none.after, 0, 'new').part.length, 4);
});
