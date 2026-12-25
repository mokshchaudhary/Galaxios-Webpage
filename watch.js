// My Watch: find it, and see and manage its apps through Galaxios (PhoneLink.kt on the watch).
(function (root) {
  'use strict';

  root.WatchPage = function ({ $, link, facts, save, number, saved, health }) {
    const { el } = Draw;
    let apps = null, asked = false, askedIcons = false, ringTimer = null;

    let quiet;
    const say = text => {
      $('m-message').textContent = text;
      clearTimeout(quiet);
      if (text) quiet = setTimeout(() => say(''), 8000);
    };
    async function tell(kind, values) {
      const ok = await link.send(kind, values);
      if (!ok) { say("That didn't reach the watch. Check that it's connected, then try again."); link.send('hello'); }
      return ok;
    }

    // --- What the watch says ---------------------------------------------------------------------

    function hear(json) {
      switch (json.t) {
        case 'apps':
          if (!Array.isArray(json.apps)) return;
          apps = json;
          // Icons are many: ask only when there's an app whose icon isn't saved here yet
          if (asked && !askedIcons && json.apps.some(app => !facts().icons?.[app.p])) {
            askedIcons = true;
            tell('apps?', { icons: true });
          }
          drawApps();
          return;
        case 'appIcons': {
          const good = Object.entries(json.icons ?? {}).filter(([, data]) => /^[A-Za-z0-9+/]+=*$/.test(data));
          save({ icons: { ...facts().icons, ...Object.fromEntries(good) } }).then(drawApps);
          return;
        }
        case 'done':
          if (json.what === 'openApp') say(json.ok ? 'Opened on your watch. If it shows a card instead, tap it.' : "Your watch couldn't open that app.");
          if (json.what === 'uninstall') say(json.ok ? 'Your watch now asks you to confirm.' : "That app can't be removed.");
      }
    }

    // --- Drawing -----------------------------------------------------------------------------------

    const size = bytes => (bytes >= 1e9 ? `${number(bytes / 1e9, 1)} GB` : `${number(bytes / 1e6)} MB`);

    function draw() {
      const online = link.canTalk;
      $('m-offline').hidden = online;
      $('m-controls').disabled = !online;
      if (!online && ringTimer) rang();
      $('m-count').textContent = apps ? `${number(apps.apps.length)} on your watch` : 'See, open and remove them';
      $('m-backup').textContent = saved();
      $('m-health').textContent = health();
      drawAbout();
    }

    function drawAbout() {
      const d = link.details ?? facts().details ?? {}, { watch } = facts();
      const uptime = d.uptimeS > 86400 ? `${number(Math.floor(d.uptimeS / 86400))} days` : `${number(Math.floor((d.uptimeS ?? 0) / 3600))} hours`;
      const rows = [
        ['Name', watch?.name], ['Model', d.model], ['Android version', d.android], ['Galaxios version', d.app],
        ['Free storage', d.freeMB && `${number(d.freeMB / 1000, 1)} of ${number(d.totalMB / 1000, 1)} GB`],
        ['Battery', watch?.battery != null && `${watch.battery}%${watch.charging ? ', charging' : ''}`],
        ['Battery temperature', d.batteryC && `${number(d.batteryC, 1)} °C`],
        ['Battery saver', link.status && (link.status.batterySaver ? 'On' : 'Off')],
        ['Health recording', link.status && (link.status.recording ? 'On' : 'Off. Turn it on in Galaxios on the watch')],
        ['Running for', d.uptimeS && uptime],
      ].filter(row => row[1]);
      $('m-about').replaceChildren(...rows.map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, String(value)))));
      if (!rows.length) $('m-about').replaceChildren(el('p', { class: 'soft' }, 'Shown after the first connection.'));
    }

    /** The page with the apps. It asks the watch for them each time it's opened. */
    function drawList() {
      const online = link.canTalk;
      $('m-apart').hidden = online;
      $('m-list').disabled = !online;
      $('m-list').hidden = !apps;
      if (!online) asked = false;
      else if (!asked) {
        asked = true;
        if (!apps) $('m-space').textContent = 'Loading…';
        tell('apps?', { icons: false }).then(ok => { if (!ok && !apps) $('m-space').textContent = ''; });
      }
      if (!online && !apps) $('m-space').textContent = '';
    }

    function drawApps() {
      if (!apps) return;
      $('m-list').hidden = false;
      $('m-space').textContent = apps.total ? `${size(apps.free)} free of ${size(apps.total)}` : '';
      const list = [...apps.apps].sort((a, b) => (b.b ?? 0) - (a.b ?? 0) || String(a.n).localeCompare(String(b.n)));
      $('m-list').replaceChildren(el('ul', { class: 'apps' }, ...list.map(app => {
        const icon = facts().icons?.[app.p];
        return el('li', {},
          icon ? el('img', { src: `data:image/png;base64,${icon}`, alt: '', width: 36, height: 36 }) : el('span', { class: 'blank' }),
          el('span', { class: 'grow' }, el('span', { class: 'name' }, String(app.n)), el('span', { class: 'soft' }, [app.v, app.b && size(app.b)].filter(Boolean).join(' · '))),
          el('button', { type: 'button', 'aria-label': `Open ${app.n}`, onclick: () => tell('openApp', { p: app.p }) }, 'Open'),
          app.sys || app.p === 'com.watchbridge' ? null : el('button', {
            type: 'button', class: 'bad', 'aria-label': `Remove ${app.n}`,
            onclick: () => { if (confirm(`Remove ${app.n} from your watch? Your watch asks you to confirm too.`)) tell('uninstall', { p: app.p }); },
          }, 'Remove'));
      })));
    }

    // --- Controls ----------------------------------------------------------------------------------

    function rang() {
      clearTimeout(ringTimer);
      ringTimer = null;
      $('m-ring').textContent = 'Ring My Watch';
    }
    $('m-ring').onclick = async () => {
      const on = !ringTimer;
      if (!await tell('find', { on })) return;
      if (!on) return rang();
      $('m-ring').textContent = 'Stop Ringing';
      ringTimer = setTimeout(rang, 60_000);
    };

    return { hear, draw, drawList, leave: () => { say(''); asked = false; } };
  };
})(self);
