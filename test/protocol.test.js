// Run with: node --test watch-page/test/protocol.test.js
// The hex examples come from Galaxios's own HealthProtocolTest.kt.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../protocol.js');

const view = hex => new DataView(Uint8Array.from(hex.match(/../g), h => parseInt(h, 16)).buffer);
const hex = bytes => Buffer.from(bytes).toString('hex');

test('records frame', () => {
  assert.deepEqual(
    W.parseFrame(view('0102' + '07000000' + '01' + '00b83869' + '2c01' + '0000ce43' +
      '02010000' + '04' + '68b93869' + '0000' + '00008f42')),
    {
      kind: 'records', lastId: 258, records: [
        { id: 7, type: 'steps', start: 1765324800, end: 1765325100, value: 412 },
        { id: 258, type: 'heartRate', start: 1765325160, end: 1765325160, value: 71.5 },
      ],
    });
});

test('unknown kinds are skipped, but still move the position on', () => {
  const frame = W.parseFrame(view('0101' + '09000000' + '63' + '00b83869' + '2c01' + '0000ce43'));
  assert.deepEqual(frame, { kind: 'records', records: [], lastId: 9 });
});

test('broken frames are refused', () => {
  for (const bad of ['01', '0102', '010107000000', '0301', '02020100']) assert.equal(W.parseFrame(view(bad)), null, bad);
});

test('status', () => {
  assert.deepEqual(W.parseStatus(view('01' + '0807060504030201' + '02010000' + '07000000' + '55' + '17')), {
    storeId: '0102030405060708', newestId: 258, battery: 85, charging: true, onWrist: true, batterySaver: false, recording: true,
  });
  const unknown = W.parseStatus(view('01' + '0100000000000000' + '00000000' + '00000000' + 'ff00'));
  assert.equal(unknown.battery, null);
  assert.equal(unknown.onWrist, null);
  assert.equal(W.parseStatus(view('02' + '00'.repeat(18))), null);
  assert.equal(W.parseStatus(view('0100')), null);
});

test('end, heart rate and command', () => {
  assert.deepEqual(W.parseFrame(view('0202010000')), { kind: 'end', lastId: 258 });
  assert.equal(W.parseHeartRate(view('0648')), 72);
  assert.equal(W.parseHeartRate(view('072c01')), 300);
  assert.equal(W.parseHeartRate(view('06')), null);
  assert.equal(hex(W.readAfter(258)), '0102010000');
});

test('messages are cut and joined', () => {
  const { split, Joiner } = require('../protocol.js');
  const message = Uint8Array.from({ length: 1000 }, (_, i) => i % 251), joiner = new Joiner();
  const pieces = split(message, 180);
  assert.equal(pieces.length, 6);
  assert.ok(pieces.every(p => p.length <= 180));
  assert.deepEqual(pieces.map(p => p[0]), [1, 0, 0, 0, 0, 2]);
  assert.equal(joiner.add(new DataView(pieces[3].buffer)), null); // starts in the middle
  const results = pieces.map(p => joiner.add(new DataView(p.buffer)));
  assert.deepEqual(results.slice(0, -1), [null, null, null, null, null]);
  assert.deepEqual(results.at(-1), message);
  assert.deepEqual([...split(new Uint8Array(0), 180)[0]], [3]);
});

test("a workout, with Galaxios's own example bytes", () => {
  const { parseWorkout } = require('../protocol.js');
  const hex = '570101' + '00b83869' + '58ba3869' + '4e020000' + '0000fa44' + '00801643' + '00004041' + '00000000' + '0200'
    + '0000' + 'a0c9040f' + '4034f220' + '1500' + '5a' + '00000000' + '00'
    + '2c01' + 'ffffff7f' + 'ffffff7f' + 'ff7f' + '00' + '00007a44' + '01';
  const w = parseWorkout(Uint8Array.from(Buffer.from(hex, 'hex')));
  assert.equal(w.sport, 'Outdoor Run');
  assert.deepEqual([w.end - w.start, w.active, w.distance, w.kcal, w.ascent], [600, 590, 2000, 150.5, 12]);
  assert.equal(w.points.length, 2);
  assert.deepEqual([w.points[0].height, w.points[0].bpm], [10.5, 90]);
  assert.ok(Math.abs(w.points[0].lat - 25.1972) < 0.001 && Math.abs(w.points[0].lon - 55.2744) < 0.001);
  assert.deepEqual(w.points[1], { time: 300, lat: null, lon: null, height: null, bpm: 0, distance: 1000, afterPause: true });
  assert.equal(parseWorkout(Uint8Array.from(Buffer.from(hex.slice(2), 'hex'))), null);
});
