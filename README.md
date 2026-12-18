# Crux 0.10.0

Crux is a Zepp OS climbing logbook with watch recording and phone review in its Zepp settings. Source is [Asherlc/Crux](https://github.com/Asherlc/Crux). Declared targets are Amazfit T-Rex 3, Balance 2 and T-Rex 3 Pro 48 mm. Device features and firmware still require paired-watch validation.

## Install and preview

Use Node **22+**, npm **9+**, and the pinned dependencies. The commands below use RTK. Omit `rtk proxy` if unavailable.

```sh
rtk proxy npm ci
rtk proxy npm test
rtk proxy npm run build
rtk proxy npm run fit
rtk proxy npm run terrain
rtk proxy npm run journal
rtk proxy npm run preview -- --target "Amazfit T-Rex 3"
```

Normal build/preview clear `dist/`. Generate the standalone `dist/Crux-FIT.html`, `dist/Crux-Terrain.html` and `dist/Crux-Journal.html` **after build**, and copy them elsewhere before preview or regenerate afterward. Tests are noninteractive. Keep preview running and computer/phone on the same Wi-Fi. Enable Zepp developer mode through Profile → Settings → About by tapping the Zepp icon seven times, then scan the preview QR code. See [watch preview instructions](https://docs.zepp.com/docs/guides/quick-start/preview/).

**Normal Crux**, temporary development app ID **1142837**, runs from the watch app list and records its own logbook.

**Crux Workout** is an optional, separate install built from `.workout`, with temporary development app ID **1142838**.

```sh
rtk proxy npm run workout
rtk proxy npm run preview:workout -- --target "Amazfit T-Rex 3"
```

It requires **API 3.6+ and compatible firmware offering Workout Extensions**. Install each app separately. On a real watch, add/open the extension inside a supported native climbing Workout. Start the native workout and the Crux session separately. Save/finish Crux and stop/save the native workout separately too. Their clocks and records are independent.

Update the watch app and its Zepp phone settings/side component together for 0.10.0. Update Crux Workout too if you use the extension, and use the current FIT tool for Hangboard exports. Existing climbing sessions, annotations and plans retain their meaning. Courses, waypoints, Journal edits, pin tools, Hangboard and Live maps require matching components. Keep exports before replacing or clearing app data.

The extension collects Crux samples and reads available native workout fields only while focused. Leaving its page stops Crux collection. Returning starts a new measurement interval. Normal Crux and Crux Workout have independent watch and phone-settings storage, including history, workouts and areas. Configure the app you actually use. Neither can retroactively write a Crux session into native Zepp activity history. See the [official Workout Extension guide](https://docs.zepp.com/docs/guides/workout-extension/quick-start/) for compatibility and focus restrictions.

## Record a climb

Choose Indoor, Bouldering or Outdoor, then discipline, grade scale and grade. Outdoor also supports ice, mixed, alpine and aid. Review controls before beginning. Setup → Signals is an optional check of HR and altitude before recording. It checks GPS only when you have enabled GPS in Outdoor or Boulder. Choose Start now without waiting for signals, or use Begin session directly from setup.

- Record manually with the climb start/end controls. Normal Crux also supports SELECT on the live screen. Indoor/Bouldering Auto uses motion and barometer estimates. Outdoor starts stay manual. Pitch auto-finish and lead-fall detection are separate options. Auto-finish also supports the other Outdoor disciplines. If readings stop mid-climb, Crux uses the recorded starting elevation when readings return. Lead falls are estimates from rapid altitude changes and supporting motion, not a safety measurement. Slow falls, sensor gaps, lowering and noise can cause missed or false detections. In Indoor/Bouldering Auto, BACK during a live climb ends it and opens the result. Choose **Not a climb** and confirm to remove a false detection. Review detected entries and results.
- Outdoor separates approach, preparation, rest, climb and descent. Choose the starting phase. Next pitch finishes the current pitch and starts a linked entry. Switching route starts a new route. Each linked entry can have its own grade. A grouped entry carries one grade and a pitch count.
- Outdoor BACK shortcuts are configurable separately during climbing and other phases. Actions include climb/transition, GPS pin, pitch recording, route switching and phase menu. With fresh GPS, route starts and switches automatically match downloaded library routes within 150 m and show them in difficulty order. Confirm a route, cancel or continue unlisted. Routes can also be chosen manually during rest.
- Pause/resume as needed. Save and finish stores locally and attempts phone sync. Retry Sync from the watch logbook when connected. Sync again after watch edits. Previous-climb editing supports results, grades, height, falls, pitch counts, undo and discard.

Normal Crux offers manual wrist lock and optional auto-lock after ten seconds of live-screen inactivity. To unlock Outdoor auto-lock, **hold BACK, then press SELECT within three seconds**. Indoor/Bouldering auto-lock uses a BACK tap followed by SELECT within three seconds. Manual lock unlocks with BACK. The two-step touch alternative is Unlock, then Confirm within three seconds. The Workout Extension uses touch controls because native workout pages restrict hardware-button handling.

Live data pages include clocks, climb/rest times, route counts, current/last/session HR, ascent, falls, altitude and recorded phase distance/gain/loss. Battery, skin temperature, calorie-counter changes and device Load/VO₂ appear when supported. Skin readings describe surface temperature. Missing values remain unavailable. When all climb heights are missing, the watch shows a dash and the phone shows Unavailable. With some heights missing, the watch marks the sum with ≥ and the phone labels it partial. FIT omits unknown heights and sums the rest. See the display guide below for custom pages and alerts.

On compatible **Zepp API 4.2+** devices, [getUserHrZoneSettings](https://docs.zepp.com/docs/reference/device-app-api/newAPI/sensor/Workout/#getuserhrzonesettings) supplies device HR thresholds. When available, Crux shows measured HR zone times on watch and phone, skipping missing samples and gaps. Device Load/VO₂ and manual session-RPE are separate measures. Crux has no proprietary Training Effect calculation.

Outdoor pressure alerts are optional and run only during an active, unpaused Outdoor session. A fall of **4 hPa from a sampled high within three hours** triggers an advisory. This uses raw barometer pressure without elevation compensation. Ascending can trigger it. Treat it as a pressure-drop advisory, unreliable when elevation changes. Weather and safety forecasts are unavailable.

## Hangboard

Choose **Hangboard** on the watch home screen. Set **Hang**, **Reps** and **Rest**, review **Preview**, then **Begin session**. Preview also offers **Phone today** and **Library** for downloaded plans. In phone **Workout → Editor**, choose **New Hangboard plan** and confirm. Give each exercise a grip/name, hold duration, repetitions and rest, then **Save default**, **Save named workout** or schedule a copy. Climbing and Hangboard exercises cannot share a plan.

Plans allow eight source exercises, ten rounds and repeated sets, with at most 500 timed holds after expansion. A single five-second **Ready** countdown precedes the first hold. **Hang** and **Rest** then follow the fixed timeline, with rest after every hold except the last. Rest displays the upcoming exercise. **Pause** freezes timing, **Resume** continues it, and **Finish** allows an early save. At **Complete**, choose **Save & finish**. Recovery freezes at the saved checkpoint until resumed.

Completed hold counts and hang time describe scheduled timing, including partial hang time when stopped early. They do not confirm grip, load or actual hanging. Hangboard creates no climbing attempts, grades, sends or motion detections. Measured HR remains independent of the timer. [COROS climbing](https://www.coros.com/climb) provides the broader comparison scope, without implying equivalent features or algorithms.

Hangboard transitions use vibration when available. Under **Options**, **Sound** enables optional speaker cues for hang, rest and completion. Sound defaults Off and Crux never changes system volume. Speaker, mute settings and firmware affect audibility. Use the displayed timer to check progress when a cue is unavailable.

## Live phone

Open the chosen app’s Zepp settings and keep the **Live** tab visible. On watch, use **Options → Auto / wrist lock → Live phone**, or **Tracking controls → Live phone** in Crux Workout, and turn **Live phone** On. Hangboard exposes it under **Options**, including before starting. Keep Zepp connected and the watch session in the foreground.

Live shows the exercise name, stage countdown and available HR. Press **Customize fields** to open **Optional fields** and add, remove or reorder up to ten metrics. Selections are saved per mode. **More fields** reveals additional choices. Paused sessions show a frozen timer and unavailable live sensor readings. Without fresh updates, displayed values expire after six seconds. Reconnect and keep Live open to receive new values.

Live remains metrics-only by default. Separately enable **Live map** on the watch to share locations during active Outdoor or Boulder sessions with GPS already enabled and **Live phone** On. Enabling Live map never enables GPS. Sharing stops on pause, finish or foreground loss. Scalar-only updates, expiry, closing Live or leaving its tab clear the phone map, temporary trail and pin input. Normal saved-session sync is separate and can include recorded GPS regardless of the Live map choice. There is no cloud service or remote control of recording.

The local map shows the accepted watch fix, saved start and up to twelve pins. Sensor fixes must be no more than fifteen seconds old. Missing fixes break the trail and disable pin saving. The phone keeps up to 120 sampled positions in its current snapshot, at most one every five seconds, with gaps left unconnected. This temporary path is not the full watch recording. A selected Areas map provides local reference geometry and may differ from the area loaded on the watch. There is no online basemap or photo provider, live route download or turn-by-turn navigation. No additional network service is used.

With a fresh displayed position, tap **Add pin**, choose a type, enter a name of 1–24 characters and an optional note up to 100 characters, then **Save pin**. Types are Pin, Water, Camp, Crag, Hazard and View. The request goes to the watch with the next update and saves the location from the next eligible watch update. The saved location may differ from the position displayed when you tapped. The tap-time frame timestamp identifies the request. Requests expire after six seconds. Wait for the pin to appear in a later map update as acknowledgement. The watch recognises retries by that identifier. A pending request still needs watch acknowledgement. Sharing teardown removes draft and pending requests. Saved pins remain part of the watch session and reach the logbook on normal session sync.

[COROS Extender](https://support.coros.com/hc/en-us/articles/25514153681940-Extender) defines the phone-display comparison scope. Crux uses a local diagram, optional watch locations and acknowledged pin requests. Photos, video and watch voice memos can be attached afterward in Journal. Live uses local reference geometry without a provider basemap.

## Watch display, alerts and shortcuts

In phone settings, open **Watch**, select **Indoor**, **Outdoor** or **Boulder**, configure up to six pages of one to six fields, then **Save**. On watch, open **Setup → Display → Load phone**. During a session, use **Options → Auto / wrist lock → Display**. Crux Workout uses **Tracking controls → Display**. Explicitly reset the phone profile and load it again to restore defaults. Watch edits stay local. Failed loads preserve the previous profile.

Data cycles through configured pages, built-in pages and the final four-field tap-to-customize page. Use touch controls or normal Crux’s UP/DOWN buttons. Auto scroll is Off or 3, 5, 10, 15 or 30 seconds and cycles only configured pages. Adjust scrolling and alerts during sessions. Native workout button restrictions require touch controls in the extension.

Phone alerts accept exact integer thresholds. Zero disables an alert. HR limits are 30–240 bpm with low below high. Time intervals are 1–1440 unpaused minutes. Distance and ascent intervals are 1–100000 metres. Watch edits use presets. HR must stay outside the limits for five seconds of fresh readings and rearms in range. Distance uses measured phase GPS distance. Ascent includes completed and current climbs. Alerts skip pauses and background transitions. They never enable GPS.

Choose Default, Data, Compass, Map, Music or Off for normal Crux’s live-page SHORTCUT key. BACK, SELECT and tracking controls keep their roles. Map opens Maps for Outdoor/Boulder without enabling GPS. Music requires explicit **Pause & open** confirmation. Return and check the session before resuming.

Open **Options → Auto / wrist lock → Compass**, or **Tracking controls → Compass** in Crux Workout. Calibrated sensor heading and true bearing to saved trailhead/pins are separate. Target guidance needs fresh opt-in GPS.

The extension preserves formatted native distance/speed/vertical-speed values. [Native widgets](https://docs.zepp.com/docs/reference/device-app-api/newAPI/ui/widget/SPORT_DATA/) show available firmware Training Effect/load. [API 4.2 navigation](https://docs.zepp.com/docs/reference/device-app-api/newAPI/sensor/Workout/#getworkouttracknavinfo) requires enabled native navigation. Availability, focus and firmware limit these features. [COROS customization](https://support.coros.com/hc/en-us/articles/4433951158164-Customizing-Activity-Data-Pages-on-COROS-Watches) defines the comparison scope. Crux has its own layouts and Music handoff. Paired-watch validation remains necessary.

## Phone logbook and workouts

Open the chosen app’s Zepp settings. Logbook supports session notes, route names/notes and effort, plus edits to grade, style, falls, longest fall and linked-pitch count. Open Review climb to see an individual climb’s measured altitude and HR, with gaps for missing samples. Correct its ascent, or confirm Not a climb to exclude a false entry. Restore brings it back. Phone edits affect summaries, trends, route suggestions and exported session JSON while preserving the raw trace and watch original. Resync retains edits for unique matching start and finish times with the same discipline and grade scale. **Reset to watch version** removes an entry’s phone edits.

Session detail includes phase time/distance/gain/loss where recorded, HR graphs, difficulty summaries, and an offline GPS overview with phase colors and a full-session elevation profile. Pauses and missing samples remain gaps. Trends offer mode and week/month/year/all filters, plus an inclusive local date range intersected with the selected period. Weeks start Monday. View sends, volume, pyramids, progression and records without mixing grade scales.

Effort is optional, 0–10. Session load is effort × unpaused session minutes in arbitrary units. Rest and Outdoor phase time are included. Blank effort is omitted. Zero is a rating. This follows [session-RPE](https://pmc.ncbi.nlm.nih.gov/articles/PMC8229966/).

Workout settings offer an editor, named library, grade preferences and calendar. Save a default or named plan. Overwriting an existing name is explicit. Categories are Warm up, Training and Cool down. Choose a resolved grade target, any grade in the discipline, or an open attempt. For an open workout step, start and finish the attempt manually. It counts one attempt without a minimum time or send requirement. Plans support 1–8 exercises, 1–10 rounds, repetitions, rest and optional minimum climb times. Reference-grade offsets are clamped to the scale.

In phone Workout Editor → Repeated sets, select the first exercise, choose End at N, adjust More/Fewer set runs and choose Apply set. A set repeats two or more adjacent exercises for 2–10 passes per round, including the first pass. Sets cannot overlap. Edits affect fixed numbered positions. With four exercises ordered warm-up, A, B, cool-down, repeating positions 2–3 ×3 gives warm-up, A, B, A, B, A, B, cool-down in each round. The watch displays the expanded steps for one round. The limits remain eight source exercises and ten rounds. Update both phone and watch components together to use sets.

Set onsight-grade preferences per discipline/scale. They seed new exercises. Saved plans keep their grades. On watch setup, sync grades explicitly. For Indoor/Bouldering, load today’s/default workout or open the library, fetch the phone list, download a named plan and choose Use workout. Downloads remain usable offline. Dated plans are separate copies, up to 16 local dates. Later library/default edits do not change them. Repetitions advance only for matching discipline/grade rules and minimum time, regardless of send style. Automatic progress remains the default. At rest, open Options → Auto / wrist lock → Workout, or Tracking controls → Workout in the extension. Auto advance switches between automatic progress and manual confirmation of each qualifying repetition. Finish pause optionally pauses after the final target. Use Skip rep or Advance, return to the previous rep, or Undo within five seconds. On normal Crux, BACK confirms a waiting rep. The Undo button appears when eligible. Manual advancement never adds an attempt. Real-watch validation is still required.

[COROS structured workout controls](https://support.coros.com/hc/en-us/articles/360044426251-How-to-Follow-Structured-Workouts-on-COROS-Watches) define the comparison scope for automatic and manual progress. Crux uses its own grade and repetition rules. COROS proprietary training algorithms are unavailable.

## Journal and local media

On watch, open **GPS → Pin tools → Kind**, then choose **Add categorized pin** or **Voice pin**. Both use a fresh GPS fix and the existing twelve pin slots. Voice pin saves the location before starting its memo. **Manage memos** opens saved recordings. GPS remains opt-in. Recording and playback depend on watch audio support.

In phone **Logbook**, select a climbing session and **Open Journal**. Use **Edit beta** for a climb note up to 500 characters. Use **Edit pin**, choose the kind/name/note, then **Save pin details**. **Reset pin to watch** restores its original metadata. These phone corrections preserve coordinates, drop timestamps and watch originals. Identical resyncs retain them. Changed pin identity or incompatible climb identity drops the affected override.

Open **Logbook → Saved pins** to browse pins across retained Outdoor and Boulder sessions. Search names/notes, filter by type and open a result to edit its session pin. This view uses the existing history without storing a duplicate copy.

Choose **Copy Journal JSON** and copy its **Journal JSON** field into the locally opened **Crux-Journal.html**. Both Journal JSON and ordinary Export FIT session JSON include effective climb beta and corrected pin details. Journal JSON additionally includes session notes and route names/notes. The browser tool builds a photo, video and audio timeline around the session, trailhead, saved pins, climbs and recorded track points. It works without network access or uploads.

During the activity, capture photos or videos with your phone’s camera. Afterward, load the original files locally through **Photos, video or audio** in Crux-Journal. Readable photo timestamps are used first, with file time as a fallback. Check camera clock/time-zone differences and copied-file timestamps. Automatic matching uses a recorded GPS sample within 15 seconds without crossing a known pause, then a matching climb, then the session. Use **Place at a recorded anchor** to adjust placement manually or **Match from source time** to retry timestamp matching. A timeline item can remain without a map position. The map uses recorded geometry and preserves gaps. It has no provider basemap or invented path. Browser format/codec support limits playback.

Import **Voice memo JSON** from the phone Logbook to attach an explicitly transferred watch memo to its session or pin slot. Legacy pins can lack a drop time and need manual media placement. Choose **Save portable project** to keep the session, original attachments, notes and selected cover in JSON, then reopen that file to continue. Limits are forty media items and 32 MiB of raw media. The browser’s **Capture on this phone** controls can offer a camera or recorder when the device supports it. Native Zepp Journal edits and cover display remain separate from camera capture.

Select a photo in the offline tool and generate cover JSON. In the native Journal, choose **Import cover JSON**, paste it and **Save cover**. Confirm replacement when prompted. The phone keeps one explicitly selected session cover across history in separate storage. The generated JPEG is at most 480 pixels on its longest edge and 60000 data-URL characters. **Clear phone cover** removes it explicitly. [Zepp’s Image component](https://docs.zepp.com/docs/reference/app-settings-api/ui/image/) displays the local image when the settings host supports it.

When exporting a share timeline, **Include route drawing** is optional and Off by default. Enabling it adds a recognizable route shape. Original media can still contain embedded GPS metadata with the checkbox Off. Review attachments before sharing.

Sharing is explicit through files you choose to save and send. Portable projects can include original media metadata, filenames, voices, precise locations, timestamps, beta and private notes. Review all content before sharing. There is no cloud backup, hosted journal link or automatic upload. Keep your own project copies. [COROS Adventure Journal](https://support.coros.com/hc/en-us/articles/38207953113108-Adventure-Journal) is the comparison scope for media attached to an activity. Crux provides a local file workflow and does not reproduce COROS camera capture or cloud-link sharing.

## Areas, terrain and guidance

In phone Areas, download an OpenBeta area or HTTPS JSON/GeoJSON pack, or validate pasted JSON offline. Use Areas → Add all results or Save reviewed routes and confirm to save sectors independently of the selected navigation map. The library holds 24 sectors total, each with at most 30 routes and 22 KiB of data. Dense OpenBeta areas are split into parts within these limits. OpenBeta may substitute area coordinates or overall grades and omit unsupported climbs. Review attribution and approximations before saving. Replacing sectors or clearing the library requires an explicit action. [The demo pack](examples/demo-area.json) is fictional.

On the paired watch, open Outdoor setup or GPS → Routes → Phone list, choose Get all or one sector and confirm. Interrupted downloads keep completed sectors. Downloaded routes remain available without the phone. With fresh GPS, Outdoor starts and route switches match nearby routes within 150 m and list them by difficulty. If more than two downloaded sectors are near the watch, a sector picker appears first, then shows routes within range of a fresh GPS fix while map and loaded personal matches remain accessible. Confirm a match, cancel or continue with an unlisted route. During rest, choose a route manually. Phone and watch library deletion are independent, so removing a phone sector does not erase its downloaded watch copy.

[COROS route detection](https://support.coros.com/hc/en-us/articles/50075135255956-Climbing-Route-Name-Detection) defines the comparison scope for nearby route names and grades. Crux matches downloaded library sectors, the selected navigation map and already loaded phone history routes. It does not include the full COROS route database. Location accuracy, source coverage and substituted grades affect matching. Confirm results and validate this workflow on a real watch. Outdoor YDS preserves recorded ±, split and broad grade labels. Their ordering is a display convention. Workout grade offsets are unchanged.

For real terrain, open the generated **Crux-Terrain.html** locally. Optionally import a GPX track/route and select one segment, or paste existing area JSON from Areas’ **Copy selected JSON** field. Prepare offline. Optionally download terrain. Then copy the generated JSON back into Areas, validate and select it. On watch, open GPS → Maps and load the selected area while paired. One validated area stays cached across sessions. A failed load preserves it. Cached routes can be chosen manually at Outdoor rest without GPS.

Only clicking Download terrain requests public [Mapzen terrain tiles hosted on AWS](https://registry.opendata.aws/terrain-tiles/). Tile locations reveal the requested area to AWS. GPX contents, route names and pasted JSON are not uploaded. Local preparation needs no network. Attribution stays in the output. Downloads cover at most nine tiles. Contours are simplified and can be reduced/omitted to fit. Terrain fills missing approach elevations, preserving supplied heights. The tool requires latitude within 85° and rejects areas crossing the date line. Split those first. Heights and contours provide simplified terrain context with limited precision.

Each selected map area allows 22 KiB, 30 routes, 24 pitches per route, 160 approach points, 12 context lines/320 points, and 40 contours/560 contour points. Coordinates use longitude, latitude, optional elevation metres.

### Courses and named waypoints

**Draw course** in Crux-Terrain lets you draw an approach locally. Optional [USGS Topo](https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer) is for US planning. Enabling it requests viewed map tiles from USGS, revealing the viewed area. GPX and session contents stay local. Map tiles are not included in exported course JSON.

In phone **Areas**, select a map with an approach. Under **Courses**, choose **Add waypoint** or **Edit waypoint**, enter its approach point number and name, set **Waypoint alert**, then **Save waypoint**. Names allow 1–40 characters, with up to 24 unique named points in approach order. **Choose nearby saved pin** offers retained pins within 30 m of an approach vertex. Review the selected point before saving. Waypoints stay attached to recorded vertices.

For GPX, open local **Crux-Terrain.html**, choose **Local GPX file** and one segment or route, then prepare offline. Named path points are retained, and nearby named GPX waypoints can attach within 30 m. The tool reports omitted names and simplifies to 160 points while retaining endpoints and accepted named vertices. Imported alerts start Off. In **Named stops**, choose **Approach point**, set **Stop name** and optional **Alert at this stop**, then **Save stop** before switching points. Copy the resulting JSON back into Areas. The fictional demo has two named waypoints with one alert for trying the workflow.

From a finished Outdoor/Boulder Logbook session, choose **Save as course**, name it, **Choose section** and **Save recorded course**. Mixed sections remain available alongside clean approach/descent sections. GPS gaps and located pauses stay separate. Partial or unknown pause locations prevent export. Long sections split at 160 points with a shared endpoint. Coverage is limited to the track model’s first 240 retained trace rows. The pack contains recorded geometry and usable heights, with no climb notes, HR or saved pins. Areas’ course library holds twelve named packs. Select a course there before watch **Load area**. Saving a course keeps the selected map and session intact.

On watch, open **Setup → Controls → Maps** before Outdoor/Boulder or **GPS → Maps** during a session. **Load area** copies the phone’s selected map. **Maps → Settings → Saved → Save map** keeps it in the watch’s twelve-course library. Select a saved entry and **Use course** to load it offline. Phone and watch libraries are independent, with separate deletions. Using another course stops current guidance. Course files contain location geometry and waypoint names, so review them before sharing.

Before starting, preview **Approach** and enable **Follow at start**. During a session, opening **Approach** starts following and **End course** stops it. Under **Settings**, choose **Approach: Forward/Reverse**, **Orientation: North/Heading** and **Deviate alert**. **Sections** lists named stops with distance and known gain from the course start, with **More** and **Profile** available. GPS stays opt-in. Heading-up needs reliable recent movement and otherwise uses north-up.

On **Map**, press **Zoom** to cycle through magnifications, recentering each time. Drag the zoomed map to pan. Cycling past 32× resets the full view. Switch with **Profile** or **Map**. **Return** freezes a reversed copy of the latest continuous recorded track and can show **RETURN · LIMITED** after gaps. It cannot bridge missing track back to the start, and a trailing gap can leave no return path. **Restart** refreshes that snapshot.

While actively following with fresh GPS, optional deviation alerts require more than 20 m off course for over ten seconds and repeat no more than once every sixty seconds. Pauses, background operation and lost fixes break continuity. Named-stop arrival alerts are optional. Time spent near a waypoint counts only fresh active foreground readings and appears under phone **Waypoint visits** after sync. Missing samples are omitted. Automatic turn reminders are unavailable. The watch follows local course geometry. These are recorded-course references with limited GPS and elevation coverage. [COROS navigation](https://support.coros.com/hc/en-us/articles/360039841072-Using-Navigation-Features) and [pins/waypoints](https://support.coros.com/hc/en-us/articles/360055691511-Using-Pins-and-Waypoints) define the comparison scope.

GPS fixes expire after fifteen seconds and up to twelve pins can be saved. Track shows recorded positions. Profile shows known heights and measured ascent/descent. Contours provide offline relief. Review guidance against actual terrain.

During active Outdoor pitches, Crux suppresses isolated large horizontal GPS jumps before positions reach traces, route matching, pins or distance. Ordinary jitter and gradual traverses remain possible, and coherent repeated readings or a gap over 15 seconds allow reacquisition. The filter does not apply during approach, descent or other modes. It cannot distinguish every persistent wall reflection from relocation and does not establish positioning accuracy. Start with a clear sky view during the approach when possible. [COROS steep-climb GPS guidance](https://support.coros.com/hc/en-us/articles/29347062607892-Maximizing-GPS-Accuracy-for-Outdoor-Climbs-with-COROS-Watches) is the comparison reference, not a claim that Crux reproduces its vertical GPS algorithm.

## Export, memos and retention

Build the FIT tool after the watch build. In phone session detail, copy Session JSON from Export FIT into **Crux-FIT.html**. Create FIT with climb/recovery laps, timestamps, pauses, HR, position, altitude and recorded calorie delta where measured, or GPX from observed GPS. GPX splits at pauses and missing/long gaps. Conversion is local. Nothing is uploaded. Notes and audio are separate from FIT metadata.

GPX includes the saved trailhead and watch pins as waypoints, carrying pin names, kinds and notes when recorded. Sessions with saved locations can export waypoints alone, including when no track was recorded. Pending phone requests remain outside the export.

Hangboard FIT uses strength-training classification with timed hang and recovery laps derived from the plan, recorded pauses and actual finish time. Early finishes clip the timeline, including partial holds. Available measured HR stays attached to its timestamps. No climbing grades, sends or ascent are invented. These laps describe timed intervals, not sensor-confirmed hangs. Older climbing exports keep their existing behavior.

With supported audio hardware, Outdoor and Boulder offer one session memo and up to one per saved pin, limited to 20 seconds each. Delete before re-recording. Audio stays on watch unless explicitly sent. Sending replaces **one separate phone export slot** holding up to **128 KiB of original audio**. The slot survives session eviction until manually cleared or replaced. In phone Logbook, copy Voice memo JSON into Crux-FIT.html, prepare the memo and download the original `.opus` file. Playback depends on firmware codec/browser support.

Watch retention is 12 saved sessions plus the current one. Phone retention is 100. Eviction removes associated notes/annotations and watch memos. The separate phone memo slot survives eviction. Foreground traces hold 240 rows and thin progressively. Normal Crux’s optional background service captures HR/altitude, with up to 1440 checkpoints and a 24-hour limit. Background HR needs a continuous measurement callback, as described in [HeartRate.getCurrent](https://docs.zepp.com/docs/reference/device-app-api/newAPI/sensor/HeartRate/#getcurrent), and gaps may leave it missing. GPS and motion collection require the foreground. Firmware restrictions and unflushed data can leave gaps. See [App Service](https://docs.zepp.com/docs/guides/framework/device/app-service/).

Storage failure, app removal or clearing data can lose records. There is no cloud backup. Review sensor estimates and keep exported files private. Optional hardware, native workout fields and firmware behavior vary by device. Real-watch validation remains necessary for route matching, workout controls and sensor behavior. COROS proprietary training algorithms are unavailable.

## Paired-watch checks for 0.10

Verify a short Hangboard template and a downloaded plan with sets and rounds. Check Ready, Hang, Rest, the upcoming target, pause/resume, early finish and completion. Interrupt and recover mid-hold, then compare saved timed holds and hang time with the observed timer. Export FIT and inspect hang/recovery laps, pauses, partial final holds and measured HR. Confirm old climbing sessions still open and export normally.

Test Sound Off and On with vibration, system mute and unavailable speaker playback. Confirm system volume stays unchanged and cues stop on pause or leaving the app. Check Live with no optional fields and with ten reordered fields, pause/resume, phone disconnect, leaving the Live tab and the six-second expiry. Verify separate app/extension storage and foreground restrictions.

Check Live with maps Off first, then independently enable GPS, Live phone and Live map in Outdoor and Boulder. Verify coordinates stay absent with either Live opt-in Off and in Indoor or Hangboard. Test stale/missing fixes, pause, foreground loss, scalar-only updates, tab exit and six-second expiry. Compare local path gaps and the selected-area reference with actual watch recording. Save named pins, wait for acknowledgement, retry without duplicates, fill the twelve-pin limit and test a delayed request. Interrupt pin confirmation through disconnection or tab exit and verify whether the watch saved it before retrying. Finish, sync and verify GPX trailhead/pin waypoints, waypoint-only export and the original track. Confirm old sessions and metrics-only Live still work after updating both components.

Check **GPS → Pin tools** with no fix, a fresh fix, a full pin list and failed persistence. Test categorized pins, Voice pin and Manage memos, then sync and verify the original numbered slots and drop times. In Journal, edit/reset beta and pin details, resync unchanged and replaced pins, and compare effective GPX output with the watch original. Export Journal JSON, add timestamped and manually placed media, import a watch memo, save/reopen the project and replace/clear the single phone cover. Check unsupported codecs, clock offsets, missing track data and private metadata before sharing a file.

Try the fictional waypoint pack, GPX named stops and a saved recorded section. Verify pre-start loading and mid-session start/end, forward/reverse, Map zoom and profile, arrival alerts and synced time spent. Check sustained deviation beyond 20 m for over ten seconds and minute-spaced repeats, then interrupt with pause, GPS loss and foreground exit. Confirm gaps stay gaps and old packs without named waypoints still load.

Compare accepted GPS traces on an approach, a steep wall and a traverse. Review isolated spikes, prolonged bad reception and reacquisition, then check matching, pins and distance. Retest Signals and missing HR/altitude, manual and automatic recording, phone ascent corrections, exclusion/Restore and resync. Review false or missed falls against actual events. These checks require a paired watch and do not establish sensor or safety accuracy.
