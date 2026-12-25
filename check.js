'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const demo = new URLSearchParams(location.search).has('demo');
  if (demo) {
    $('demo').hidden = false;
    $('back').href = './?demo#watch';
    await new Promise((done, fail) => {
      const script = document.createElement('script');
      script.src = 'simulated-watch.js';
      script.onload = done;
      script.onerror = fail;
      document.head.append(script);
    });
  }
  let bluetooth = demo ? window.SimulatedBluetooth : navigator.bluetooth;

  // About two days on the first read; the rest only when asked for
  const FIRST_READ = 4000;
  const PAIRING_TRIES = 15;
  const QUIET_MS = 20_000;
  const wait = ms => new Promise(done => setTimeout(done, ms));

  // --- Checks and report ---------------------------------------------------------------------

  const CHECKS = {
    bluetooth: 'Browser can use Bluetooth',
    found: 'Watch chosen',
    connected: 'Connected',
    paired: 'Watch trusts this iPhone',
    today: "Today's totals",
    history: 'Stored history',
    live: 'Live heart rate',
    remembered: 'Reconnects without choosing',
  };
  const log = [];
  const began = performance.now();
  const note = text => log.push(`${((performance.now() - began) / 1000).toFixed(1)}s ${text}`);
  const describe = error => `${error?.name ?? 'Error'}: ${error?.message ?? error}`;

  for (const [key, label] of Object.entries(CHECKS)) {
    const item = document.createElement('li');
    const state = document.createElement('span');
    item.id = `check-${key}`;
    state.className = 'state';
    state.textContent = 'Not yet';
    item.append(label, state);
    $('steps').append(item);
  }
  function check(key, outcome, text) {
    const item = $(`check-${key}`);
    item.className = outcome;
    item.lastChild.textContent = text;
    note(`[${key}] ${outcome || 'info'}: ${text}`);
  }
  function say(text, bad = false) {
    $('message').textContent = text;
    $('message').className = bad ? 'bad' : '';
  }

  // --- Connection ----------------------------------------------------------------------------

  let session = null;
  const archive = new Metrics.Archive();
  let details = null;
  let bpm = null;

  function buttons() {
    const usable = !!bluetooth?.requestDevice;
    $('connect').disabled = $('any').disabled = !usable || !!session;
    $('connect').hidden = $('any').hidden = !!session;
    $('stop').hidden = !session;
    $('all').disabled = !session?.ready || session.reading;
  }

  function end(text, bad = false) {
    const old = session;
    session = null;
    old?.events.abort();
    try { old?.device?.gatt?.disconnect(); } catch { /* already gone */ }
    $('progress').hidden = true;
    say(text, bad);
    buttons();
  }

  /** The user pressed Disconnect, or the link dropped, while we were waiting for something. */
  class Stopped extends Error {}
  let refusal = null;
  const stopped = current => {
    if (session !== current) throw new Stopped();
  };

  function explain(error) {
    if (error === refusal) {
      return "Connected, but the watch won't share health data with this iPhone. In iPhone Settings > Bluetooth, check that the watch is paired, then try again.";
    }
    if (/not enabled Web Bluetooth/i.test(error?.message ?? '')) {
      return "beacio isn't on for this website yet. In Safari, tap the menu button in the address bar, choose beacio, then Enable Web Bluetooth.";
    }
    if (/reload this page|activation timed out/i.test(error?.message ?? '')) return 'Reload this page, then try again.';
    if (error?.name === 'NotFoundError' && !session?.device) {
      return 'No watch chosen. Keep the watch close with Bluetooth on, then try again.';
    }
    if (error?.name === 'NotFoundError') return "Connected, but Galaxios's health data wasn't there. Open Galaxios on the watch, then try again.";
    if (error?.name === 'SecurityError' || error?.name === 'NotAllowedError') return 'Bluetooth was blocked. Check the permissions for Safari and beacio.';
    return "That didn't work. Copy the test report below so we can see why.";
  }

  /** The watch refuses health data until the iPhone is paired, so keep asking while that happens. */
  async function readStatus(current, characteristic) {
    for (let attempt = 1; ; attempt++) {
      try {
        const status = Watch.parseStatus(await characteristic.readValue());
        stopped(current);
        if (!status) throw new Error('Unexpected status format');
        return status;
      } catch (error) {
        stopped(current);
        note(`status try ${attempt}: ${describe(error)}`);
        if (attempt >= PAIRING_TRIES || !current.device.gatt.connected) {
          check('paired', 'failed', 'No');
          throw refusal = error;
        }
        say('Waiting for the watch to accept. If your iPhone asks to pair, tap Pair.');
        await wait(2000);
        stopped(current);
      }
    }
  }

  /** Reads all records after an id. Frames arrive as notifications until the watch says "end". */
  async function readRecords(current, afterId) {
    const { data, control, newestId } = current;
    current.reading = true;
    buttons();
    const started = performance.now();
    let count = 0, timer, onFrame, onAbort;
    try {
      const finished = new Promise((done, fail) => {
        const alive = () => {
          clearTimeout(timer);
          timer = setTimeout(() => fail(new Error(`The watch went quiet after ${count} records`)), QUIET_MS);
        };
        onAbort = () => fail(new Stopped());
        onFrame = event => {
          alive();
          const frame = Watch.parseFrame(event.target.value);
          if (!frame) return note(`unreadable frame, ${event.target.value?.byteLength} bytes`);
          if (frame.kind === 'end') return done();
          archive.add(frame.records);
          count += frame.records.length;
          $('progress').value = newestId > afterId ? (frame.lastId - afterId) / (newestId - afterId) : 1;
        };
        data.addEventListener('characteristicvaluechanged', onFrame);
        current.events.signal.addEventListener('abort', onAbort);
        alive();
      });
      finished.catch(() => {}); // a failure is handled where it's awaited
      $('progress').value = 0;
      $('progress').hidden = false;
      await control.writeValueWithResponse(Watch.readAfter(afterId));
      await finished;
    } finally {
      clearTimeout(timer);
      data.removeEventListener('characteristicvaluechanged', onFrame);
      current.events.signal.removeEventListener('abort', onAbort);
      current.reading = false;
      $('progress').hidden = true;
      buttons();
    }
    const seconds = (performance.now() - started) / 1000;
    note(`read ${count} records in ${seconds.toFixed(1)}s`);
    return count;
  }

  async function open(device, chosen) {
    const current = { device, events: new AbortController(), ready: false, reading: false };
    session = current;
    buttons();
    const { signal } = current.events;
    check('found', 'ok', chosen ? 'Yes' : 'Remembered');
    device.addEventListener('gattserverdisconnected', () => {
      if (session !== current) return;
      note('link dropped');
      end('The connection to the watch dropped.', true);
    }, { signal });

    say('Connecting…');
    const server = await device.gatt.connect();
    stopped(current);
    check('connected', 'ok', 'Yes');
    const service = await server.getPrimaryService(Watch.UUID.service);
    stopped(current);
    const [status, data, control, detailsSource] = await Promise.all(
      ['status', 'data', 'control', 'details'].map(name => service.getCharacteristic(Watch.UUID[name])));
    stopped(current);

    const state = await readStatus(current, status);
    check('paired', 'ok', 'Yes');
    note(`watch: newest id ${state.newestId}, recording ${state.recording}`);
    Object.assign(current, { data, control, newestId: state.newestId, state });

    try {
      details = JSON.parse(new TextDecoder().decode(await detailsSource.readValue()));
      stopped(current);
      note(`Galaxios ${details.app} on ${details.model}, Android ${details.android}`);
      check('today', 'ok', 'Received');
    } catch (error) {
      stopped(current);
      check('today', 'failed', 'Failed');
      note(describe(error));
    }
    current.ready = true;
    show();

    // Live readings are a bonus: they must not stop the history from loading
    await listenToHeartRate(current, server).catch(error => {
      stopped(current);
      check('live', 'failed', 'Failed');
      note(describe(error));
    });
    stopped(current);

    say('Reading history…');
    await data.startNotifications();
    stopped(current);
    const from = Math.max(0, state.newestId - FIRST_READ);
    const count = await readRecords(current, from);
    current.complete = from === 0;
    check('history', count ? 'ok' : 'failed', count ? `${count.toLocaleString()} records` : 'Empty');
    show();
    if (count) say('Connected.');
    else if (state.recording) say('Connected, but the watch has no stored records yet.');
    else say("Connected, but Galaxios isn't recording health data. Turn that on in Galaxios on the watch.", true);
  }

  async function listenToHeartRate(current, server) {
    const service = await server.getPrimaryService('heart_rate');
    const sensor = await service.getCharacteristic('heart_rate_measurement');
    stopped(current);
    sensor.addEventListener('characteristicvaluechanged', event => {
      const value = Watch.parseHeartRate(event.target.value);
      if (!value) return;
      if (bpm === null) check('live', 'ok', 'Received');
      bpm = value;
      show();
    }, { signal: current.events.signal });
    await sensor.startNotifications();
    if (bpm === null) check('live', '', 'Waiting for a reading');
  }

  async function run(start) {
    const before = session;
    try {
      await start();
    } catch (error) {
      // Stopped on purpose, or failed because it was: the page already says so
      if (error instanceof Stopped || (before && session !== before)) return;
      note(describe(error));
      end(explain(error), true);
    }
  }

  const choose = everything => run(async () => {
    say('Choose your watch.');
    const optionalServices = [Watch.UUID.service, 'heart_rate'];
    const device = await bluetooth.requestDevice(everything
      ? { acceptAllDevices: true, optionalServices }
      : { filters: [{ namePrefix: 'Galaxy Watch' }, { namePrefix: 'Galaxios' }], optionalServices });
    await open(device, true);
  });

  // --- What it shows -------------------------------------------------------------------------

  const number = (value, digits = 0) =>
    value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const duration = hours => { const minutes = Math.round(hours * 60); return `${Math.floor(minutes / 60)}h ${minutes % 60}m`; };

  function show() {
    $('results').hidden = false;
    const daily = key => archive.daily(key, 60).reverse(), beats = daily('heart');
    const [steps, distance, floors, sleep] = ['steps', 'distance', 'floors', 'sleep'].map(key => daily(key).map(day => day.high));
    const days = beats.map((beat, i) => ({ ...beat, steps: steps[i], distance: distance[i], floors: floors[i], sleep: sleep[i] }))
      .filter(day => [day.high, day.steps, day.distance, day.floors, day.sleep].some(value => value !== null));
    const facts = [];
    if (details) {
      facts.push(['Steps', number(details.steps)], ['Distance', `${number(details.distanceM / 1000, 2)} km`],
        ['Floors', number(details.floors)], ['Calories', `${number(details.kcal)} kcal`]);
    }
    if (sleep[0]) facts.push(['Sleep', duration(sleep[0])]);
    if (bpm !== null) facts.push(['Heart rate, live', `${bpm} bpm`]);
    else if (details?.bpm) {
      const time = new Date(details.bpmAt * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      facts.push([`Heart rate, ${time}`, `${details.bpm} bpm`]);
    }
    const battery = session?.state?.battery;
    if (battery != null) facts.push(['Watch battery', `${battery}%`]);
    $('today').replaceChildren(...facts.map(([label, value]) => {
      const group = document.createElement('div');
      group.append(Object.assign(document.createElement('dt'), { textContent: label }),
        Object.assign(document.createElement('dd'), { textContent: value }));
      return group;
    }));

    $('days').replaceChildren(...days.map(day => {
      const row = document.createElement('tr');
      const name = new Date(day.start * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      const cells = [number(day.steps ?? 0), number(day.distance ?? 0, 1), number(day.floors ?? 0),
        day.sleep ? duration(day.sleep) : '–', day.high === null ? '–' : `${number(day.low)}–${number(day.high)}`];
      row.append(Object.assign(document.createElement('th'), { scope: 'row', textContent: name }),
        ...cells.map(textContent => Object.assign(document.createElement('td'), { textContent })));
      return row;
    }));
    const complete = session?.complete;
    $('coverage').textContent = !days.length ? 'No records loaded yet.'
      : complete ? 'Everything stored on the watch is shown.'
        : 'Only the newest records are loaded, so the oldest day shown may be incomplete.';
    $('all').hidden = !!complete;
  }

  // --- Buttons -------------------------------------------------------------------------------

  $('connect').onclick = () => choose(false);
  $('any').onclick = () => choose(true);
  $('stop').onclick = () => end('Disconnected.');
  $('all').onclick = () => run(async () => {
    const current = session;
    say('Reading everything. This can take a few minutes; keep this page open.');
    const count = await readRecords(current, 0);
    current.complete = true;
    check('history', 'ok', `${count.toLocaleString()} records`);
    show();
    say('Connected.');
  });
  $('copy').onclick = async () => {
    const report = [`Watch test report${demo ? ' (DEMO)' : ''}`, navigator.userAgent, ...log].join('\n');
    try {
      await navigator.clipboard.writeText(report);
      $('copy').textContent = 'Copied';
    } catch {
      window.prompt('Copy this report:', report);
    }
    setTimeout(() => { $('copy').textContent = 'Copy test report'; }, 2000);
  };
  window.addEventListener('pagehide', () => { if (session) end('Disconnected.'); });

  // --- Start ---------------------------------------------------------------------------------

  // An extension can add Bluetooth to the page a moment after it loads
  for (let i = 0; i < 10 && !bluetooth?.requestDevice; i++) {
    await wait(200);
    if (!demo) bluetooth = navigator.bluetooth;
  }
  if (!bluetooth?.requestDevice) {
    if (!isSecureContext) $('setup-text').textContent = 'Bluetooth only works when this page is opened through a secure (https) address.';
    $('setup').hidden = false;
    check('bluetooth', 'failed', isSecureContext ? 'No' : 'Needs https');
    return buttons();
  }
  check('bluetooth', 'ok', 'Yes');
  buttons();

  // Second visit: try the watch chosen last time, without asking again
  let known = [];
  try {
    known = await bluetooth.getDevices?.() ?? [];
  } catch (error) {
    note(`getDevices: ${describe(error)}`);
  }
  note(`remembered devices: ${known.length}`);
  if (known.length && !session) {
    await run(async () => {
      await open(known[0], false);
      check('remembered', 'ok', 'Yes');
    });
    if (!session) check('remembered', 'failed', 'Failed');
  } else if (!known.length) {
    check('remembered', '', 'Reload after connecting');
  }
})();
