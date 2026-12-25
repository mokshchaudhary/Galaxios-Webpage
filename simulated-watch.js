// A pretend watch for ?demo, so the page can be tried without one. All numbers are made up.
// Add &fail=drop, silent, empty, denied, nolive, garbled or cancel to see how the page copes.
(() => {
  'use strict';
  const fail = new URLSearchParams(location.search).get('fail');
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const error = (name, message) => new DOMException(message, name);
  // The same history on every reload of this tab, plus what was measured since
  const kept = (name, value) => {
    if (value !== undefined) sessionStorage.setItem(name, JSON.stringify(value));
    return JSON.parse(sessionStorage.getItem(name));
  };
  const now = kept('simulated-now') ?? kept('simulated-now', Math.floor(Date.now() / 1000));
  const extra = kept('simulated-extra') ?? [];

  function makeRecords() {
    const records = [];
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const today = midnight.getTime() / 1000;
    for (let day = 15; day >= 0; day--) {
      const start = today - day * 86400;
      const add = (type, at, length, value) => { if (at + length <= now) records.push([type, at, length, value]); };
      add(5, start - 1800, 7.2 * 3600 + day * 300, 1);
      for (let t = 0; t < 86400; t += 300) {
        const awake = t > 7 * 3600 && t < 22.5 * 3600;
        add(6, start + t, 299, awake ? 7 : 5);
        if (awake && t % 1200 === 0) {
          add(1, start + t, 280, 150 + (t / 300 * 37 + day * 53) % 200);
          add(2, start + t, 280, 110 + (t / 300 * 23) % 140);
        }
        if (awake && t % 14400 === 0) add(3, start + t, 200, 2);
        add(4, start + t, 0, awake ? 70 + (t / 300 * 13) % 45 : 52 + (t / 300) % 8);
      }
    }
    return fail === 'empty' ? [] : records.sort((a, b) => a[1] - b[1]);
  }
  const records = [...makeRecords(), ...extra];

  let store = +(sessionStorage.getItem('simulated-store') ?? 1);
  function statusBytes() {
    const view = new DataView(new ArrayBuffer(19));
    view.setUint8(0, 1); view.setUint32(1, store, true); view.setUint32(9, records.length, true);
    view.setUint8(17, 76); view.setUint8(18, fail === 'empty' ? 6 : 22);
    return new Uint8Array(view.buffer);
  }
  let dropped = 0, garbled = 0, asked = [];

  /** A run in a loop with a pause, and strength training without a route, in the watch's format. */
  function simulatedWorkouts(now) {
    const encode = (sport, start, active, distance, kcal, ascent, points) => {
      const v = new DataView(new ArrayBuffer(33 + points.length * 18));
      v.setUint8(0, 0x57); v.setUint8(1, 1); v.setUint8(2, sport);
      v.setUint32(3, start, true); v.setUint32(7, start + points.at(-1).t + 1, true); v.setInt32(11, active, true);
      v.setFloat32(15, distance, true); v.setFloat32(19, kcal, true); v.setFloat32(23, ascent, true); v.setUint16(31, points.length, true);
      points.forEach((p, i) => {
        const at = 33 + i * 18;
        v.setUint16(at, p.t, true); v.setInt32(at + 2, p.lat === undefined ? 0x7FFFFFFF : p.lat * 1e7, true); v.setInt32(at + 6, p.lat === undefined ? 0x7FFFFFFF : p.lon * 1e7, true);
        v.setInt16(at + 10, 0x7FFF, true); v.setUint8(at + 12, p.bpm); v.setFloat32(at + 13, p.d, true); v.setUint8(at + 17, p.pause ? 1 : 0);
      });
      return [start, new Uint8Array(v.buffer)];
    };
    const day = 86400, runs = Array.from({ length: 360 }, (_, i) => {
      const turn = i / 360 * 2 * Math.PI, t = i * 5 + (i >= 200 ? 120 : 0);
      return { t, lat: 51.5 + Math.sin(turn) * .004 + Math.sin(turn * 3) * .0008, lon: -.16 + Math.cos(turn) * .009, bpm: Math.round(118 + 40 * Math.sin(i / 230) + 6 * Math.sin(i / 7)), d: i * 14.2, pause: i === 200 };
    });
    const lifts = Array.from({ length: 200 }, (_, i) => ({ t: i * 12, bpm: Math.round(105 + 25 * Math.sin(i / 9)), d: 0 }));
    return [encode(7, now - 3 * day, 2400, 0, 210, 0, lifts), encode(1, now - day, 1800, 5098, 402, 31, runs)];
  }

  class Characteristic extends EventTarget {
    constructor(handlers = {}) { super(); Object.assign(this, handlers); }
    async startNotifications() { this.on = true; this.started?.(); return this; }
    send(bytes) {
      if (!this.on) return;
      this.value = new DataView(Uint8Array.from(bytes).buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }

  const device = new EventTarget();
  let link = 0;
  const connected = mine => { if (!device.gatt.connected || mine !== link) throw error('NetworkError', 'Disconnected'); };

  function buildServices() {
    let refusals = fail === 'denied' ? Infinity : sessionStorage.getItem('simulated-paired') ? 0 : 2;
    const mine = link;
    const data = new Characteristic();
    const status = new Characteristic({
      async readValue() {
        await wait(60); connected(mine);
        if (refusals-- > 0) throw error('NotAllowedError', 'Authentication is insufficient.');
        sessionStorage.setItem('simulated-paired', '1');
        return new DataView(statusBytes().buffer);
      },
      async started() {
        // Now and then a new measurement, as from a worn watch
        while (mine === link && fail !== 'empty') {
          await wait(6000);
          if (mine !== link) return;
          extra.push([4, Math.floor(Date.now() / 1000), 0, 66 + records.length % 9]);
          records.push(extra.at(-1));
          kept('simulated-extra', extra);
          this.send(statusBytes());
        }
      },
    });
    const details = new Characteristic({
      async readValue() {
        await wait(60); connected(mine);
        const today = new Date().setHours(0, 0, 0, 0) / 1000;
        const sum = type => Math.floor(records.filter(r => r[0] === type && r[1] >= today).reduce((t, r) => t + r[3], 0));
        const beat = records.filter(r => r[0] === 4).at(-1);
        return new DataView(new TextEncoder().encode(JSON.stringify({
          model: 'Simulated', android: '16', app: '1.6.1', steps: sum(1), distanceM: sum(2), floors: sum(3), kcal: sum(6),
          ...(beat && { bpm: Math.floor(beat[3]), bpmAt: beat[1] }),
        })).buffer);
      },
    });
    const control = new Characteristic({
      async writeValueWithResponse(bytes) {
        connected(mine);
        const view = new DataView(bytes.buffer);
        if (view.getUint8(0) !== 1) throw new Error('The page may only read');
        let id = view.getUint32(1, true);
        asked.push(id);
        (async () => {
          if (fail === 'silent') return;
          while (id < records.length) {
            await wait(4);
            if (mine !== link) return;
            const batch = records.slice(id, id + 34);
            const frame = new DataView(new ArrayBuffer(2 + batch.length * 15));
            frame.setUint8(0, 1); frame.setUint8(1, batch.length);
            batch.forEach(([type, start, length, value], i) => {
              const at = 2 + i * 15;
              frame.setUint32(at, ++id, true); frame.setUint8(at + 4, type); frame.setUint32(at + 5, start, true);
              frame.setUint16(at + 9, length, true); frame.setFloat32(at + 11, value, true);
            });
            const bytes = new Uint8Array(frame.buffer);
            if (fail === 'garbled' && id > 1500 && !garbled++) { data.send(bytes.slice(0, 20)); continue; }
            data.send(bytes);
            // Drops once, so the page can be seen to recover. The checks page has no second try
            if (fail === 'drop' && id > 800 && !dropped++) return drop();
          }
          const last = new DataView(new ArrayBuffer(5));
          last.setUint8(0, 2); last.setUint32(1, id, true);
          data.send(new Uint8Array(last.buffer));
        })();
      },
    });
    const beats = new Characteristic({
      async started() {
        for (let i = 0; mine === link; i++) { await wait(1500); if (mine === link) this.send([6, 68 + i % 7]); }
      },
    });
    // Commands and answers
    const out = new Characteristic(), joiner = new Watch.Joiner();
    let line = Promise.resolve();
    const reply = message => {
      const bytes = message instanceof Uint8Array ? message : new TextEncoder().encode(JSON.stringify(message));
      line = line.then(async () => { for (const piece of Watch.split(bytes, 512)) { await wait(8); if (mine === link) out.send(piece); } });
    };
    const heard = window.SimulatedBluetooth.heard;
    const input = new Characteristic({
      async writeValueWithResponse(piece) {
        connected(mine);
        if (piece.length > 182) throw new Error('Too long for one packet');
        await wait(5);
        const whole = joiner.add(new DataView(piece.buffer, piece.byteOffset, piece.byteLength));
        if (!whole) return;
        const json = JSON.parse(new TextDecoder().decode(whole));
        heard.push(json);
        if (json.t === 'hello') {
          const done = kept('simulated-acked') ?? [];
          for (const [id, bytes] of simulatedWorkouts(now)) if (!done.includes(id)) reply(bytes);
        }
        if (json.t === 'ack') kept('simulated-acked', [...kept('simulated-acked') ?? [], json.id]);
        if (json.t === 'openApp' || json.t === 'uninstall') reply({ t: 'done', what: json.t, ok: true });
        if (json.t === 'apps?') {
          const apps = [['com.watchbridge', 'Galaxios', 21e6], ['com.google.android.apps.maps', 'Maps', 148e6], ['com.samsung.clock', 'Alarm', 9e6, true], ['demo.notes', 'Notes & <b>Lists</b>', 33e6]];
          reply({ t: 'apps', total: 7.6e9, free: 2.1e9, apps: apps.map(([p, n, b, sys = false]) => ({ p, n, b, sys, v: '1.0' })) });
          if (json.icons) reply({ t: 'appIcons', icons: Object.fromEntries(apps.map(([p]) => [p, 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='])) });
        }
      },
    });
    const sync = { 2: status, 3: data, 4: control, 5: details, 6: input, 7: out };
    return {
      [window.Watch.UUID.service]: { getCharacteristic: async id => sync[+id.slice(4, 8)] },
      ...(fail !== 'nolive' && { heart_rate: { getCharacteristic: async () => beats } }),
    };
  }

  function drop() {
    if (!device.gatt.connected) return;
    link++;
    device.gatt.connected = false;
    device.dispatchEvent(new Event('gattserverdisconnected'));
  }
  device.gatt = {
    connected: false,
    async connect() {
      await wait(300);
      link++;
      this.connected = true;
      const services = buildServices();
      return {
        getPrimaryServices: async id => {
          if (!services[id]) throw error('NotFoundError', 'No such service');
          return [services[id]];
        },
        getPrimaryService: async id => {
          if (!services[id]) throw error('NotFoundError', 'No such service');
          return services[id];
        },
      };
    },
    disconnect: drop,
  };

  device.name = 'Galaxy Watch4 (DEMO)';
  window.SimulatedBluetooth = {
    asked,
    heard: [], // commands
    async requestDevice() {
      await wait(200);
      if (fail === 'cancel') throw error('NotFoundError', 'User cancelled the chooser.');
      sessionStorage.setItem('simulated-chosen', '1');
      return device;
    },
    getDevices: async () => (sessionStorage.getItem('simulated-chosen') ? [device] : []),
  };
})();
