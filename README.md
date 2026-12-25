# Galaxios Webpage

Reads a Samsung Galaxy Watch on an iPhone, over Bluetooth, from a website. Your health data stays on your phone.

**Try it with made-up numbers:** https://mokshchaudhary.github.io/Galaxios-Webpage/?demo

## What it does

- **Health:** steps, distance, floors, heart rate, sleep and energy, by day, week and month, with trends and a step goal
- **Workouts:** route, pace, splits and heart rate, with GPX export
- **Apple Health:** hands new data to an Apple Shortcut, by itself after each update if you like
- **Watch:** battery, ring the watch, see, open and remove its apps
- **History:** kept on the phone, with backup, restore and CSV export
- Works offline once opened, in light and dark

## What you need

1. A Galaxy Watch with [Galaxios](https://github.com/sherifrahim/galaxios) installed. This page was made for version 1.6.1 and used with a Watch4.
2. An iPhone with the [beacio](https://beacio.com/setup) extension for Safari, because Safari can't use Bluetooth by itself.

Then:

1. Pair the watch with the iPhone.
2. Open https://mokshchaudhary.github.io/Galaxios-Webpage/ in a normal Safari tab. It doesn't work from a Home Screen icon.
3. Turn on beacio for the website and tap **Connect Your Watch**.

For Apple Health, open **My Watch > Apple Health** and follow the steps there. They need iOS 27 and an iPhone with Apple Intelligence.

## Privacy

There is no server, account or tracking. A content security policy blocks the usual ways a page sends data to a server. Records are kept in Safari's own storage for this website. Data only leaves it when you save a file or send it to Apple Health.

Safari can clear that storage if you don't open the page for about a week, so save a backup now and then. Backup files contain your health data.

The page never tells the watch that health records have arrived, so other apps can still fetch them.

## Working on it

Plain HTML, CSS and JavaScript, with nothing to install or build.

```sh
python -m http.server 8000   # then open http://localhost:8000/?demo
node --test test/*.js        # checks the calculations
node stamp.js                # run before every upload
```

`stamp.js` gives the offline copy a new version. Without it, phones keep showing the old page.

| File | What it's for |
| --- | --- |
| `app.js` | Summary, the page for each kind of data, history, moving around |
| `link.js`, `protocol.js` | The Bluetooth connection and Galaxios's data format |
| `metrics.js`, `store.js` | Calculations, backups and storage |
| `workouts.js`, `watch.js`, `health.js` | Workouts, My Watch and Apple Health |
| `draw.js`, `pull.js`, `sw.js` | Charts, pull to refresh and the offline copy |
| `check.html`, `check.js` | Step-by-step connection checks |
| `simulated-watch.js` | The pretend watch behind `?demo` |

## Credits

The data format, and the way some numbers are counted, come from [Galaxios](https://github.com/sherifrahim/galaxios), used under its MIT licence (see [GALAXIOS-LICENSE](GALAXIOS-LICENSE)). This project isn't connected to Galaxios, beacio, Samsung or Apple, and it isn't a medical device.
