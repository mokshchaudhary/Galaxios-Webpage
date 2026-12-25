// Reads the data format of the Galaxios watch app (little-endian).
// Matches HealthRecord.kt in github.com/sherifrahim/galaxios v1.6.1.
(function (root) {
  'use strict';

  const uuid = part => `7b1e${part}-5c0a-4f6b-9a34-2f6d8c1e57a0`;
  const UUID = {
    service: uuid('0001'),
    status: uuid('0002'),
    data: uuid('0003'),
    control: uuid('0004'),
    details: uuid('0005'),
    toWatch: uuid('0006'),
    fromWatch: uuid('0007'),
  };
  const TYPES = { 1: 'steps', 2: 'distance', 3: 'floors', 4: 'heartRate', 5: 'sleep', 6: 'calories' };
  const VERSION = 1;
  const RECORD_SIZE = 15;

  /** Asks for every record after this id. The page never sends the "received" command. */
  function readAfter(id) {
    const view = new DataView(new ArrayBuffer(5));
    view.setUint8(0, 1);
    view.setUint32(1, id, true);
    return new Uint8Array(view.buffer);
  }

  function parseStatus(view) {
    if (view.byteLength < 19 || view.getUint8(0) !== VERSION) return null;
    const battery = view.getUint8(17), flags = view.getUint8(18);
    return {
      // Changes when Galaxios is reinstalled, and its record numbers start over
      storeId: [4, 0].map(at => view.getUint32(1 + at, true).toString(16).padStart(8, '0')).join(''),
      newestId: view.getUint32(9, true),
      battery: battery === 0xFF ? null : battery,
      charging: !!(flags & 1),
      onWrist: flags & 2 ? !!(flags & 4) : null,
      batterySaver: !!(flags & 8),
      recording: !!(flags & 16),
    };
  }

  /** { kind: 'records', records, lastId } or { kind: 'end', lastId }, or null if it makes no sense. */
  function parseFrame(view) {
    if (view.byteLength < 2) return null;
    const kind = view.getUint8(0);
    if (kind === 2) {
      return view.byteLength === 5 ? { kind: 'end', lastId: view.getUint32(1, true) } : null;
    }
    const count = view.getUint8(1);
    if (kind !== 1 || view.byteLength !== 2 + count * RECORD_SIZE) return null;
    const records = [];
    let lastId = 0;
    for (let i = 0; i < count; i++) {
      const at = 2 + i * RECORD_SIZE;
      const id = view.getUint32(at, true);
      const type = TYPES[view.getUint8(at + 4)];
      const start = view.getUint32(at + 5, true);
      const value = view.getFloat32(at + 11, true);
      lastId = id;
      if (!type || !Number.isFinite(value)) continue; // a kind a newer watch app may add
      records.push({ id, type, start, end: start + view.getUint16(at + 9, true), value });
    }
    return { kind: 'records', records, lastId };
  }

  /** Standard Bluetooth heart rate message: beats per minute, or null. */
  function parseHeartRate(view) {
    if (view.byteLength < 2) return null;
    const wide = view.getUint8(0) & 1;
    if (wide && view.byteLength < 3) return null;
    return (wide ? view.getUint16(1, true) : view.getUint8(1)) || null;
  }

  // --- Messages, both ways (Framing.kt, PhoneLink.kt) ------------------------------------------

  /** Cuts a message into pieces that fit a packet. The first byte marks the first (1) and last (2). */
  function split(message, packetSize) {
    const room = Math.max(1, packetSize - 1), count = Math.max(1, Math.ceil(message.length / room));
    return Array.from({ length: count }, (_, i) => {
      const part = message.subarray(i * room, (i + 1) * room), piece = new Uint8Array(part.length + 1);
      piece[0] = (i === 0 ? 1 : 0) | (i === count - 1 ? 2 : 0);
      piece.set(part, 1);
      return piece;
    });
  }

  /** Puts pieces together again; add() returns the whole message with its last piece, else null. */
  class Joiner {
    constructor(maxSize = 8 * 1024 * 1024) { this.maxSize = maxSize; this.parts = null; }
    reset() { this.parts = null; }
    add(view) {
      if (!view.byteLength) return null;
      const flags = view.getUint8(0);
      if (flags & 1) { this.parts = []; this.size = 0; }
      if (!this.parts) return null; // joined in the middle: wait for the next message
      this.size += view.byteLength - 1;
      if (this.size > this.maxSize) { this.parts = null; return null; }
      this.parts.push(new Uint8Array(view.buffer, view.byteOffset + 1, view.byteLength - 1).slice());
      if (!(flags & 2)) return null;
      const whole = new Uint8Array(this.size);
      let at = 0;
      for (const part of this.parts) { whole.set(part, at); at += part.length; }
      this.parts = null;
      return whole;
    }
  }

  const SPORTS = {
    1: 'Outdoor Run', 2: 'Outdoor Walk', 3: 'Outdoor Cycle', 4: 'Hiking', 5: 'Indoor Run',
    6: 'Indoor Cycle', 7: 'Strength', 8: 'HIIT', 9: 'Yoga', 10: 'Workout',
  };

  /** A finished workout (WorkoutFormat in Workout.kt), or null. Its start also identifies it. */
  function parseWorkout(bytes) {
    const HEADER = 33, POINT = 18, NOWHERE = 0x7FFFFFFF, NO_HEIGHT = 0x7FFF;
    if (bytes.length < HEADER || bytes[0] !== 0x57 || bytes[1] !== 1) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint16(31, true);
    if (bytes.length !== HEADER + count * POINT) return null;
    return {
      sport: SPORTS[bytes[2]] ?? 'Workout',
      start: view.getUint32(3, true), end: view.getUint32(7, true), active: view.getInt32(11, true),
      distance: view.getFloat32(15, true), kcal: view.getFloat32(19, true), ascent: view.getFloat32(23, true),
      points: Array.from({ length: count }, (_, i) => {
        const at = HEADER + i * POINT;
        const lat = view.getInt32(at + 2, true), lon = view.getInt32(at + 6, true), height = view.getInt16(at + 10, true);
        return {
          time: view.getUint16(at, true),
          lat: lat === NOWHERE ? null : lat / 1e7, lon: lon === NOWHERE ? null : lon / 1e7,
          height: height === NO_HEIGHT ? null : height / 2,
          bpm: view.getUint8(at + 12), distance: view.getFloat32(at + 13, true), afterPause: !!(view.getUint8(at + 17) & 1),
        };
      }),
    };
  }

  const dayKey = seconds => {
    const d = new Date(seconds * 1000);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  };

  const api = { UUID, readAfter, parseStatus, parseFrame, parseHeartRate, split, Joiner, parseWorkout, dayKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Watch = api;
})(typeof self !== 'undefined' ? self : globalThis);
