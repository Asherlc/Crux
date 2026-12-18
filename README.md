# Crux

A Zepp OS climbing logbook with phone review in Crux’s Zepp settings.

Targets are **Amazfit T-Rex 3, Balance 2 and T-Rex 3 Pro 48 mm**. All three exact model CLI targets have been verified for preview. The temporary development app ID is **1142837**.

## Setup and preview

Development uses Node **26.7** and npm **11.19**. Zeus requires Node **22 or newer**. Zeus CLI is pinned to **1.10.3** and ZML to **0.0.43** for preview compatibility.

Run here. Omit our preferred `rtk proxy` prefix when RTK is unavailable.

```sh
rtk proxy npm ci
rtk proxy npm test
rtk proxy npm run build
rtk proxy npm run preview
```

Tests terminate automatically. Build packages into `dist/`. Choose the exact preview model or select it directly.

```sh
rtk proxy npm run preview -- --target "Amazfit T-Rex 3"
```

Keep the computer and phone on the same Wi-Fi network and **keep the preview command running**. In Zepp, open **Profile → Settings → About** and tap the Zepp icon seven times. Use developer mode’s Scan function to install from the generated QR code. See [Zepp watch preview](https://docs.zepp.com/docs/guides/quick-start/preview/).

## Track and edit

- Choose **Indoor**, **Bouldering** or **Outdoor**, select discipline, scale and grade, then **Begin session**. Outdoor includes rock, ice, mixed, alpine and aid.
- Tap **Start climb / End climb**, or click **SELECT** on the live screen. Ending opens the editor. Choose Onsight, Flash, Redpoint, Repeat or Attempt. Successful styles count as sends.
- **Options → Previous climbs** opens earlier entries. Open **Height / falls / pitches**, tap the height label to cycle available fields, and use **− / +**. **Undo edits** restores the entry. **Discard** removes it after confirmation.
- **Options** provides Pause/Resume and **Auto / wrist lock**. Automatic climb detection is opt-in. Optional auto-lock activates after 10 seconds of inactivity on the live screen. Press **BACK**, then **SELECT** within three seconds to unlock. Manual wrist lock unlocks with BACK.
- Outdoor phases separate approach, preparation, rest and descent. End the climb before switching phases. Choose **Next pitch** to continue a route or **New route** to separate climbs. Linked pitches share one recorded grade.
- **Save & finish** saves locally and attempts phone sync. Retry **Sync** from the watch Logbook when connected. Sync again after watch edits.

Outdoor controls offer optional timed nutrition reminders and a BACK shortcut for climbing, adding a GPS pin or opening phases. Reminders are simple timers. Where hardware supports audio, **Voice note → Record** captures one local Outdoor memo per session. Tap **Stop**, or recording stops at 20 seconds. Use **Play / Delete** afterward. Delete before recording again. Audio stays on the watch and is removed with an evicted session.

## Phone review and workouts

Crux’s Zepp settings contain **Logbook**, **Trends** and **Workout**. Stock fitness-feed integration is unavailable.

Review time, ascent, falls, HR, grade/style bars and hardest outdoor route grades. Add names, notes and optional **Effort (0–10)** independently. Phone annotations survive resync. Trends filter mode and calendar week/month/year/all using local dates and Monday weeks.

Session load is effort × session minutes in arbitrary units, following the [session-RPE method](https://pmc.ncbi.nlm.nih.gov/articles/PMC8229966/). Pauses are excluded. Rest and outdoor phases are included. Blank effort is omitted, while zero counts as rated. Trends show load totals and rated-session counts.

Save a target grade, 1–99 repetitions and 0–900 seconds rest. On Indoor/Bouldering setup, tap **Workout → Load workout**, then begin. Matching attempts count toward repetitions, with rest countdown and vibration.

## GPS, storage and limits

GPS requires opt-in for Bouldering and Outdoor. The first position becomes the trailhead. Save up to **12 pins** for straight-line distance and bearing. GPS stops on pause or exit. Positions expire after 15 seconds.

Outdoor personal routes come from named, synced GPS-tagged climbs. **Nearby saved routes → Load / refresh** retrieves them while paired. Choose while resting to reuse grades and names. Limits are 30 routes, 24 pitch entries each, 24-character names and five matches within 150 m.

The watch retains **12 sessions** plus the current session. The phone retains the newest **100**. Eviction removes associated annotations and watch memos. Storage failures, shutdown or clearing data can lose records. Cloud backup and export are unavailable.

## Scope and hardware

Crux covers core logging from COROS [Indoor Climb](https://support.coros.com/hc/en-us/articles/11216429256084-Indoor-Climb-mode), [Bouldering](https://support.coros.com/hc/en-us/articles/50595889332628-Bouldering-Mode) and [Outdoor Climb](https://support.coros.com/hc/en-us/articles/4405798535060-Using-Outdoor-Climb-Mode). Detection uses approximate altitude changes and needs review. Outdoor starts remain manual.

Sensors, audio, vibration, screen behavior and sync need paired-hardware validation. Sampling stops when the process is suspended.

Public route libraries, offline maps, full navigation, storm alerts, proprietary training algorithms and coaching are unavailable.
