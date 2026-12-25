// The Bluetooth connection to the watch: connects, fetches what's new, and stays up to date.
// It only ever asks for records. It never tells the watch they arrived, so Galaxios's own
// iPhone app would still get everything.
(function (root) {
  'use strict';

  const CONNECT_MS = 25_000;
  const STEP_MS = 15_000;
  const QUIET_MS = 15_000;
  const PAIRING_TRIES = 15;
  const PAIRING_MS = 2000;
  const SAVE_EVERY = 500;
  const PACKET = 180; // fits every iPhone's Bluetooth packets
  const RETRY_MS = [1500, 5000];

  const wait = ms => new Promise(done => setTimeout(done, ms));
  /** Disconnected on purpose, or replaced by a newer connection: not a failure. */
  class Stopped extends Error {}
  class Refused extends Error {}
  class Lost extends Error {}

  function within(ms, promise, what) {
    let timer;
    const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${what} took too long`)), ms); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  }

  /**
   * phase: 'idle' (no watch chosen yet), 'connecting', 'pairing', 'syncing', 'connected', 'away'.
   * save(records, position) must store both together. position(storeId) is the last record saved.
   */
  class WatchLink {
    constructor({ bluetooth, position, save, changed, message, ready }) {
      Object.assign(this, { bluetooth, position, save, changed, message, ready });
      this.canTalk = false; // the watch takes commands
      this.fetched = null; // { count, at }: what the last look for news brought
      this.phase = 'idle';
      this.problem = null;
      this.status = null;
      this.details = null;
      this.bpm = null;
      this.device = null;
      this.session = null;
      this.attempts = 0;
    }

    /** While trying again and again, the last problem stays on screen. */
    set(phase, problem = phase !== 'connected' && this.attempts > 1 ? this.problem : null) {
      this.phase = phase;
      this.problem = problem;
      this.changed();
    }

    /** Finds the watch chosen on an earlier visit. */
    async remembered() {
      let devices = [];
      try { devices = await this.bluetooth.getDevices?.() ?? []; } catch { /* choose again */ }
      this.device ??= devices.find(device => /^Gala/.test(device.name ?? '')) ?? devices[0] ?? null;
      return !!this.device;
    }

    /** Must be called straight from a tap. */
    async choose(everything = false) {
      const optionalServices = [Watch.UUID.service, 'heart_rate'];
      let device;
      try {
        device = await this.bluetooth.requestDevice(everything
          ? { acceptAllDevices: true, optionalServices }
          : { filters: [{ namePrefix: 'Galaxy Watch' }, { namePrefix: 'Galaxios' }], optionalServices });
      } catch (error) {
        this.set(this.device ? 'away' : 'idle', this.explain(error, true));
        return;
      }
      this.device = device;
      await this.connect();
    }

    /** Connects to the known watch. Does nothing if that's already under way. */
    async connect({ retry = false } = {}) {
      if (!this.device || this.session) return;
      clearTimeout(this.retry);
      if (!retry) this.attempts = 0;
      const session = { events: new AbortController() };
      this.session = session;
      this.set('connecting');
      try {
        await this.open(session);
        this.attempts = 0;
      } catch (error) {
        if (error instanceof Stopped || this.session !== session) return;
        console.warn('Watch connection:', error);
        this.close();
        this.lost(this.explain(error), !(error instanceof Refused));
      }
    }

    /** The link is gone. Tries again a few times while the page is open, then waits for a tap. */
    lost(problem, retry = true) {
      const again = retry && document.visibilityState === 'visible' && this.attempts < RETRY_MS.length;
      // One dropout is normal, so only the second in a row gets a message
      this.set(again ? 'connecting' : 'away', again && !this.attempts ? null : problem);
      if (again) this.retry = setTimeout(() => this.connect({ retry: true }), RETRY_MS[this.attempts++]);
    }

    close() {
      const session = this.session;
      clearTimeout(this.retry);
      this.session = null;
      this.bpm = null;
      this.canTalk = false;
      session?.events.abort();
      try { this.device?.gatt?.disconnect(); } catch { /* already gone */ }
    }

    disconnect() {
      this.close();
      if (this.phase !== 'idle') this.set('away');
    }

    check(session) { if (this.session !== session) throw new Stopped(); }

    async open(session) {
      const { signal } = session.events;
      this.device.addEventListener('gattserverdisconnected', () => {
        if (this.session !== session) return;
        this.close();
        this.lost(this.explain(new Error('Disconnected')));
      }, { signal });

      const step = async (promise, what, ms = STEP_MS) => {
        const result = await within(ms, promise, what);
        this.check(session);
        return result;
      };
      const server = await step(this.device.gatt.connect(), 'Connecting', CONNECT_MS);
      const service = await step(server.getPrimaryService(Watch.UUID.service), 'Finding Galaxios');
      const [status, data, control, details] = await step(Promise.all(
        ['status', 'data', 'control', 'details'].map(name => service.getCharacteristic(Watch.UUID[name]))), 'Finding health data');
      Object.assign(session, { data, control, status, details });

      this.status = await this.readStatus(session, status);
      this.changed();
      await this.readDetails(session);

      data.addEventListener('beacio:overflow', () => { session.gap = true; }, { signal });
      data.addEventListener('characteristicvaluechanged', event => session.frame?.(event.target.value), { signal });
      await step(data.startNotifications(), 'Starting the transfer');
      await this.sync(session);
      this.attempts = 0;

      status.addEventListener('characteristicvaluechanged', event => {
        const next = Watch.parseStatus(event.target.value);
        if (!next || this.session !== session) return;
        this.status = next;
        this.changed();
        this.sync(session).catch(error => this.broke(session, error));
      }, { signal });
      await step(status.startNotifications(), 'Following the watch');
      await this.followHeartRate(session, server).catch(error => {
        this.check(session);
        console.warn('Live heart rate:', error); // the history still has it, a few minutes later
      });
      await this.openMessages(session, service).catch(error => {
        this.check(session);
        console.warn('Watch commands:', error); // an older Galaxios: health data works without them
      });
    }

    broke(session, error) {
      if (error instanceof Stopped || this.session !== session) return;
      console.warn('Watch update:', error);
      this.close();
      this.lost(this.explain(error));
    }

    /** One request to the watch at a time. */
    turn(session, work) {
      const result = (session.queue ?? Promise.resolve()).then(() => {
        this.check(session);
        return within(STEP_MS, work(), 'The watch');
      });
      session.queue = result.catch(() => {});
      return result;
    }

    /** Facts such as storage and battery temperature. Nice to have. */
    async readDetails(session) {
      try {
        const value = await this.turn(session, () => session.details.readValue());
        this.details = JSON.parse(new TextDecoder().decode(value));
      } catch (error) {
        this.check(session);
        console.warn('Watch details:', error);
      }
    }

    /** Looks for news right now, instead of waiting for the watch to announce it. */
    async refresh() {
      const session = this.session;
      if (!session) return this.connect();
      if (this.phase !== 'connected' || session.refreshing) return;
      session.refreshing = true;
      try {
        const status = Watch.parseStatus(await this.turn(session, () => session.status.readValue()));
        this.check(session);
        if (status) this.status = status;
        await this.readDetails(session);
        await this.sync(session);
        this.changed();
      } catch (error) {
        this.broke(session, error);
      } finally {
        session.refreshing = false;
      }
    }

    // --- Commands and answers, as JSON ---------------------------------------------------------

    async openMessages(session, service) {
      const [toWatch, fromWatch] = [await service.getCharacteristic(Watch.UUID.toWatch), await service.getCharacteristic(Watch.UUID.fromWatch)];
      this.check(session);
      const joiner = new Watch.Joiner(), { signal } = session.events;
      fromWatch.addEventListener('beacio:overflow', () => joiner.reset(), { signal });
      fromWatch.addEventListener('characteristicvaluechanged', event => {
        const whole = joiner.add(event.target.value);
        if (whole) this.message(whole);
      }, { signal });
      await this.turn(session, () => fromWatch.startNotifications());
      this.check(session);
      session.toWatch = toWatch;
      this.canTalk = true;
      this.changed();
      this.ready();
    }

    /** Resolves to whether the watch got it. */
    async send(kind, values = {}) {
      const session = this.session;
      if (!session?.toWatch) return false;
      const bytes = new TextEncoder().encode(JSON.stringify({ t: kind, ...values }));
      try {
        // All pieces in one turn: they must arrive one after another
        await this.turn(session, async () => {
          for (const piece of Watch.split(bytes, PACKET)) await session.toWatch.writeValueWithResponse(piece);
        });
        return true;
      } catch (error) {
        console.warn(`Sending ${kind}:`, error);
        return false;
      }
    }

    /** The watch refuses until the iPhone is paired, so keep asking while that happens. */
    async readStatus(session, characteristic) {
      for (let attempt = 1; ; attempt++) {
        try {
          const status = Watch.parseStatus(await within(STEP_MS, characteristic.readValue(), 'Reading the watch'));
          this.check(session);
          if (!status) throw new Error('Unknown status format');
          return status;
        } catch (error) {
          this.check(session);
          if (attempt >= PAIRING_TRIES) throw new Refused(error?.message);
          if (this.phase !== 'pairing') this.set('pairing');
          await wait(PAIRING_MS);
          this.check(session);
        }
      }
    }

    /** Fetches everything newer than what's saved. Only one at a time; news meanwhile is fetched after. */
    async sync(session) {
      if (session.syncing) return;
      session.syncing = true;
      const before = this.received ?? 0;
      try {
        for (;;) {
          const { storeId, newestId } = this.status;
          const from = await this.position(storeId);
          this.check(session);
          // After a reinstall that kept its id, the numbers start over
          const after = from > newestId ? 0 : from;
          if (after >= newestId) break;
          this.set('syncing');
          await this.read(session, storeId, after, newestId);
        }
        this.fetched = { count: (this.received ?? 0) - before, at: Date.now() };
        this.set('connected');
      } finally {
        session.syncing = false;
      }
    }

    async read(session, storeId, after, newestId) {
      session.gap = false;
      let waiting = [], reached = after, saving = Promise.resolve(), timer, abort;
      const flush = position => {
        const records = waiting;
        waiting = [];
        saving = saving.then(() => this.save(records, { storeId, lastId: position }));
        return saving;
      };
      try {
        const finished = new Promise((done, reject) => {
          // Nothing that comes after a loss may be saved: the position would skip what's missing.
          // The connection starts afresh instead, and continues from the last good record
          const fail = error => {
            session.frame = null;
            reject(error);
          };
          const alive = () => {
            clearTimeout(timer);
            timer = setTimeout(() => fail(new Error('The watch went quiet')), QUIET_MS);
          };
          abort = () => fail(new Stopped());
          session.events.signal.addEventListener('abort', abort);
          session.frame = view => {
            alive();
            const frame = Watch.parseFrame(view);
            if (!frame || session.gap) return fail(new Lost());
            if (frame.kind === 'end') return done();
            waiting.push(...frame.records);
            this.received = (this.received ?? 0) + frame.records.length;
            reached = Math.max(reached, frame.lastId);
            if (waiting.length >= SAVE_EVERY) flush(reached).catch(fail);
          };
          alive();
        });
        finished.catch(() => {}); // handled where it's awaited
        await this.turn(session, () => session.control.writeValueWithResponse(Watch.readAfter(after)));
        await finished;
        // Numbers up to newestId that didn't come were deleted on the watch: don't ask again
        await flush(Math.max(reached, newestId));
        this.check(session);
      } catch (error) {
        // Whatever arrived in full is worth keeping, also when the link drops
        if (waiting.length && !session.gap) await flush(reached).catch(() => {});
        await saving.catch(() => {});
        throw error;
      } finally {
        clearTimeout(timer);
        session.frame = null;
        session.events.signal.removeEventListener('abort', abort);
      }
    }

    async followHeartRate(session, server) {
      // Galaxios's own, and that of any other app on the watch that sends it, perhaps faster
      const services = await server.getPrimaryServices?.('heart_rate').catch(() => null)
        ?? [await server.getPrimaryService('heart_rate')];
      for (const service of services) {
        const sensor = await service.getCharacteristic('heart_rate_measurement');
        this.check(session);
        sensor.addEventListener('characteristicvaluechanged', event => {
          const value = Watch.parseHeartRate(event.target.value);
          if (!value) return;
          this.bpm = { value, at: Date.now() };
          this.changed();
        }, { signal: session.events.signal });
        await this.turn(session, () => sensor.startNotifications());
      }
    }

    /** What went wrong, in words, or null if there's nothing to say. */
    explain(error, choosing = false) {
      const text = error?.message ?? '';
      if (/not enabled Web Bluetooth/i.test(text)) {
        return "Turn on beacio for this website: tap the menu button in Safari's address bar, choose beacio, then Enable Web Bluetooth.";
      }
      if (/reload this page|activation timed out/i.test(text)) return 'Reload this page, then try again.';
      if (choosing && error?.name === 'NotFoundError') return null; // closed the list
      if (error instanceof Refused) {
        return "The watch won't share health data with this iPhone. Check in Settings > Bluetooth that it's paired.";
      }
      if (error?.name === 'QuotaExceededError') return "This iPhone is out of space, so new data can't be saved.";
      if (error?.name === 'NotFoundError') return 'Open Galaxios on the watch, then try again.';
      if (error?.name === 'SecurityError' || error?.name === 'NotAllowedError') {
        return 'Bluetooth is blocked. Check that Safari and beacio are allowed to use it.';
      }
      return 'Keep the watch close with Bluetooth on, then try again.';
    }
  }

  root.WatchLink = WatchLink;
})(self);
