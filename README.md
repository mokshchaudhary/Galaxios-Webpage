<div align="center">

<img src="docs/logo.svg" width="96" height="96" alt="">

# Galaxios Webpage

**Your Samsung Galaxy Watch on your iPhone, from a website.**<br>
Health, workouts and watch controls over Bluetooth. No account and no server.

<a href="https://mokshchaudhary.github.io/Galaxios-Webpage/"><img src="docs/open.svg" height="50" alt="Open the Website"></a>&nbsp;
<a href="https://mokshchaudhary.github.io/Galaxios-Webpage/?demo"><img src="docs/demo.svg" height="50" alt="Try the Demo"></a>

<sub>The demo uses made-up numbers and works in any browser, without a watch.</sub>

<br>

  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/summary-dark.png"><img src="docs/summary.png" width="150" alt="Summary with battery, steps, heart rate and sleep"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/steps-dark.png"><img src="docs/steps.png" width="150" alt="Steps of the last seven days with trends"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/workout-dark.png"><img src="docs/workout.png" width="150" alt="A run with its route"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/watch-dark.png"><img src="docs/watch.png" width="150" alt="My Watch with its options"></picture>

</div>

## What it does

| Part | What you get |
| --- | --- |
| ❤️ **Health** | Steps, distance, floors, heart rate, sleep and energy by day, week and month, with trends and a step goal |
| 🏃 **Workouts** | Route, pace, splits and heart rate, with GPX export |
| 🍎 **Apple Health** | Hands new data to an Apple Shortcut, by itself after each update if you like |
| ⌚ **Watch** | Battery, ring the watch, and see, open or remove its apps |
| 💾 **History** | Kept on your phone, with backup, restore and CSV export |
| ✈️ **Offline** | Opens without internet after the first visit, in light and dark |

## Get started

**You need**

- A Galaxy Watch with [Galaxios](https://github.com/sherifrahim/galaxios) installed. This page was made for version 1.6.1 and used with a Watch4.
- An iPhone with the [beacio](https://beacio.com/setup) extension, because Safari can't use Bluetooth by itself.

**Then**

1. Pair the watch with your iPhone.
2. [Open the website](https://mokshchaudhary.github.io/Galaxios-Webpage/) in a normal Safari tab. It doesn't work from a Home Screen icon.
3. Turn on beacio for the website and tap **Connect Your Watch**.

<details>
<summary><b>Send data to Apple Health</b></summary>
<br>

Open **My Watch > Apple Health** on the website and follow the steps there. You make an Apple Shortcut once, by pasting a description. This needs iOS 27 and an iPhone with Apple Intelligence.

</details>

## Privacy

> [!NOTE]
> There is no server, account or tracking. Your records stay in Safari's own storage, and only leave it when you save a file or send them to Apple Health.

- A content security policy blocks the usual ways a page sends data to a server.
- The page never tells the watch that health records have arrived, so other apps can still fetch them.

> [!IMPORTANT]
> Safari can clear that storage if you don't open the page for about a week, so save a backup now and then. Backup files contain your health data.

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

## Licence and credits

Free to use, change and share under the [MIT licence](LICENSE).

The data format, and the way some numbers are counted, come from [Galaxios](https://github.com/sherifrahim/galaxios), used under its MIT licence (see [its text](docs/galaxios-license.txt)). This project isn't connected to Galaxios, beacio, Samsung or Apple, and it isn't a medical device.
