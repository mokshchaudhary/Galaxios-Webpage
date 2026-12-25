// Small helpers to build parts of the page, and the line chart for heart rates.
(function (root) {
  'use strict';

  const fill = (node, attributes, children) => {
    for (const [key, value] of Object.entries(attributes)) {
      if (value === false || value === null || value === undefined) continue;
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children.filter(child => child !== null && child !== undefined));
    return node;
  };
  /** Text is always added as text, never as HTML. */
  const el = (name, attributes = {}, ...children) => fill(document.createElement(name), attributes, children);
  const svg = (name, attributes = {}, ...children) =>
    fill(document.createElementNS('http://www.w3.org/2000/svg', name), attributes, children);

  // The size of every chart, and the room in it for the bars or the line
  const W = 326, H = 218, PLOT = 290, TOP = 12, BASE = 190;

  /** The average per slice when there are far more values than pixels. */
  function thin(points, from, to, slices = 580) {
    if (points.length <= slices) return points;
    const width = (to - from) / slices, out = [];
    let slot = null, sum = 0, count = 0, last = 0;
    const close = () => { if (count) out.push([last, sum / count]); };
    for (const [time, value] of points) {
      const index = Math.floor((time - from) / width);
      if (index !== slot) { close(); slot = index; sum = count = 0; }
      sum += value; count++; last = time;
    }
    close();
    return out;
  }

  /** A line across with its number at the end. */
  const mark = (y, label) => [svg('line', { class: 'grid', x1: 0, x2: PLOT, y1: y, y2: y }), label && svg('text', { x: W, y: y + 4.5, 'text-anchor': 'end' }, label)];

  /** `points` are [time, value], oldest first. A gap longer than `gap` isn't drawn over. */
  function lineChart(box, { points, from, to, gap, labels, label, breaks = new Set() }) {
    const shown = thin(points, from, to);
    const values = shown.map(p => p[1]);
    const marks = Metrics.ticks(Math.max(0, Math.min(...values) - 5), Math.max(...values) + 5);
    const low = marks[0], high = marks.at(-1);
    const x = time => (time - from) / (to - from) * PLOT, y = value => BASE - (value - low) / (high - low) * (BASE - TOP);
    let path = '', previous = null;
    const alone = [];
    shown.forEach(([time, value], i) => {
      const starts = previous === null || time - previous > gap || breaks.has(time);
      const next = shown[i + 1];
      if (starts && (!next || next[0] - time > gap)) alone.push([time, value]);
      path += `${starts ? 'M' : 'L'}${x(time).toFixed(1)} ${y(value).toFixed(1)}`;
      previous = time;
    });
    box.replaceChildren(svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
      ...marks.flatMap(value => mark(y(value), String(value)).filter(Boolean)),
      ...labels.map(([time, text, anchor]) => svg('text', { x: x(time), y: 211, 'text-anchor': anchor }, text)),
      svg('path', { class: 'line', d: path }),
      ...alone.map(([time, value]) => svg('circle', { class: 'dot', cx: x(time), cy: y(value), r: 2 })),
    ));
  }

  root.Draw = { el, svg, mark, lineChart, W, H, PLOT, TOP, BASE };
})(self);
