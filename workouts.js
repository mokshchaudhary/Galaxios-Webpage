// Workouts recorded with Galaxios on the watch. Each is fetched once and then kept here.
(function (root) {
  'use strict';

  root.WorkoutsPage = function ({ $, facts, number, download, dayStamp }) {
    const { el, svg, lineChart } = Draw;
    const parsed = new Map();
    let drawn = null; // redrawn only when something changed, so a tap never misses
    const PREFIX = 'workout:';

    function all() {
      for (const [key, bytes] of Object.entries(facts())) {
        if (key.startsWith(PREFIX) && !parsed.has(key)) parsed.set(key, Watch.parseWorkout(bytes));
      }
      return [...parsed.values()].filter(Boolean).sort((a, b) => b.start - a.start);
    }

    const two = n => String(n).padStart(2, '0');
    const duration = s => (s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}` : `${Math.floor(s / 60)}`) + `:${two(s % 60)}`;
    const km = metres => `${number(metres / 1000, 2)} km`;
    const when = workout => new Date(workout.start * 1000).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

    function drawList() {
      const workouts = all(), now = `list ${workouts.length}`;
      if (drawn === now) return;
      drawn = now;
      $('w-list').replaceChildren(workouts.length
        ? el('ul', { class: 'card links' }, ...workouts.map(w => el('li', {}, el('a', { href: `#workout/${w.start}` },
          el('span', { class: 'name' }, w.sport), el('span', { class: 'soft' }, when(w)),
          el('span', { class: 'end' }, [duration(w.active), w.distance > 0 ? km(w.distance) : null].filter(Boolean).join(' · '))))))
        : el('div', { class: 'card' }, el('p', { class: 'name' }, 'No workouts yet'),
          el('p', { class: 'soft' }, "Start one in Galaxios on your watch. When it's finished, it appears here with its route, pace and heart rate. Workouts recorded in Samsung Health don't.")));
    }

    function drawRoute(box, points) {
      const placed = points.filter(p => p.lat !== null);
      const middle = Math.cos(placed[0].lat * Math.PI / 180), xs = placed.map(p => p.lon * middle), ys = placed.map(p => -p.lat);
      const left = Math.min(...xs), top = Math.min(...ys), span = Math.max(Math.max(...xs) - left, Math.max(...ys) - top) || 1e-6;
      const scale = 280 / span, width = (Math.max(...xs) - left) * scale + 20, height = (Math.max(...ys) - top) * scale + 20;
      const at = i => [(xs[i] - left) * scale + 10, (ys[i] - top) * scale + 10];
      const path = placed.map((p, i) => `${i === 0 || p.afterPause ? 'M' : 'L'}${at(i).map(n => n.toFixed(1)).join(' ')}`).join('');
      const [first, last] = [at(0), at(placed.length - 1)];
      box.replaceChildren(svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'Shape of the route', class: 'route' },
        svg('path', { d: path }), svg('circle', { class: 'from', cx: first[0], cy: first[1], r: 5 }), svg('circle', { class: 'to', cx: last[0], cy: last[1], r: 5 })));
    }

    /** Its name, or null when there's no such workout. */
    function drawOne(id) {
      const w = all().find(workout => String(workout.start) === id);
      if (!w) return null;
      if (drawn === id) return w.sport;
      drawn = id;
      const beats = w.points.filter(p => p.bpm).map(p => [p.time, p.bpm]);
      const pace = w.distance > 50 ? Math.round(w.active / w.distance * 1000) : null;
      $('w-when').textContent = when(w);
      const stats = [
        ['Time', duration(w.active)], w.distance > 0 && ['Distance', km(w.distance)],
        pace && (w.sport === 'Outdoor Cycle' ? ['Average speed', `${number(w.distance / w.active * 3.6, 1)} km/h`] : ['Average pace', `${duration(pace)} /km`]),
        w.kcal > 0 && ['Energy', `${number(w.kcal)} kcal`], w.ascent > 0 && ['Climbed', `${number(w.ascent)} m`],
        beats.length && ['Average heart rate', `${Math.round(beats.reduce((sum, b) => sum + b[1], 0) / beats.length)} BPM`],
        beats.length && ['Highest heart rate', `${beats.reduce((top, b) => Math.max(top, b[1]), 0)} BPM`],
      ].filter(Boolean);
      $('w-stats').replaceChildren(...stats.map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value))));
      const hasRoute = w.points.some(p => p.lat !== null);
      $('w-route-box').hidden = $('w-gpx').hidden = !hasRoute;
      if (hasRoute) drawRoute($('w-route'), w.points);
      $('w-heart-box').hidden = beats.length < 2;
      const length = Math.max(1, w.end - w.start);
      if (beats.length > 1) {
        lineChart($('w-heart'), {
          points: beats, from: 0, to: length, gap: 60, label: 'Heart rate during the workout',
          breaks: new Set(w.points.filter(p => p.afterPause).map(p => p.time)),
          labels: [[0, '0:00', 'start'], [length / 2, duration(Math.round(length / 2)), 'middle'], [length, duration(length), 'end']],
        });
      }
      const splits = Metrics.splits(w.points);
      $('w-splits-box').hidden = !splits.length;
      $('w-splits').replaceChildren(...splits.map((seconds, i) => el('div', {}, el('dt', {}, String(i + 1)), el('dd', {}, duration(seconds)))));
      $('w-gpx').onclick = () => download(Metrics.toGpx(w), `${w.sport} ${dayStamp(w.start * 1000)}.gpx`, 'application/gpx+xml');
      return w.sport;
    }

    return { PREFIX, all, drawList, drawOne };
  };
})(self);
