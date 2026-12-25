// The website: Summary, one page per kind of data, and History. Workouts and My Watch have their
// own files. Cards as in Galaxios's iPhone app.
(async () => {
  'use strict';
  const { METRICS, Archive, ticks, toBackup, fromBackup, isGoal, toCsv } = Metrics;
  const { el, svg, mark, W, H, PLOT, TOP, BASE } = Draw;
  const $ = id => document.getElementById(id);
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const demo = new URLSearchParams(location.search).has('demo');

  if (demo) {
    await new Promise((loaded, failed) => {
      const script = document.createElement('script');
      Object.assign(script, { src: 'simulated-watch.js', onload: loaded, onerror: failed });
      document.head.append(script);
    });
    $('demo').hidden = false;
    $('checks').href = 'check.html?demo';
  }

  // --- What's saved --------------------------------------------------------------------------

  const archive = new Archive();
  let facts = {}, store = null;
  try {
    store = await Store.open(demo ? 'watch-demo' : 'watch-health');
    const saved = await store.load();
    archive.add(saved.records);
    facts = saved.facts;
  } catch (error) {
    console.warn('Saved history:', error);
    $('storage').textContent = "Safari isn't letting this page save anything, so your history is only here until you close it. This happens in Private Browsing.";
    $('storage').hidden = false;
  }

  /** Records and facts, on disk first. Without a disk they stay in memory. */
  async function save(records, changes = {}) {
    await store?.save(records, changes);
    Object.assign(facts, changes);
    if (records.length) archive.add(records);
    draw();
  }
  const goal = () => (isGoal(facts.goal) ? facts.goal : 8000);

  // --- Words and numbers -----------------------------------------------------------------------

  const number = (value, digits = 0) => value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const text = (key, value) => (value === null ? '--' : number(value, METRICS[key].digits));
  const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;
  const clock = ms => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const dateText = (ms, options) => new Date(ms).toLocaleDateString(undefined, options);
  const daysAgo = ms => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);

  /** "13:45", "yesterday, 13:45" or "20 Dec, 13:45". */
  function moment(ms) {
    const days = daysAgo(ms);
    return `${days <= 0 ? '' : days === 1 ? 'yesterday, ' : `${dateText(ms, { day: 'numeric', month: 'short' })}, `}${clock(ms)}`;
  }

  function ago(ms) {
    const minutes = Math.floor((Date.now() - ms) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
    if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
    return dateText(ms, { day: 'numeric', month: 'short' });
  }

  // --- The watch -------------------------------------------------------------------------------

  let bluetooth = demo ? window.SimulatedBluetooth : navigator.bluetooth;
  let supported = null; // not known yet
  let seenSaved = 0, noted = null;
  const link = new WatchLink({
    bluetooth,
    ready: () => link.send('hello', isGoal(facts.goal) ? { goal: facts.goal } : {}), // the watch answers with new workouts
    message(bytes) {
      if (bytes[0] === 0x57) return keepWorkout(bytes);
      let json;
      try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { return; } // pictures and files aren't for this page
      myWatch.hear(json);
    },
    position: async storeId => facts[`position:${storeId}`] ?? 0,
    save: (records, { storeId, lastId }) => save(records, { [`position:${storeId}`]: lastId }),
    changed() {
      const { status, device, phase } = link;
      if (status && (phase === 'syncing' || phase === 'connected')) {
        const watch = {
          name: (device?.name ?? '').replace(/\s*\([^)]*\)\s*$/, '') || 'Galaxy Watch',
          battery: status.battery, charging: status.charging, onWrist: status.onWrist, seenAt: Date.now(),
        };
        facts.watch = watch;
        if (link.details) facts.details = link.details;
        if (Date.now() - seenSaved > 5000) {
          seenSaved = Date.now();
          store?.save([], { watch, ...(link.details && { details: link.details }) }).catch(error => console.warn('Saving:', error));
        }
      }
      if (phase === 'connected' && link.fetched && link.fetched !== noted) {
        noted = link.fetched;
        // An update that brought something stays on the History page until the next that does
        const kept = noted.count || !facts.fetched ? save([], { fetched: noted }) : Promise.resolve();
        kept.then(() => health.updated()).catch(error => console.warn('Saving:', error));
      }
      draw();
    },
  });

  /** Saved for good before the watch is told, so it never has to send a workout twice. */
  async function keepWorkout(bytes) {
    const workout = Watch.parseWorkout(bytes);
    if (!workout) return;
    try {
      await save([], { [workouts.PREFIX + workout.start]: bytes });
      if (store) link.send('ack', { id: workout.start });
    } catch (error) {
      console.warn('Saving a workout:', error);
    }
  }

  function caption() {
    const { watch } = facts;
    if (!watch) return 'Not connected yet';
    if (link.phase === 'connected' || link.phase === 'syncing') {
      return watch.charging ? 'Charging' : watch.onWrist === false ? 'Not being worn' : watch.onWrist ? 'On your wrist' : 'Connected';
    }
    return `As of ${moment(watch.seenAt)}`;
  }

  /** The line under the title, on every page. */
  let answer = null; // what a press on Refresh brought, for a few seconds
  function drawStatus() {
    const { phase } = link, on = phase === 'connected' || phase === 'syncing', at = link.fetched?.at ?? facts.fetched?.at;
    $('dot').classList.toggle('on', on);
    const text = answer ?? {
      connecting: 'Connecting…', pairing: 'Tap Pair if your iPhone asks', syncing: 'Fetching new records…',
      connected: `Updated ${clock(at ?? Date.now())}`,
    }[phase] ?? (at ? `As of ${moment(at).replace(/, .*/, '')}` : 'Not connected');
    if ($('status').textContent !== text) $('status').textContent = text;
    const busy = phase === 'syncing' || refreshing;
    $('refresh').lastElementChild.textContent = on ? '' : 'Connect'; // or else the round arrow
    $('refresh').firstElementChild.style.display = on ? '' : 'none';
    $('refresh').setAttribute('aria-label', on ? 'Refresh' : 'Connect');
    $('refresh').classList.toggle('busy', busy);
    $('refresh').hidden = !supported || (!on && phase !== 'away');
    $('refresh').disabled = busy;
  }
  let refreshing = false;
  /** Gets what's new from the watch. The page itself stays as it is. */
  async function refresh() {
    if (!link.session) return link.device ? link.connect() : undefined;
    if (refreshing || link.phase !== 'connected') return;
    refreshing = true;
    draw();
    await link.refresh();
    refreshing = false;
    if (link.phase === 'connected') {
      const { count } = link.fetched;
      answer = count ? `${plural(count, 'new record')}` : 'Nothing new yet';
      setTimeout(() => { answer = null; draw(); }, 4000);
    }
    draw();
  }
  $('refresh').onclick = refresh;
  PullToRefresh($('pull'), { ready: () => supported && link.device, refresh });

  function setRing(name, share, label) {
    const fill = $(`${name}-fill`), percent = Math.min(1, Math.max(0, share)) * 100;
    fill.style.strokeDasharray = `${percent} 100`;
    fill.classList.toggle('none', percent === 0); // a round cap would leave a dot
    $(`${name}-ring`).setAttribute('aria-label', label);
  }

  function drawSummary() {
    const { watch } = facts;
    const battery = watch?.battery ?? null;
    $('name').textContent = watch?.name ?? 'Galaxy Watch';
    $('battery').textContent = battery === null ? '--' : `${battery}%`;
    $('caption').textContent = caption();
    setRing('battery', (battery ?? 0) / 100, battery === null ? 'Watch battery unknown' : `Watch battery ${battery}%`);
    $('battery-fill').classList.toggle('low', battery !== null && battery <= 20);

    const resting = link.phase === 'idle' || link.phase === 'away';
    $('connect-box').hidden = supported === null || !(resting || link.problem);
    $('connect').hidden = $('choose').hidden = !supported || !resting;
    $('get-beacio').hidden = supported !== false || !isSecureContext;
    $('connect').textContent = link.device || watch ? 'Connect' : 'Connect Your Watch';
    $('choose').textContent = link.device ? 'Choose a different watch' : "My watch isn't in the list";
    $('problem').textContent = supported === false
      ? (isSecureContext
        ? "Safari needs the free beacio extension to use Bluetooth. Once it's installed, tap the menu button in the address bar, choose beacio, turn on Web Bluetooth for this website, then reload this page."
        : 'Bluetooth only works when this page is opened through its secure (https) address.')
      : link.problem ?? (watch ? '' : 'Open Galaxios on your watch and keep it close to this iPhone.');

    const steps = archive.today('steps');
    $('goal').textContent = `/${number(goal())}`;
    setRing('steps', (steps ?? 0) / goal(), `${Math.floor((steps ?? 0) / goal() * 100)}% of the ${number(goal())} step goal`);
    for (const key of ['steps', 'distance', 'floors', 'sleep', 'energy']) $(`v-${key}`).textContent = text(key, archive.today(key));
    $('c-sleep').textContent = archive.today('sleep') === null ? 'No data yet' : 'Last night';
    $('c-energy').textContent = archive.today('energy') === null ? 'No data yet' : 'Today';

    const beat = archive.latest('heart');
    const newest = link.bpm && link.bpm.at >= (beat?.start ?? 0) * 1000 ? link.bpm : beat && { value: beat.value, at: beat.start * 1000 };
    $('v-heart').textContent = text('heart', newest?.value ?? null);
    $('c-heart').textContent = !newest ? 'No data yet' : Date.now() - newest.at < 5000 ? 'Now' : ago(newest.at);
    const rate = archive.restingRate();
    $('v-resting').textContent = text('heart', rate);
    $('c-resting').textContent = rate === null ? 'Needs a day of data' : 'Estimate, 7 days';
  }

  // --- One kind of data ------------------------------------------------------------------------

  const periods = {}; // chosen per kind
  let back = 0; // how many days, weeks or months before the newest
  let touched = null; // start of the bar under the finger
  let chart = null;
  const periodOf = key => periods[key] ?? (key === 'sleep' ? 'week' : 'day');

  const SPAN = { day: 1, week: 7, month: 30 };
  function whenText(key, values) {
    const period = periodOf(key), first = values[0].start * 1000, last = values.at(-1).start * 1000;
    if (period === 'day') return back === 0 ? 'Today' : back === 1 ? 'Yesterday' : dateText(first, { weekday: 'short', day: 'numeric', month: 'short' });
    if (back === 0) return `Last ${SPAN[period]} days`;
    const options = { day: 'numeric', month: 'short' };
    return `${dateText(first, options)} – ${dateText(last, options)}`;
  }

  function valuesFor(key) {
    const period = periodOf(key), days = SPAN[period];
    if (period !== 'day') return archive.daily(key, days, Date.now(), back * days);
    return archive.hourly(key, new Date().setDate(new Date().getDate() - back));
  }

  const amount = (key, value) => (key === 'heart' && value.low !== value.high
    ? `${text(key, value.low)}–${text(key, value.high)}` : text(key, value.high));
  const slotName = (key, value) => (periodOf(key) === 'day'
    ? `${clock(value.start * 1000)}–${clock(value.end * 1000)}`
    : dateText(value.start * 1000, { weekday: 'short', day: 'numeric', month: 'short' }));

  function drawHeadline(key, values) {
    const day = periodOf(key) === 'day', filled = values.filter(v => v.high !== null);
    const one = values.find(v => v.start === touched);
    if (one) {
      $('d-over').textContent = slotName(key, one);
      $('d-value').textContent = one.high === null ? '--' : amount(key, one);
      return;
    }
    $('d-over').textContent = key === 'heart' ? 'Range' : day ? 'Total' : 'Daily average';
    if (!filled.length) { $('d-value').textContent = '--'; return; }
    const total = filled.reduce((sum, v) => sum + v.high, 0);
    $('d-value').textContent = key === 'heart'
      ? amount(key, { low: Math.min(...filled.map(v => v.low)), high: Math.max(...filled.map(v => v.high)) })
      : text(key, day ? total : total / filled.length);
  }

  function drawChart(key, values) {
    const box = $('chart'), period = periodOf(key), filled = values.filter(v => v.high !== null);
    chart = null;
    if (!filled.length) {
      box.replaceChildren(el('p', { class: 'empty' }, back ? 'No data from these days' : period === 'day' ? 'Nothing yet today' : 'No data yet'));
      return;
    }
    const heart = key === 'heart', goalLine = key === 'steps' && period !== 'day' ? goal() : null;
    const highest = Math.max(...filled.map(v => v.high), goalLine ?? 0);
    const marks = ticks(heart ? Math.max(0, Math.min(...filled.map(v => v.low)) - 5) : 0, highest || 1)
      .filter(value => METRICS[key].digits || Number.isInteger(value));
    const low = marks[0], high = marks.at(-1);
    const y = value => BASE - (value - low) / (high - low) * (BASE - TOP);
    const slot = PLOT / values.length, width = Math.min(24, Math.max(3, slot - (slot > 20 ? 14 : 3)));

    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
    for (const value of marks) {
      // The goal's own label wins where the two would touch
      const near = goalLine !== null && Math.abs(y(value) - y(goalLine)) < 15;
      const label = value >= 1000 ? `${number(value / 1000, value % 1000 ? 1 : 0)}k` : number(value, Number.isInteger(value) ? 0 : 1);
      root.append(...mark(y(value), near ? '' : label).filter(Boolean));
    }
    const bars = svg('g', {});
    values.forEach((value, i) => {
      const middle = (i + .5) * slot;
      if (value.high !== null && (heart || value.high > 0)) {
        const x = middle - width / 2, top = y(value.high);
        if (heart) {
          const height = Math.max(width, y(value.low) - top);
          bars.append(svg('rect', { class: 'bar', 'data-i': i, x, y: Math.min(top, BASE - height), width, height, rx: Math.min(4, width / 2) }));
        } else {
          const r = Math.min(4, width / 2, BASE - top);
          bars.append(svg('path', { class: 'bar', 'data-i': i, d: `M${x} ${BASE}V${top + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${BASE}Z` }));
        }
      }
      const date = new Date(value.start * 1000);
      const name = period === 'week' ? date.toLocaleDateString(undefined, { weekday: 'short' })
        : period === 'month' ? (i % 7 === 1 ? dateText(date, { day: 'numeric', month: 'short' }) : null)
          : i % 6 === 0 ? date.toLocaleTimeString(undefined, { hour: 'numeric' }) : null;
      if (name) root.append(svg('text', period === 'day' ? { x: i * slot, y: 211 } : i === 1 && period === 'month' ? { x: 0, y: 211 } : { x: middle, y: 211, 'text-anchor': 'middle' }, name));
    });
    root.append(bars);
    if (goalLine !== null) {
      root.append(svg('line', { class: 'goal-line', x1: 0, x2: PLOT, y1: y(goalLine), y2: y(goalLine) }));
      root.append(svg('text', { class: 'goal-text', x: W, y: y(goalLine) + 4.5, 'text-anchor': 'end' }, 'Goal'));
    }
    box.replaceChildren(root);
    chart = { key, values, root, bars, slot };
    showTouched();
  }

  /** Values read out by touching or pointing anywhere above or below a bar. */
  function showTouched() {
    if (!chart) return;
    const { key, values, bars } = chart;
    const index = values.findIndex(v => v.start === touched);
    bars.classList.toggle('touched', index >= 0);
    for (const bar of bars.children) bar.classList.toggle('on', +bar.dataset.i === index);
    drawHeadline(key, values);
  }
  function touch(event) {
    if (!chart) return;
    const frame = chart.root.getBoundingClientRect();
    const i = Math.floor((event.clientX - frame.left) / frame.width * W / chart.slot);
    touched = chart.values[i]?.start ?? null;
    showTouched();
  }
  const release = () => { touched = null; showTouched(); };
  $('chart').addEventListener('pointerdown', touch);
  $('chart').addEventListener('pointermove', touch);
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    // A tap keeps showing its bar, a mouse lets go when it leaves
    $('chart').addEventListener(type, event => { if (event.pointerType !== 'touch' ? type !== 'pointerup' : type === 'pointercancel') release(); });
  }
  document.addEventListener('pointerdown', event => { if (touched !== null && !$('chart').contains(event.target)) release(); });

  function drawTrends(key) {
    const recent = archive.weekAverage(key, Date.now(), 1), before = archive.weekAverage(key, Date.now(), 8);
    $('trends').hidden = recent === null;
    if (recent === null) return;
    const say = value => `${text(key, value)} ${METRICS[key].unit}`;
    const rows = [[key === 'heart' ? 'Resting Rate, Last 7 Days' : 'Last 7 Days', say(recent)]];
    if (before !== null) {
      rows.push(['7 Days Before', say(before)]);
      if (before > 0) {
        const change = Math.round((recent - before) / before * 100);
        rows.push(['Change', change === 0 ? 'About the same' : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}%`]);
      }
    }
    if (key === 'steps') {
      const reached = archive.daily('steps', 7, Date.now(), 1).filter(day => day.high >= goal() && day.high !== null).length;
      rows.push(['Goal Reached', `${reached} of 7 days`]);
    }
    $('trend-list').replaceChildren(...rows.map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value))));
    $('trend-foot').textContent = key === 'heart'
      ? "An estimate from each day's lowest readings. It isn't medical advice." : 'Daily averages, without today.';
  }

  function drawDetail(key) {
    const metric = METRICS[key], values = valuesFor(key);
    $('detail').className = key === 'steps' ? 'heart' : key === 'distance' || key === 'floors' ? 'energy' : key; // whose colours
    $('d-unit').textContent = metric.unit;
    for (const button of $('periods').children) {
      button.setAttribute('aria-pressed', String(button.dataset.period === periodOf(key)));
      button.hidden = key === 'sleep' && button.dataset.period === 'day'; // a night is one block
    }
    $('d-when').textContent = whenText(key, values);
    $('later').disabled = back === 0;
    let first = Infinity;
    for (const r of archive.byType[metric.type].values()) first = Math.min(first, r.start);
    $('earlier').disabled = values[0].start <= first;
    drawHeadline(key, values);
    drawChart(key, values);
    $('table').caption.textContent = `${metric.title}, ${periodOf(key)}`;
    $('table').tBodies[0].replaceChildren(...values.filter(v => v.high !== null).map(value =>
      el('tr', {}, el('th', { scope: 'row' }, slotName(key, value)), el('td', {}, `${amount(key, value)} ${metric.unit}`))));
    $('d-foot').textContent = key === 'energy' ? 'Everything you burned, including at rest.' : '';
    drawTrends(key);
    $('goal-box').hidden = key !== 'steps';
    $('goal-value').textContent = number(goal());
    $('less').disabled = goal() <= 1000;
    $('more').disabled = goal() >= 50000;
  }

  $('periods').onclick = event => {
    const { period } = event.target.dataset;
    if (!period) return;
    periods[view()] = period;
    back = 0;
    touched = null;
    draw();
  };
  const move = by => { back = Math.max(0, back + by); touched = null; draw(); };
  $('earlier').onclick = () => move(1);
  $('later').onclick = () => move(-1);
  let goalTimer;
  const changeGoal = by => {
    save([], { goal: Math.min(50000, Math.max(1000, goal() + by)) }).catch(error => console.warn('Saving:', error));
    clearTimeout(goalTimer); // the watch's own step goal follows, once you've stopped changing it
    goalTimer = setTimeout(() => link.send('hello', { goal: goal() }), 1500);
  };
  $('less').onclick = () => changeGoal(-500);
  $('more').onclick = () => changeGoal(500);

  // --- History ---------------------------------------------------------------------------------

  function drawHistory() {
    let first = Infinity;
    for (const map of Object.values(archive.byType)) for (const r of map.values()) first = Math.min(first, r.start);
    $('h-count').textContent = plural(archive.size, 'record');
    $('h-since').textContent = archive.size ? dateText(first * 1000, { day: 'numeric', month: 'short', year: 'numeric' }) : '--';
    $('h-backup').textContent = facts.backupAt ? dateText(facts.backupAt, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
    const { fetched } = facts;
    $('h-update').textContent = fetched ? `${plural(fetched.count, 'new record')}, ${moment(fetched.at)}` : '--';
    $('backup').disabled = $('csv').disabled = !archive.size;
  }

  const dayStamp = ms => Watch.dayKey((ms ?? Date.now()) / 1000);
  function download(content, name, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  $('csv').onclick = () => download(toCsv(archive.all()), `Watch history ${dayStamp()}.csv`, 'text/csv');
  $('backup').onclick = async () => {
    const saved = Object.entries(facts).filter(([key]) => key.startsWith(workouts.PREFIX)).map(([, bytes]) => bytes);
    download(toBackup(archive.all(), goal(), saved, facts.health?.sent), `Watch history ${dayStamp()}.json`, 'application/json');
    // Whether it was kept or cancelled is something Safari doesn't tell
    $('h-message').textContent = "Safari asks before it saves the file. You'll find it in the Files app, under Downloads.";
    await save([], { backupAt: Date.now() }).catch(error => console.warn('Saving:', error));
  };
  $('restore').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const [file] = $('file').files;
    $('file').value = '';
    if (!file) return;
    try {
      const backup = fromBackup(await file.text()), before = archive.size;
      const runs = backup.workouts.map(bytes => [bytes, Watch.parseWorkout(bytes)]).filter(([, workout]) => workout);
      await save(backup.records, {
        ...(backup.goal && !facts.goal && { goal: backup.goal }),
        ...(backup.sent && !facts.health && { health: { sent: backup.sent } }), // so nothing goes to Apple Health twice
        ...Object.fromEntries(runs.map(([bytes, workout]) => [workouts.PREFIX + workout.start, bytes])),
      });
      const added = archive.size - before;
      $('h-message').textContent = added ? `Restored ${plural(added, 'record')}.` : 'Everything in that backup was already here.';
    } catch (error) {
      console.warn('Restore:', error);
      $('h-message').textContent = error?.name === 'Error' ? error.message : "That file couldn't be restored.";
    }
  };

  // --- Moving around ---------------------------------------------------------------------------

  let shown = null, queued = false;
  const places = {}; // how far each page of the menu was scrolled
  const PAGES = { workouts: 'Workouts', watch: 'My Watch', apps: 'Apps', history: 'History', health: 'Apple Health' };
  const workouts = WorkoutsPage({ $, facts: () => facts, number, download, dayStamp });
  const myWatch = WatchPage({
    $, link, facts: () => facts, number,
    saved: () => `${plural(archive.size, 'record')} saved. ${facts.backupAt ? `Last backup ${dateText(facts.backupAt, { day: 'numeric', month: 'short' })}` : 'No backup yet'}`,
    health: () => health.note(),
    save: changes => save([], changes).catch(error => console.warn('Saving:', error)),
  });
  const health = HealthPage({
    $, facts: () => facts, archive, workouts: workouts.all, number, moment, demo,
    save: changes => save([], changes).catch(error => console.warn('Saving:', error)),
  });
  function view() {
    const name = location.hash.slice(1);
    return Object.hasOwn(PAGES, name) || Object.hasOwn(METRICS, name) || /^workout\/\d+$/.test(name) ? name : 'summary';
  }
  function render() {
    const name = view();
    let title = METRICS[name]?.title ?? PAGES[name] ?? 'Summary';
    drawStatus();
    if (name === 'summary') drawSummary();
    else if (name === 'history') drawHistory();
    else if (name === 'health') health.draw();
    else if (name === 'workouts') workouts.drawList();
    else if (name === 'watch') myWatch.draw();
    else if (name === 'apps') myWatch.drawList();
    else if (name.startsWith('workout/')) {
      title = workouts.drawOne(name.slice(8));
      if (!title) return location.replace('#workouts');
    } else drawDetail(name);
    if ($('title').textContent !== title) $('title').textContent = title;
    $('title').classList.toggle('long', title.length > 11);
  }
  /** At most once per frame, however fast records come in. */
  function draw() {
    if (queued || shown === null) return;
    queued = true;
    // Not requestAnimationFrame alone: that waits for as long as the page is hidden
    setTimeout(() => { queued = false; render(); }, 50);
  }
  function go() {
    const name = view(), first = shown === null;
    if (name !== shown) { touched = null; back = 0; $('h-message').textContent = ''; myWatch.leave(); if (name === 'health') health.open(); }
    shown = name;
    render();
    const page = Object.hasOwn(METRICS, name) ? 'detail' : name.startsWith('workout/') ? 'workout' : name;
    for (const main of document.querySelectorAll('main')) main.hidden = main.id !== page;
    const menu = page === 'detail' ? 'summary' : ['apps', 'history', 'health'].includes(page) ? 'watch' : page === 'workout' ? 'workouts' : page;
    for (const item of document.querySelectorAll('nav a')) {
      if (item.dataset.page === menu) item.setAttribute('aria-current', page === menu ? 'page' : 'true');
      else item.removeAttribute('aria-current');
    }
    document.querySelector('nav').dataset.at = menu;
    document.title = `${$('title').textContent} | Watch`;
    if (first) return;
    $('title').focus({ preventScroll: true });
    scrollTo(0, page === menu ? places[name] ?? 0 : 0);
  }
  history.scrollRestoration = 'manual';
  addEventListener('hashchange', go);
  addEventListener('scroll', () => { if (view() === shown) places[shown] = scrollY; }, { passive: true });
  document.querySelector('nav').onclick = event => {
    const item = event.target.closest('a');
    if (item?.dataset.page !== shown) return;
    event.preventDefault(); // already here: back to the top
    scrollTo({ top: 0, behavior: 'smooth' });
  };
  go();
  setInterval(draw, 30_000); // "5 minutes ago" moves on, and so does midnight

  // --- Without internet ------------------------------------------------------------------------

  // sw.js keeps a copy of the page. Not on a computer being developed on, where it would show old files
  if (navigator.serviceWorker && location.hostname !== 'localhost') {
    const replaces = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (replaces) $('update').hidden = false; });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(registration => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') registration.update().catch(() => {}); });
    }).catch(error => console.warn('Offline copy:', error));
  }
  $('reload').onclick = () => location.reload();

  // --- Start -----------------------------------------------------------------------------------

  $('connect').onclick = () => (link.device ? link.connect() : link.choose());
  $('choose').onclick = () => link.choose(true);
  addEventListener('pagehide', () => link.disconnect());

  // An extension can add Bluetooth to the page a moment after it loads
  for (let i = 0; i < 10 && !bluetooth?.requestDevice; i++) {
    await wait(200);
    if (!demo) bluetooth = navigator.bluetooth;
  }
  supported = !!bluetooth?.requestDevice;
  link.bluetooth = bluetooth;
  draw();
  if (!supported) return;
  navigator.storage?.persist?.().catch(() => {}); // asks Safari to hold on to the history

  /** Opening the page, or coming back to it, updates by itself. */
  const wake = async () => {
    if (document.visibilityState === 'visible' && !link.session && await link.remembered()) link.connect();
  };
  document.addEventListener('visibilitychange', wake);
  addEventListener('pageshow', event => { if (event.persisted) wake(); });
  await wake();
  draw();
})();
