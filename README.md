# Crux 0.2.0

A Zepp OS climbing logbook with phone review in Crux’s Zepp settings. The private repository is [Asherlc/Crux](https://github.com/Asherlc/Crux).

Targets are **Amazfit T-Rex 3, Balance 2 and T-Rex 3 Pro 48 mm**. Their exact CLI targets have been checked for preview. Hardware behavior still needs paired-device validation. The temporary development app ID is **1142837**.

## Setup and preview

Development uses Node **26.7** and npm **11.19**. Zeus requires Node **22+**. Zeus CLI is pinned to **1.10.3** and ZML to **0.0.43**. Omit our preferred `rtk proxy` prefix if RTK is unavailable.

```sh
rtk proxy npm ci
rtk proxy npm test
rtk proxy npm run build
rtk proxy npm run fit
rtk proxy npm run preview
```

Tests terminate automatically. Both build and preview clear `dist/`. Run **fit after build** to create `dist/Crux-FIT.html`. Copy the `.zab` package and FIT HTML elsewhere before preview, or regenerate afterward with build followed by fit. Choose the exact preview model, or use an explicit target.

```sh
rtk proxy npm run preview -- --target "Amazfit T-Rex 3"
```

Keep computer and phone on the same Wi-Fi and **keep preview running**. In Zepp, open **Profile → Settings → About**, tap the Zepp icon seven times, then use developer mode’s Scan function on the QR code. See [Zepp watch preview](https://docs.zepp.com/docs/guides/quick-start/preview/).

## Track and edit

- Choose **Indoor**, **Bouldering** or **Outdoor**, set discipline, scale and grade, then **Begin session**. Outdoor includes rock, ice, mixed, alpine and aid.
- **Start climb / End climb** or live-screen **SELECT** records manually. In **Options → Auto / wrist lock**, leave **Auto** off for Manual operation. Auto combines motion and barometer estimates for climbing, rest, lowering and lead falls. Review detections, grades and results. Outdoor starts remain manual.
- **Options → Previous climbs** opens entries. Choose Onsight, Flash, Redpoint, Repeat or Attempt. Successful styles count as sends. Open **Height / falls / pitches**, tap the height label to cycle fields, then use **− / +**. **Undo edits** restores the entry. **Discard** removes it after confirmation.
- Use Pause/Resume as needed. Optional auto-lock activates after 10 seconds on the inactive live screen. Unlock with **BACK**, then **SELECT** within three seconds. Manual wrist lock unlocks with BACK.
- Outdoor phases separate approach, preparation, rest and descent. End the climb before switching. **Next pitch** creates a separate entry in the same route, with its own grade, prefilled when available. **New route** separates routes. Grouping several pitches into one entry records their count with a single grade.
- **Save & finish** saves locally and attempts sync. Retry **Sync** from watch Logbook when connected. Sync again after edits.

Outdoor controls offer optional nutrition timers and BACK shortcuts. **Voice note → Record** captures one local memo per Outdoor session where audio hardware works. Tap **Stop**, or recording ends at 20 seconds. **Play / Delete memo** manages it. Delete before re-recording. Audio stays on the watch.

## Phone review and circuits

Crux’s Zepp settings provide **Logbook**, **Trends**, **Workout** and **Areas**.

Logbook has paginated entries, HR graphs with gaps, grade/style bars, route names, notes and independent **Effort (0–10)**. Phone annotations survive watch resync. Trends filter retained history by mode and local calendar week/month/year/all. Weeks start Monday. View sends, time, ascent, send-only pyramids by scale, Redpoint improvements and records. Onsight percentage uses all recorded attempts/pitch entries. Linked-pitch volume uses pitch counts.

Session load is effort × session minutes in arbitrary units, following [session-RPE](https://pmc.ncbi.nlm.nih.gov/articles/PMC8229966/). Pauses are excluded. Rest and outdoor phases are included. Blank effort is omitted and zero remains rated.

Workout supports 1–8 exercises, 1–10 rounds, 1–99 repetitions and 0–900 seconds rest. Reference grades accept offsets of −10 to +10 scale rungs, clamped at scale ends. Climb targets allow 0 for count-only or 1–3600 seconds.

**Schedule saved default** copies the saved plan onto up to 16 local dates. Later default edits leave copies unchanged. Today’s copy takes priority. On Indoor/Bouldering setup, use **Workout → Load workout**. Steps advance in order only when completed attempts match discipline, scale, resolved grade and minimum target time. Send style does not affect repetition counting. Rest and climb countdowns guide the circuit.

## Areas and maps

In **Areas**, search an [OpenBeta](https://github.com/OpenBeta/openbeta-graphql) name such as **Aggro Gully**, enter an HTTPS JSON/GeoJSON pack URL, or paste JSON and tap **Validate pasted pack** offline. Only **Download** contacts a provider. Sessions and device location are excluded from requests. Review source limitations, then **Select for watch**. [examples/demo-area.json](examples/demo-area.json) contains fictional routes and terrain.

A JSON area has `name`, `source`, `routes`, `approach` and `lines`. Routes contain `name`, `point` with `lat/lon`, and `pitches` with `discipline/system/grade`. Path coordinates use **[longitude, latitude, optional elevation metres]**. GeoJSON FeatureCollection uses named Point features with pitch properties, one LineString marked `properties.kind = "approach"`, and other LineStrings for context. Top-level name is required.

Each area allows 22 KB, 30 routes, 24 pitch entries per route, 160 approach points, 12 context lines and 320 context points. URL packs allow 1–6 areas. OpenBeta imports approximate rock YDS routes, sometimes using area coordinates or overall grades. Missing climbs are omitted. Source text reports limitations.

On watch GPS, open **Maps → Load area** while paired. One validated area stays offline until replaced or cleared. **Routes** permits choosing a route while resting in Outdoor. Personal nearby matching remains separate, using named retained sessions, up to 30 routes and five matches within 150 m.

GPS requires opt-in for Outdoor or Bouldering. Save up to 12 pins. Fixes expire after 15 seconds. **Maps** offers **Track**, **Approach**, **Return** and a **Profile** toggle. Track uses recorded GPS. Approach and context lines come from the pack. Elevation comes from supplied approach heights or recorded barometer values. Return reverses a frozen recorded-path snapshot. **Restart** refreshes it. These are simplified drawings and waypoint cues. Turn-by-turn directions and real topographic tiles are unavailable.

## Recording, export and limits

Foreground `session.trace` holds up to **240 rows**, initially spaced five seconds apart and progressively thinned. Paused samples are omitted. Rows contain elapsed wall seconds, HR, altitude and optional latitude/longitude.

**Options → Auto / wrist lock → Background → Start background** requests explicit permission and exits the foreground page. Background captures only HR and altitude in sensor-driven snapshots, no more frequently than every 15 seconds. It polls once a minute when sensor events are silent. Screen-off/AOD checkpoints retain the last **1440 entries**. The service expires after **24 hours** and can lose unflushed data. Some models permit one service at a time and Zepp service settings may require choosing one app. Continuous recording depends on those restrictions. Reopen Crux to resume foreground operation. See [App Service](https://docs.zepp.com/docs/guides/framework/device/app-service/).

In phone session detail, tap **Export FIT**, select/copy **Session JSON**, and paste into the offline `dist/Crux-FIT.html` tool. Convert and download locally. JSON includes session details and available heart/location data. FIT encodes timestamps, pauses, time/ascent totals, HR and recorded position/altitude. Phone-only annotations and audio are excluded. No upload occurs. Handle copied files as personal data.

Watch storage retains **12 sessions** plus the current session. Phone storage retains the newest **100**. Eviction removes associated annotations and watch memos. Shutdown, storage failures or clearing data can lose records. Cloud backup is unavailable.

The documented [Zepp Workout API](https://docs.zepp.com/docs/reference/device-app-api/newAPI/sensor/Workout/) reads workout status/history. No native activity-write API was found. Crux sessions remain in its settings logbook, with no native activity sync.

## Scope

COROS [Indoor Climb](https://support.coros.com/hc/en-us/articles/11216429256084-Indoor-Climb-mode), [Bouldering](https://support.coros.com/hc/en-us/articles/50595889332628-Bouldering-Mode) and [Outdoor Climb](https://support.coros.com/hc/en-us/articles/4405798535060-Using-Outdoor-Climb-Mode) provide feature references. Crux makes no hardware-parity claim. Sensor estimates, audio, vibration, screen behavior, background capture and sync depend on model, firmware and permissions. Review estimates. Storm alerts, proprietary training algorithms and coaching are unavailable.
