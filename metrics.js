// Turns records into the numbers on screen, counted the way Galaxios's iPhone app does (Metric.swift).
(function (root) {
  'use strict';

  const METRICS = {
    steps: { title: 'Steps', type: 'steps', unit: 'steps', digits: 0, scale: 1 },
    distance: { title: 'Distance', type: 'distance', unit: 'km', digits: 2, scale: 1 / 1000 },
    floors: { title: 'Flights Climbed', type: 'floors', unit: 'floors', digits: 0, scale: 1 },
    heart: { title: 'Heart Rate', type: 'heartRate', unit: 'BPM', digits: 0, scale: 1 },
    sleep: { title: 'Sleep', type: 'sleep', unit: 'hr', digits: 1, scale: 1 / 3600 },
    energy: { title: 'Total Energy', type: 'calories', unit: 'kcal', digits: 0, scale: 1 },
  };
  const TYPES = new Set(Object.values(METRICS).map(metric => metric.type));

  /** Midnight, `days` away from the day `now` is in. Not 24-hour steps: clocks change. */
  function midnight(now, days = 0) {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime() / 1000;
  }

  /** Seconds covered by [start, end] pairs, counting overlaps once. */
  function covered(intervals) {
    let total = 0, reach = -Infinity;
    for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
      if (end > reach) {
        total += end - Math.max(start, reach);
        reach = end;
      }
    }
    return total;
  }

  class Archive {
    constructor(records = []) {
      this.byType = Object.fromEntries([...TYPES].map(type => [type, new Map()]));
      this.add(records);
    }

    /** The same measurement twice, such as from a backup, counts once. */
    add(records) {
      for (const r of records) this.byType[r.type]?.set(`${r.start}/${r.end}`, r);
    }

    get size() {
      return Object.values(this.byType).reduce((sum, map) => sum + map.size, 0);
    }

    all() { return Object.values(this.byType).flatMap(map => [...map.values()]); }

    latest(key) {
      let last = null;
      for (const r of this.byType[METRICS[key].type].values()) if (!last || r.start > last.start) last = r;
      return last;
    }

    /** Records grouped into slots that start at the given times; the last time only ends the last slot. */
    group(key, starts) {
      const slots = starts.slice(1).map((_, i) => ({ start: starts[i], end: starts[i + 1], records: [] }));
      for (const r of this.byType[METRICS[key].type].values()) {
        // A night belongs to the day it ends on, so evenings count ahead
        const moment = key === 'sleep' ? r.end + 6 * 3600 : r.start;
        if (moment < starts[0] || moment >= starts.at(-1)) continue;
        let low = 0, high = slots.length - 1;
        while (low < high) {
          const middle = (low + high + 1) >> 1;
          if (starts[middle] <= moment) low = middle; else high = middle - 1;
        }
        slots[low].records.push(r);
      }
      return slots;
    }

    /** One value per slot: { start, end, low, high }, with nulls where there's no data. */
    values(key, starts) {
      const { scale } = METRICS[key];
      return this.group(key, starts).map(({ start, end, records }) => {
        if (!records.length) return { start, end, low: null, high: null };
        if (key === 'heart') {
          let low = Infinity, high = 0;
          for (const r of records) { low = Math.min(low, r.value); high = Math.max(high, r.value); }
          return { start, end, low, high };
        }
        const total = key === 'sleep' ? covered(records.map(r => [r.start, r.end])) : records.reduce((sum, r) => sum + r.value, 0);
        return { start, end, low: 0, high: total * scale };
      });
    }

    hourly(key, now = Date.now()) {
      const day = new Date(midnight(now) * 1000);
      const starts = Array.from({ length: 24 }, (_, hour) =>
        new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour).getTime() / 1000);
      return this.values(key, [...starts, midnight(now, 1)]);
    }

    /** `days` days, the last one `ago` days before today. */
    daily(key, days, now = Date.now(), ago = 0) {
      return this.values(key, Array.from({ length: days + 1 }, (_, i) => midnight(now, i + 1 - days - ago)));
    }

    today(key, now = Date.now()) { return this.daily(key, 1, now)[0].high; }

    /** An estimate: the average of each day's lowest tenth. A day with few readings says too little. */
    restingRate(now = Date.now(), ago = 0) {
      const starts = Array.from({ length: 8 }, (_, i) => midnight(now, i - 6 - ago));
      const rates = this.group('heart', starts).filter(day => day.records.length >= 20).map(day => {
        const lowest = day.records.map(r => r.value).sort((a, b) => a - b).slice(0, Math.floor(day.records.length / 10));
        return lowest.reduce((a, b) => a + b, 0) / lowest.length;
      });
      return rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
    }

    /** Daily average of a week. Null with too little to compare. */
    weekAverage(key, now = Date.now(), ago = 0) {
      if (key === 'heart') return this.restingRate(now, ago);
      const days = this.daily(key, 7, now, ago).filter(day => day.high !== null);
      return days.length < 3 ? null : days.reduce((sum, day) => sum + day.high, 0) / days.length;
    }
  }

  /** Round axis numbers from low to high, about three of them. */
  function ticks(low, high) {
    const rough = Math.max((high - low) / 3, 1e-9), power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= rough * 0.999);
    const first = Math.floor(low / step), last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
    return Array.from({ length: last - first + 1 }, (_, i) => +((first + i) * step).toPrecision(12));
  }

  // --- Backup files --------------------------------------------------------------------------

  const FORMAT = 'watch-health-backup';

  const toText = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

  /** `workouts` are the bytes the watch sent, `sent` is what Apple Health already has. */
  function toBackup(records, goal, workouts = [], sent = undefined) {
    return JSON.stringify({
      format: FORMAT, version: 1, goal, workouts: workouts.map(toText), sent,
      records: records.map(r => [r.type, r.start, r.end, +r.value.toFixed(3)]),
    });
  }

  /** Records and goal from a backup, or an error in words. Nothing half-valid gets through. */
  function fromBackup(text) {
    let file;
    try { file = JSON.parse(text); } catch { throw new Error("That file isn't a backup from this page."); }
    if (file?.format !== FORMAT || !Array.isArray(file.records)) throw new Error("That file isn't a backup from this page.");
    if (file.version !== 1) throw new Error('That backup was made by a newer version of this page.');
    const records = file.records.map(row => {
      const [type, start, end, value] = Array.isArray(row) ? row : [];
      const ok = TYPES.has(type) && Number.isInteger(start) && Number.isInteger(end) && start > 0 && end >= start && Number.isFinite(value) && value >= 0;
      if (!ok) throw new Error('That backup is damaged, so nothing was restored.');
      return { type, start, end, value };
    });
    let workouts;
    try { workouts = (file.workouts ?? []).map(toBytes); } catch { throw new Error('That backup is damaged, so nothing was restored.'); }
    const ranges = Object.entries(file.sent ?? {}).filter(([, range]) => Number.isInteger(range?.from) && Number.isInteger(range.to));
    return { records, workouts, goal: isGoal(file.goal) ? file.goal : null, ...(ranges.length && { sent: Object.fromEntries(ranges) }) };
  }

  // --- Files for other apps --------------------------------------------------------------------

  const localTime = seconds => {
    const d = new Date(seconds * 1000), two = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  };

  function toCsv(records) {
    const units = { steps: 'steps', distance: 'm', floors: 'floors', heartRate: 'bpm', sleep: 'min', calories: 'kcal' };
    const rows = [...records].sort((a, b) => a.start - b.start).map(r =>
      [r.type, localTime(r.start), localTime(r.end), r.type === 'sleep' ? Math.round((r.end - r.start) / 60) : +r.value.toFixed(2), units[r.type]].join(','));
    return ['type,start,end,value,unit', ...rows].join('\r\n') + '\r\n';
  }

  /** A route with heights and heart rates, or null without a route. */
  function toGpx(workout) {
    if (!workout.points.some(p => p.lat !== null)) return null;
    const parts = [[]];
    for (const p of workout.points) {
      if (p.afterPause && parts.at(-1).length) parts.push([]);
      if (p.lat === null) continue;
      const beat = p.bpm ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.bpm}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>` : '';
      parts.at(-1).push(`<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${p.height === null ? '' : `<ele>${p.height}</ele>`}<time>${new Date((workout.start + p.time) * 1000).toISOString()}</time>${beat}</trkpt>`);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Watch page" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">\n<trk><name>${workout.sport}</name>${parts.filter(p => p.length).map(p => `<trkseg>${p.join('')}</trkseg>`).join('')}</trk>\n</gpx>\n`;
  }

  /** Seconds each full kilometre took, without pauses (splitsOf in Workout.kt). */
  function splits(points, length = 1000) {
    const out = [];
    let moving = 0, from = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], seconds = b.afterPause ? 0 : b.time - a.time, metres = b.distance - a.distance;
      let next = (out.length + 1) * length;
      while (metres > 0 && b.distance >= next) {
        const at = moving + seconds * ((next - a.distance) / metres);
        out.push(Math.round(at - from));
        from = at;
        next += length;
      }
      moving += seconds;
    }
    return out;
  }

  const isGoal = goal => Number.isInteger(goal) && goal >= 1000 && goal <= 50000;

  const api = { METRICS, Archive, covered, ticks, toBackup, fromBackup, isGoal, toCsv, toGpx, splits };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Metrics = api;
})(typeof self !== 'undefined' ? self : globalThis);
