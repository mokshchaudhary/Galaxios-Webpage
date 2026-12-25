// Run with: node --test watch-page/test/metrics.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { Archive, covered, ticks, toBackup, fromBackup, toCsv, toGpx, splits } = require('../metrics.js');

const at = (day, h = 0, m = 0, month = 12) => new Date(2026, month - 1, day, h, m).getTime() / 1000;
const rec = (type, start, end, value) => ({ type, start, end, value });
const now = at(25, 13, 45) * 1000;

test('steps by day and hour', () => {
  const a = new Archive([
    rec('steps', at(24, 23, 58), at(25, 0, 3), 100),
    rec('steps', at(25, 9), at(25, 9, 5), 400), rec('steps', at(25, 9, 30), at(25, 9, 35), 50),
    rec('steps', at(18, 10), at(18, 10, 5), 9999), // outside the week
  ]);
  const week = a.daily('steps', 7, now);
  assert.deepEqual(week.map(d => d.high), [null, null, null, null, null, 100, 450]);
  assert.equal(a.today('steps', now), 450);
  const hours = a.hourly('steps', now);
  assert.equal(hours.length, 24);
  assert.equal(hours[9].high, 450);
  assert.equal(hours[10].high, null);
});

test('the same record twice counts once', () => {
  const a = new Archive([rec('steps', at(25, 9), at(25, 9, 5), 400)]);
  a.add([rec('steps', at(25, 9), at(25, 9, 5), 400)]);
  assert.equal(a.today('steps', now), 400);
  assert.equal(a.size, 1);
});

test('a night belongs to the day it ends, and overlaps count once', () => {
  const a = new Archive([
    rec('sleep', at(24, 23), at(25, 6), 1), rec('sleep', at(25, 5), at(25, 7), 1),
    rec('sleep', at(25, 22), at(25, 23, 30), 1), // tonight: tomorrow's night
  ]);
  assert.equal(a.today('sleep', now), 8);
  assert.equal(a.daily('sleep', 1, now, -1)[0].high, 1.5);
  assert.equal(covered([[0, 10], [2, 5], [20, 30]]), 20);
});

test('heart rate is a range, resting rate an average of the lowest tenth', () => {
  const beats = Array.from({ length: 40 }, (_, i) => rec('heartRate', at(25, 1) + i * 60, at(25, 1) + i * 60, 50 + i));
  const a = new Archive(beats);
  const [day] = a.daily('heart', 1, now);
  assert.deepEqual([day.low, day.high], [50, 89]);
  assert.equal(a.restingRate(now), 51.5);
  assert.equal(new Archive(beats.slice(0, 19)).restingRate(now), null);
  assert.equal(a.latest('heart').value, 89);
});

test('week averages leave out today and need three days', () => {
  const day = (d, n) => rec('steps', at(d, 12), at(d, 12, 5), n);
  const a = new Archive([day(25, 1), day(24, 6000), day(23, 8000), day(22, 10000), day(15, 5000)]);
  assert.equal(a.weekAverage('steps', now, 1), 8000);
  assert.equal(a.weekAverage('steps', now, 8), null);
});

test('clock changes do not move a day', () => {
  const a = new Archive([rec('steps', at(29, 0, 10, 3), at(29, 0, 15, 3), 5), rec('steps', at(29, 23, 50, 3), at(29, 23, 55, 3), 7)]);
  const week = a.daily('steps', 7, at(31, 12, 0, 3) * 1000);
  assert.deepEqual(week.map(d => d.high), [null, null, null, null, 12, null, null]);
});

test('axis numbers are round', () => {
  assert.deepEqual(ticks(0, 11310), [0, 5000, 10000, 15000]);
  assert.deepEqual(ticks(0, 7.9), [0, 5, 10]);
  assert.deepEqual(ticks(0, 0), [0, 1e-9]);
  assert.deepEqual(ticks(50, 142), [50, 100, 150]);
  assert.deepEqual(ticks(0, 4), [0, 2, 4]);
});

test('backup comes back the same, and bad files are refused', () => {
  const records = [rec('steps', at(25, 9), at(25, 9, 5), 400), rec('heartRate', at(25, 9), at(25, 9), 71.5)];
  assert.deepEqual(fromBackup(toBackup(records, 9000)), { records, workouts: [], goal: 9000 });
  assert.deepEqual(fromBackup(toBackup(records, 9000, [Uint8Array.of(87, 1, 255)])).workouts, [Uint8Array.of(87, 1, 255)]);
  assert.deepEqual(fromBackup(toBackup(records, 9000).replace('"workouts":[],', '')).records, records); // made by the first version
  for (const bad of ['nope', '{}', '[]', 'null', toBackup(records, 1).replace('"version":1', '"version":2'),
    toBackup(records, 1).replace('"steps"', '"hacks"'), toBackup(records, 1).replace('400', 'null')]) {
    assert.throws(() => fromBackup(bad), Error, bad);
  }
  assert.equal(fromBackup(toBackup(records, 5)).goal, null);
});

test('files for other apps', () => {
  assert.equal(toCsv([rec('sleep', at(24, 23), at(25, 6), 1), rec('steps', at(24, 9), at(24, 9, 5), 400)]),
    'type,start,end,value,unit\r\nsteps,2026-12-24 09:00:00,2026-12-24 09:05:00,400,steps\r\nsleep,2026-12-24 23:00:00,2026-12-25 06:00:00,420,min\r\n');
  const p = (time, distance, lat, afterPause = false) => ({ time, distance, lat, lon: lat, height: null, bpm: 90, afterPause });
  const points = [p(0, 0, 1), p(300, 1000, 2), p(900, 1000, 3, true), p(1300, 2500, 4)];
  const gpx = toGpx({ sport: 'Outdoor Run', start: 1000, points });
  assert.equal(gpx.match(/<trkseg>/g).length, 2);
  assert.equal(gpx.match(/<trkpt/g).length, 4);
  assert.deepEqual(splits(points), [300, 267]);
  assert.equal(toGpx({ sport: 'Yoga', start: 1, points: [p(0, 0, null)] }), null);
});
