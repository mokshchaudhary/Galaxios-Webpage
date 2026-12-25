// Apple Health: a website can't write to it, but Apple's Shortcuts app can. This page hands new
// numbers to a shortcut the user made once, and remembers what was handed over.
(function (root) {
  'use strict';

  const NAME = 'Watch to Health';
  const KINDS = {
    heart: { title: 'Heart Rate', type: 'heartRate' }, sleep: { title: 'Sleep', type: 'sleep' },
    steps: { title: 'Steps', type: 'steps' }, distance: { title: 'Distance', type: 'distance' }, floors: { title: 'Flights Climbed', type: 'floors' },
    workouts: { title: 'Workouts', type: 'workouts' },
  };
  const HOUR = 3600_000;
  const BATCH = 400; // Shortcuts saves one at a time, and the link it's given has to stay short

  // The names Apple uses for what Galaxios can record
  const SPORTS = {
    'Outdoor Run': 'Running', 'Indoor Run': 'Running', 'Outdoor Walk': 'Walking', 'Outdoor Cycle': 'Cycling', 'Indoor Cycle': 'Cycling',
    Hiking: 'Hiking', Strength: 'Traditional Strength Training', HIIT: 'High Intensity Interval Training', Yoga: 'Yoga',
  };

  const hourOf = seconds => new Date(seconds * 1000).setMinutes(0, 0, 0) / 1000;

  /**
   * What Health should get, oldest first, up to `until`: ten-minute averages of the heart rate,
   * totals per hour, and nights. { kind, start, end, value }, only slots that are over.
   */
  function entries(records, kind, until) {
    if (kind === 'workouts') { // whole once they're here, so these don't wait
      return [...records].filter(w => w.active > 0).sort((a, b) => a.start - b.start).map(w => ({
        kind, start: w.start, end: Math.max(w.end, w.start + 1),
        workout: { t: SPORTS[w.sport] ?? 'Other', s: w.active, k: Math.max(0, Math.round(w.kcal)), d: Math.max(0, +(w.distance / 1000).toFixed(2)) },
      }));
    }
    if (kind === 'sleep') {
      const nights = [];
      for (const { start, end } of [...records].sort((a, b) => a.start - b.start)) {
        const last = nights.at(-1);
        if (last && start <= last.end) last.end = Math.max(last.end, end);
        else if (end > start) nights.push({ kind, start, end });
      }
      return nights.filter(night => night.end <= until);
    }
    const slots = new Map(), length = kind === 'heart' ? 600 : 3600;
    for (const { start, value } of records) {
      const from = kind === 'heart' ? start - start % 600 : hourOf(start);
      const slot = slots.get(from) ?? slots.set(from, { sum: 0, count: 0 }).get(from);
      slot.sum += value;
      slot.count++;
    }
    const amount = { heart: s => Math.round(s.sum / s.count), distance: s => +(s.sum / 1000).toFixed(3) }[kind] ?? (s => Math.round(s.sum));
    return [...slots].map(([start, slot]) => ({ kind, start, end: start + length, value: amount(slot) }))
      .filter(entry => entry.end <= until && entry.value > 0).sort((a, b) => a.start - b.start);
  }

  /**
   * The next part to hand over, and what counts as sent once it has arrived.
   * way: 'test' (the newest of each kind), 'new' (after what was sent) or 'earlier' (before it).
   */
  function plan(byType, on, sent, until, way) {
    const all = on.flatMap(kind => {
      const list = entries(byType[KINDS[kind].type].values(), kind, until), range = sent[kind];
      if (way === 'test') return list.slice(-1);
      if (!range) return [];
      return list.filter(entry => (way === 'new' ? entry.start >= range.to : entry.end <= range.from));
    });
    all.sort((a, b) => (way === 'earlier' ? b.end - a.end : a.start - b.start));
    const part = all.slice(0, BATCH), after = { ...sent };
    if (way === 'test') for (const kind of on) after[kind] = kind === 'workouts' ? { from: 0, to: 0 } : { from: until, to: until };
    for (const { kind, start, end } of part) {
      const range = way === 'test' ? { from: start, to: end } : after[kind];
      after[kind] = { from: Math.min(range.from, start), to: Math.max(range.to, end) };
    }
    return { part, left: all.length - part.length, after };
  }

  const two = n => String(n).padStart(2, '0');
  function stamp(seconds) {
    const d = new Date(seconds * 1000);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }
  /** What the shortcut reads: a list per kind, with v for the value, a for the start and b for the end.
   *  A workout has t for its type, s for the seconds, k for kcal and d for km. */
  function toText(part) {
    const lists = Object.fromEntries(Object.keys(KINDS).map(kind => [kind, []]));
    for (const { kind, start, end, value, workout } of part) {
      lists[kind].push(workout ? { ...workout, a: stamp(start) } : { ...(value !== undefined && { v: value }), a: stamp(start), ...(kind !== 'heart' && { b: stamp(end) }) });
    }
    return JSON.stringify(lists);
  }
  const linkFor = part => `shortcuts://run-shortcut?name=${encodeURIComponent(NAME)}&input=text&text=${encodeURIComponent(toText(part))}`;

  /** Whether to hand over by itself now: set up, nothing waiting for an answer, and at most once an hour. */
  const due = ({ auto = true, sent = {}, pending, triedAt = 0 }, now) =>
    auto && !pending && Object.keys(sent).length > 0 && Math.abs(now - triedAt) >= HOUR;

  function HealthPage({ $, facts, archive, workouts, save, number, moment, demo }) {
    const { el } = Draw;
    const state = () => ({ on: ['heart', 'sleep'], sent: {}, pending: null, auto: true, ...facts().health });
    const keep = changes => save({ health: { ...state(), ...changes } });
    const tested = () => Object.keys(state().sent).length > 0;
    // Readings can come in late, so the newest half hour waits for the next time
    const until = () => Math.floor(Math.min(Date.now(), facts().fetched?.at ?? 0) / 1000) - 1800;
    const next = way => { const { on, sent } = state(); return plan({ ...archive.byType, workouts: workouts() }, on, sent, until(), way); };
    const plural = n => `${number(n)} ${n === 1 ? 'entry' : 'entries'}`;

    /** One line for the list in My Watch. */
    function note() {
      const { auto, pending, last } = state();
      if (pending) return 'Did the last one arrive? Tap to answer';
      if (!tested()) return 'Not set up yet';
      return `${auto ? 'Syncs automatically' : 'Automatic sync is off'}${last ? `. Last sync ${moment(last.at)}` : ''}`;
    }

    function draw() {
      const { on, pending, auto, last } = state(), first = !tested();
      const fresh = next(first ? 'test' : 'new'), old = first ? null : next('earlier');
      $('a-ask').hidden = !pending;
      $('a-question').textContent = pending?.way === 'test'
        ? 'Open the Health app and look for the test. Is it there, at the right time?' : `Did the shortcut finish without an error? It had ${plural(pending?.count ?? 0)}.`;
      $('a-send').hidden = $('a-earlier').hidden = !!pending;
      $('a-send').textContent = first ? 'Send a Test' : 'Send to Apple Health';
      $('a-send').disabled = !fresh.part.length;
      $('a-state').textContent = pending ? 'Waiting for your answer above.'
        : !on.length ? 'Turn on something to send first.'
          : first ? (fresh.part.length ? `Sends only the newest of each: ${fresh.part.map(e => `${KINDS[e.kind].title} from ${moment(e.start * 1000)}`).join(', ')}.` : 'Connect your watch first, so there is something to send.')
            : fresh.part.length ? `${plural(fresh.part.length + fresh.left)} new since the last time.${fresh.left ? ` The first ${number(fresh.part.length)} go now.` : ''}` : 'Nothing new to send yet.';
      if (!pending) $('a-earlier').hidden = !old?.part.length;
      if (old?.part.length) $('a-earlier').textContent = `Send ${number(old.part.length)} of ${plural(old.part.length + old.left)} from before`;
      $('a-auto').checked = auto && !first;
      $('a-auto').disabled = first;
      $('a-auto-note').textContent = first ? 'Starts once your test has arrived.'
        : 'After your watch updates, at most once an hour while this website is open. Shortcuts opens for a moment each time.';
      $('a-last').hidden = $('a-undo').hidden = !last || !!pending;
      if (last) $('a-last').textContent = `Last automatic sync: ${plural(last.count)}, ${moment(last.at)}.`;
      for (const input of $('a-kinds').querySelectorAll('input')) input.checked = on.includes(input.dataset.kind);
      $('a-more').hidden = first || on.includes('workouts');
      $('a-demo').hidden = !demo;
    }

    /** Straight from the tap, or Safari won't open the other app. */
    function send(way) {
      const { part, after } = next(way);
      if (!part.length) return;
      if (demo) root.HealthPage.last = linkFor(part); // made-up numbers must never reach the real Health app
      else location.href = linkFor(part);
      keep({ pending: { way, count: part.length, after } });
    }
    // --- By itself ---

    let missed = false; // Safari didn't open Shortcuts, so a tap has to
    let left = false; // whether this page went to the background since the last try
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') left = true; });
    const strip = () => { $('ready').hidden = !missed || !!state().pending || !next('new').part.length; };

    /**
     * Counts as sent once Safari makes way for Shortcuts. It's written down first, since Safari may
     * drop the page in the background, and taken back if nothing opened.
     */
    async function sync(tapped) {
      const { part, after } = next('new'), { sent: before, last } = state();
      if (!part.length) return;
      left = missed = false;
      const saved = keep({ sent: after, triedAt: Date.now(), last: { at: Date.now(), count: part.length, before } });
      if (!tapped) await saved; // a tap has to open it at once
      if (demo) root.HealthPage.last = linkFor(part);
      else location.href = linkFor(part);
      strip();
      await new Promise(done => setTimeout(done, root.HealthPage.patience));
      if (left) return;
      missed = true;
      await keep({ sent: { ...state().sent, ...before }, last: last ?? null });
      strip();
    }
    /** After every update from the watch. */
    function updated() {
      if (document.visibilityState === 'visible' && due(state(), Date.now())) return sync(false);
      strip();
    }
    $('ready-send').onclick = () => sync(true);
    $('a-auto').onchange = event => { missed = false; strip(); keep({ auto: event.target.checked }); };
    $('a-undo').onclick = () => { // it's new again, for the button above or the next time
      const { sent, last } = state();
      if (last) keep({ sent: { ...sent, ...last.before }, last: null });
    };

    $('a-send').onclick = () => send(tested() ? 'new' : 'test');
    $('a-earlier').onclick = () => send('earlier');
    $('a-yes').onclick = () => { const { pending } = state(); if (pending) keep({ sent: { ...state().sent, ...pending.after }, pending: null, last: null }); };
    $('a-no').onclick = () => keep({ pending: null });
    $('a-kinds').append(...Object.entries(KINDS).map(([kind, { title }]) => el('label', { class: 'switch' }, el('span', {}, title),
      el('input', { type: 'checkbox', role: 'switch', 'data-kind': kind }))));
    $('a-kinds').onchange = event => {
      const { kind } = event.target.dataset, { on, sent } = state(), now = until();
      if (!event.target.checked) return keep({ on: on.filter(k => k !== kind) });
      if (kind === 'workouts') { // the newest one goes first, to see that it arrives
        const newest = entries(workouts(), kind).at(-1)?.start ?? 0;
        return keep({ on: [...on, kind], ...(tested() && !sent[kind] && { sent: { ...sent, [kind]: { from: newest, to: newest } } }) });
      }
      // Turned on later: from now on by itself, and what came before with the other button
      keep({ on: Object.keys(KINDS).filter(k => k === kind || on.includes(k)), ...(tested() && !sent[kind] && { sent: { ...sent, [kind]: { from: now, to: now } } }) });
    };
    const copies = (id, text) => {
      const label = $(id).textContent;
      $(id).onclick = async () => {
        try { await navigator.clipboard.writeText(text()); $(id).textContent = 'Copied'; } catch { $(id).textContent = "Couldn't copy"; }
        setTimeout(() => { $(id).textContent = label; }, 2500);
      };
    };
    copies('a-copy', () => NAME);
    copies('a-words', () => [...$('a-text').children].map(p => p.textContent).join('\n\n'));
    copies('a-change', () => `Add this at the end, just before Safari is opened. Keep everything else as it is.\n\n${$('a-workouts').textContent}`);
    return { draw, note, updated, open: () => { $('a-setup').open = !tested(); } };
  }

  root.HealthPage = HealthPage;
  // patience: how long Safari's own question about opening Shortcuts may take, in ms
  Object.assign(HealthPage, { entries, plan, toText, linkFor, due, patience: 15_000 });
  if (typeof module !== 'undefined') module.exports = HealthPage;
})(typeof self !== 'undefined' ? self : globalThis);
