# Crux

Crux is a climbing logbook with watch recording and phone review in Zepp OS, plus native iPhone and Apple Watch apps. New Climbing recordings track climbing and rest/belay. Older Outdoor records retain approach, preparation and descent data. Source is [Asherlc/Crux](https://github.com/Asherlc/Crux). Declared Zepp targets are Amazfit T-Rex 3, Balance 2 and T-Rex 3 Pro 48 mm. Device features and firmware still require paired-watch validation.

[Record a climb](#record-a-climb) · [Find a route](#areas-and-routes) · [Climbing features compared with COROS](CLIMBING.md) · [iPhone and Apple Watch](#iphone-and-apple-watch)

## Install and preview on Zepp

Use Node **22.22.2+ on 22.x, 24.15+ on 24.x, or 26+**, npm **9+**, and the pinned dependencies. The commands below use RTK. Omit `rtk proxy` if unavailable.

```sh
rtk proxy npm ci
rtk proxy npm test
rtk proxy npm run build
rtk proxy npm run preview -- --target "Amazfit T-Rex 3"
```

Keep preview running and computer/phone on the same Wi-Fi. Enable Zepp developer mode through Profile → Settings → About by tapping the Zepp icon seven times, then scan the preview QR code. See [watch preview instructions](https://docs.zepp.com/docs/guides/quick-start/preview/).

Crux runs from the watch app list and records its own logbook. Update the watch app and its paired phone component together. Keep exports before replacing an app or clearing local data. Crux history, workouts and areas stay separate from native Zepp activity history; Crux does not retroactively write sessions into it.

The standalone Zepp app uses development ID **1142837**. CI switches to registered Store ID **1142970** for main and version-tag release builds, then restores the development ID before generating the main-branch preview. Successful main pushes publish the single validated release package through the protected `zepp-store` environment.

## iPhone and Apple Watch

The native SwiftUI apps share a local Swift package, `Apple/CruxCore`. Zepp imports the modules in `common/` directly. The Apple build bundles the same source with esbuild and runs it in QuickJS-NG. Keep climbing rules and the saved session format in those modules. Swift owns the interface, device storage and native integrations.

Apple apps offer **Climbing** and **Bouldering**. Climbing records lead and top-rope sessions together; Bouldering records problems. The shared climbing engine handles grade choices, sends, pitch grouping, automatic detection, estimated lead falls, alerts and heart-rate zones. You can edit finished climbs and review weekly, monthly or yearly trends. Older Hangboard history remains available for review and export.

Both platforms support nearby route discovery, climb confirmation, pitch guides, grades, automatic lead fall detection and wrist heart rate. Apple Health integration is optional on Apple devices.

Use a Mac with Xcode, the iOS and watchOS SDKs, Node and [XcodeGen](https://github.com/yonaskolb/XcodeGen). Run these commands from the repository root.

```sh
rtk proxy npm ci
rtk proxy make -C Apple test
rtk proxy xcodegen generate --spec Apple/project.yml
rtk proxy open Apple/Crux.xcodeproj
```

The first build downloads and verifies the pinned QuickJS-NG source. Only the engine is linked. Rerun `make -C Apple test` after changing shared JavaScript and before building in Xcode. Select the Crux scheme for an iPhone simulator or CruxWatch for a paired watch simulator. For physical devices, configure your signing team and matching bundle identifiers.

### Record on iPhone or Apple Watch

Choose **Bouldering** or **Climbing** on the watch Home screen or the iPhone **Record** tab. Either device can start, record and save independently. When both apps are available, Crux automatically shares the current session. You can log climbs, pause, resume and finish on either device. If the connection drops, changes sync when the devices reconnect.

If you started independently on both devices, Crux looks for a single matching recording of the same activity. The recordings must overlap for at least half the shorter session and either overlap for a minute or start within 30 seconds of each other. Crux uses the earlier start, combines compatible climbs in time order and counts overlapping pauses once. A manual result takes priority over a matching automatic detection. A discard does not remove a newer recording with additional climbs.

Look for **Review overlap** in the logbook if Crux finds conflicting climbs, a different activity or an uncertain match. Separate recordings stay in the logbook. Conflicting versions of a shared recording appear under **Other recording** in its details. Crux leaves existing logbook corrections in place.

When Apple Health is enabled on both devices, Crux prefers the watch for heart rate and workout recording. An iPhone start saves the Crux session immediately and gives the watch up to five seconds to take the Health workout. If the watch is unavailable or cannot record, the phone records it from the original start time. A watch start works independently. Either device can still log climbs and control the shared session. Losing the connection leaves the Health recorder unchanged.

If two independent sessions merge while live, Crux keeps one Health recorder, preferring the watch. For two already saved workouts, Crux only removes its own verified duplicate when the other workout covers the full interval, events agree and the duplicate has no distinct measurements. A matching time alone is insufficient. Older untagged workouts, uncertain matches and external uploads stay untouched.

Choose **Climbing** (Lead or Top rope), **Bouldering** or **Logbook** from the watch Home. In **Settings**, enable only the sensors and detection features you want.

- **Climbing** starts at rest/belay. Automatic pitch starts are on by default for both **Lead** and **Top rope** and can be turned off in session options or phone/watch settings. On Zepp, choose the discipline and optional grade during review. Manual starts remain available. Record a result to return to rest. Use **Next pitch** to keep the route together, or **Record pitch and continue** to move directly into another pitch and review the previous result later. **Pitch auto-finish** remains a separate opt-in and can end an eligible single pitch when you lower to the starting height. Linked pitches and multipitch guides require manual completion.
- **Pause and finish** are available directly from the live Climbing and Bouldering sessions on Zepp and Apple. Finish is available while paused and offers save, keep tracking, or discard. Cancelling leaves the session paused. Saving a paused active climb records it as an **Attempt**. Pending climbs do not block saving; review them during the session or later. Discard removes the paused local recording without adding logbook history or exporting it.
- **Bouldering automatic detection** is on by default and uses altitude and motion. Tap the info button beside **Boulder low moves** to learn how it detects smaller rises. Turn it off in session options or phone/watch settings to use the manual climb controls. Choose a problem before an attempt or add one after detection; review can set or change the problem name and grade, and edit the result. Pending attempts can be reviewed later, including multiple attempts. On iPhone and Apple Watch, use **Review climb → Find problem**. In Zepp, open **Nearby → Problems** at rest, or **Review → climb → Choose problem → Find problem** for a detected attempt. **Automatic lead fall detection** apply to Lead only. A bouldering drop can mark the end of an attempt without counting as a lead fall.
- On iPhone, tap **Choose route** or **Choose problem** while resting. Use **Find route** or **Find problem** to browse, or **Enter grade** to record a grade without a name. Tap **Use grade** to confirm. You can also tap **Start climb** without choosing either. The climb stays ungraded unless you add a grade.
- **Nearby** shows saved climbs immediately and checks online for additional routes or problems within 150 m. No area download is required. On Zepp, open **GPS / nearby routes → Nearby** or **Nearby** in Bouldering. On Apple, open **Routes** or **Problems** and tap **Find nearby climbs** if GPS is off. With a fresh fix, opening the picker checks the catalogue. Discovery sends coordinates rounded to three decimal places. With Nearby open, a change in those rounded coordinates refreshes the search. Crux filters results against the precise fix and keeps online suggestions separate from downloaded areas.
- **Zepp** searches through the paired phone. Apple Watch tries the paired iPhone first and can search public sources directly over Wi-Fi or cellular if the phone is unavailable. Provider credentials stay on the phone. Saved climbs remain available offline. Reopen Nearby to retry. Starting, restoring or resuming a session leaves GPS off. Pausing stops updates.
- **Find a problem** without downloading an area. In Bouldering review, search the catalogue by name (3–60 characters) or save just a grade and result. When a climb has a recorded GPS start, Crux suggests nearby saved problems. Turn on **Suggest online** (Zepp **Online**) to check the catalogue at each review this session. Online suggestions use the recorded point, rounded to three decimal places for discovery, and filter matches within 150 m of the original point. Coordinates may represent a whole area. Confirm the name and grade yourself. Selecting a match in review changes only that attempt. Climbing lists roped routes and Bouldering lists problems, even in the same saved area.

- In **Areas**, enter an area name and tap **Search**. Review the results and choose **Download to phone**. For nearby crags, tap **Current Location**, then choose a radius of 250 m, 1 km or 5 km. Nearby search sends a location rounded to three decimal places. Choose a crag from the list or map. Tap a downloaded area under **Downloaded to phone** to view its saved routes. New downloads queue for transfer to your paired Apple Watch. Under **Downloaded to phone**, choose **Delete from phone** and confirm to remove just that copy. Existing watch copies stay on the watch.

- Turning on **Apple Health** in Settings requests permission to save workouts, read heart rate and check saved workouts for duplicates. Watch and iOS 26+ use live climbing workouts. On earlier iOS versions Crux saves the workout with pause events at the end. For wrist-down recording, enable Apple Health on the Watch. If permission is denied, Crux keeps a local log.
- **Settings → Strava & FIT sync** on iPhone can upload finished activities over HTTPS. Enter the full relay URL (`https://<host>/api/strava`) and the relay upload token, then tap **Enable FIT uploads**. Generate the phone relay token once and reuse it across relay restarts. Uploads omit coordinates. The relay is single-account and uses the existing single FIT destination. When renewing a token, confirm you are using the same account to keep pending uploads and the original start date. For another account or receiver URL, finish any pending uploads before disconnecting. Disconnecting clears the queue.

Each transition saves the session locally. While recording, sensor-only changes are checkpointed every 15 seconds and when leaving the foreground. Crux remembers outgoing session transfers across restarts and retries them when WatchConnectivity reconnects. Large recordings may show only a summary on the other device until the full recording transfers. Open a logbook entry and tap **Sync session** to resend the saved recording. Corrections and notes made after saving stay local to the device where you made them.

### Automatic TestFlight upload and App Store release

CI runs iPhone and Watch tests in parallel. The iPhone job also runs the shared Swift package tests, and the Watch job includes UI parity tests. Each job reports build timings and caches Xcode compiler output, including precompiled QuickJS objects. CI checks one archive per build. It checks the signed archive before TestFlight export on configured releases and builds an unsigned archive on other runs. On each tested push to `main`, once both the Zepp and Apple jobs pass and App Store Connect is configured, the queued release job signs that commit, exports the IPA and uploads the build to TestFlight. The existing internal TestFlight group receives uploaded builds automatically. The job checks App Store version state after upload and submits for automatic release after Apple approval only when it is safe to do so. A pending App Store review does not block the TestFlight upload. Zepp releases still use version tags.

To enable delivery, prepare the following in order.

1. Create the iOS listing for `com.asherlc.crux` with version `1.0` in App Store Connect. Complete its metadata, privacy, screenshots for both devices, review information, availability and compliance requirements.
2. Use an Apple Distribution certificate with HealthKit-enabled App Store profiles for `com.asherlc.crux` and `com.asherlc.crux.watchkitapp`. Keep the GitHub `app-store-connect` environment restricted to the `main` branch.
3. Set environment variables `APPLE_TEAM_ID`, `APPSTORE_ISSUER_ID`, `APPSTORE_API_KEY_ID` and environment secrets `APPSTORE_API_PRIVATE_KEY` (the P8 contents), `APPSTORE_CERTIFICATES_FILE_BASE64` (the distribution P12) and `APPSTORE_CERTIFICATES_PASSWORD`. The API key needs permission to download profiles, upload builds and submit for review.
4. Set **repository** Actions variable `ASC_APP_ID` to the numeric Crux app ID last. Until set, the release job is skipped. Rerun the latest main push workflow or push to main to publish. Remove the variable to disable future releases.

The first submission uses the prepared 1.0 listing. Later releases use `1.0.<CI run number>` and copy the live version’s text. Each retry gets a new build number. An existing review or unrelated draft defers App Store submission after the TestFlight upload. The job does not change a pending review or TestFlight group. If validation fails after staging, correct the listing and rerun the original main workflow while its commit is still current.

### Verify an Apple build

Run the Crux and CruxWatch scheme tests on their respective simulators. They exercise recovery, import, duplicate delivery and conflicting records. The package tests replay altitude, motion and heart rate through the shared detector.

For a device check, use a provisioned, paired iPhone and Watch with HealthKit enabled on both targets. Start on the Watch, check the phone status, pause and resume, review an automatic attempt and finish. Check for one Health workout and matching logbook totals. Repeat with the phone disconnected, reconnect, then retry the transfer and check for duplicates. Verify wrist-down sampling, sensor accuracy and battery life during a real climb before relying on automatic recording.

### Watch UI parity

Both test suites read [the shared action lists](test/fixtures/watch-parity.json). They check the labels and order of the pause, finish and discard controls in Climbing and Bouldering. Each suite records a Flash, saves a session, cancels a discard and confirms a discard. Only an active roped climb offers **End pitch** when paused.

Both watches start recording at rest in one tap. Zepp lists Climbing first and offers route or problem selection during review. Apple Watch lists Bouldering first and offers that choice before a climb. Canceling the discard confirmation returns to the paused screen on Zepp and the finish choices on watchOS. The Zepp tests check round-screen widget bounds. XCUITest checks button frames and taps the SwiftUI controls with a temporary logbook on the watch simulator.

After installing dependencies, run the Zepp checks with `node --test --test-name-pattern parity test/watch-page.test.js`. For Apple, set `WATCH_UDID` to a watch simulator ID from `xcrun simctl list devices available` and run the following from the repository root. Choose a fresh result path for each run.

```sh
make -C Apple prepare
xcodegen generate --spec Apple/project.yml
xcrun simctl bootstatus "$WATCH_UDID" -b
xcodebuild test -project Apple/Crux.xcodeproj -scheme CruxWatch \
  -destination "platform=watchOS Simulator,id=$WATCH_UDID" \
  -parallel-testing-enabled NO -only-testing:CruxWatchUITests \
  -resultBundlePath watch-parity.xcresult
```

CI runs both suites and uploads the Apple result bundle for visual review. Open the bundle in Xcode or run `xcrun xcresulttool export attachments --path watch-parity.xcresult --output-path screenshots`. For a matching Zepp screenshot, run `npx zeus bridge`, then use `connect` and `screenshot` in the bridge. Screenshot comparison is manual.

## CI and releases

GitHub Actions runs tests and builds one Zepp app `.zab`. Main pushes automatically receive a serialized patch version commit and matching tag before that exact commit is built. Only pushes to `main` and matching version tags publish GitHub releases with the `.zab` and generated notes. Main push releases also include a Zepp preview QR code for Amazfit T-Rex 3. Enable Developer Mode in Zepp and scan it to install. Zeus reports that preview codes expire after 7 days. Refresh `ZEPP_APP_TOKEN` and `ZEPP_USER_ID` when the Zeus session expires. Pull requests and manual runs are read-only.

## Record a climb

Choose **Climbing**, **Bouldering** or **Logbook** on Home. In Crux, turn the crown or press UP/DOWN to center an activity, then press SELECT.

On Zepp, tap **Climbing** or **Bouldering** to start the session immediately at rest. Let detection start a climb or tap **Start climb**. Tap **End climb** to review it. For automatic finishes, open **Review** and select the climb.

- In Climbing, choose **Lead** or **Top rope** for this climb. The latest climb’s choice becomes the default for the next one. You can alternate throughout a session.
- Tap **Choose route** or **Choose problem**. Use **Find route** or **Find problem** to look up a name, or **Enter grade → Use grade** to log just a grade. These choices apply to one climb. You can skip both.
- Set **Result**, then tap **Done**. **More** opens measurements, undo and discard. Open **Options → Previous climbs** to revisit a climb.
- Under **Settings**, choose your activity. Use **Controls → Back → Save defaults** for future starts or **Display** for data fields and alerts. **Custom start** is available for preparing a guide before recording.

- Record manually with the climb start/end controls. Crux also supports SELECT on the live screen. Bouldering automatic detection is on by default and uses motion and barometer estimates; turn it off for manual fallback. Choose a problem before or after detection, then edit its grade and result during review. You can leave multiple detected attempts pending and review them later. On Apple, use **Review climb → Find problem**. On Zepp, open **Nearby → Problems** at rest or **Review → climb → Choose problem → Find problem**. In Bouldering Auto, BACK during a live climb ends it and opens the result. Choose **More → Not a climb** on Zepp and confirm to remove a false detection. Climbing detects pitch starts by default for both Lead and Top rope; manual starts remain available. Pitch auto-finish and lead-fall detection are separate options. If readings stop mid-climb, Crux uses the recorded starting elevation when readings return. Lead falls are estimates from rapid altitude changes and supporting motion, not a safety measurement. Slow falls, sensor gaps, lowering and noise can cause missed or false detections. Review detected entries and results.
- Climbing starts at rest/belay. Pitch starts, route tools and linked-pitch controls are available for Lead and Top rope. Automatic pitch starts are on by default; the setting is independent of optional lowering detection, automatic fall detection, pause and manual finish controls. Starts can be made manually, and turning automatic pitch start off preserves manual starts. Next pitch finishes the current pitch and starts a linked entry. Switching route starts a new route. Each linked entry can have its own grade. A grouped entry keeps one overall result and pitch count, with optional individual pitch grades.

- In **Finish session**, **Keep tracking** returns to your recording. **Discard session** asks you to confirm before removing the current Crux recording. Earlier logs remain. **Save & finish** stores the session locally and attempts phone sync. If Crux cannot verify a recording after an interruption, it keeps the checkpoint and shows **Close and retry**. Reopen Crux to retry verification. Retry Sync from the watch logbook when connected. Sync again after watch edits. Previous-climb editing supports results, grades, height, falls, pitch counts, undo and discard.

### Single pitch or multipitch

In Climbing, enable **Pitch finish** for optional automatic pitch handling. A downloaded multipitch guide supplies the next pitch first. Without a guide, or with an overall grade only, end the climb and review it as usual. A steady stop high on the wall can then show **Belay estimate**. Tap **Next pitch** to keep the same route or **New route** to pick another line. A return to base during an eligible single pitch can finish it automatically.

During a live pitch, a steady high stop lasting three minutes shows **Possible belay** and a one-time vibration. It never ends the pitch automatically. Pause and choose **End pitch** to end at the detected stop, or use it without an estimate to end at the instant you pressed Pause. Time spent paused is excluded either way. Climbing again clears the live suggestion. The next pitch stays linked to the same route and guide grade, and automatic pitch start can detect its start. This live suggestion is separate from the existing three-second post-attempt **Belay estimate**.

The estimate needs a starting height, at least 6 m of rise and three seconds of stable readings near the high point. A pause, missing or implausible readings, a gap over five seconds or moving more than 3 m from the stop clears the suggestion. Traverses, short pitches and walk-offs may need manual selection. It is a logging aid. It cannot detect whether anyone is on belay.

### Automatic fall detection

For Lead, open **Controls → Lead falls** before starting, or **Options → Auto / wrist lock → Lead falls** during a session. **Auto** follows Auto detection, **On** also detects falls with manual starts and finishes, and **Off** suppresses fall detection while Auto climb detection can continue. Phone **Settings → Climbing → Climbing defaults → Lead falls** offers **Watch default**, **On** or **Off** alongside the **Options** section. Choose **Save Climbing**, then watch **Display → Load phone** before starting. Top rope and Bouldering have no fall detection.

Recording requires the foreground and usable sensor readings. Open workout steps and steps awaiting manual confirmation keep their existing detector protections. Sensor gaps, slow drops, lowering and noise can miss or falsely report falls. Lead climbs retain the first twelve estimates per climb, including legacy Indoor lead and Outdoor rock recordings. Fall count and longest-fall totals continue beyond twelve and remain independently editable. Older summaries and manual corrections never backfill estimates.

Phone **Logbook → Review climb** shows automatically detected falls separately from your edited count. Timing and drop distance come from sensor readings and can be inaccurate.

### Linked pitch grades

Open an eligible completed rock-climbing entry’s climb details, tap the field label until **Linked pitches** is selected, then choose **Pitch grades**. This is available for groups of **2–64 pitches** within the entry’s grade system. Use **Previous** and **Next** to select a pitch and **− / +** to adjust its grade. Missing grades must be set explicitly. **Review** shows the hardest grade in that scale, and **Confirm** saves the sequence and updates the entry’s overall grade to that hardest value. **Back** or **Cancel** discards the pitch-grade draft. Sync after saving watch changes.

A group still has one recorded time, result/style and set of falls. Individual grades do not infer separate sends, times or falls, split the entry or convert between scales. Existing single-grade results and incomplete route references remain unchanged unless you explicitly record a complete sequence.

In phone Logbook, choose **Edit → Edit pitch grades** on an eligible group. Enter one exact grade per line in **Pitch grades (one per line)**, then choose **Review pitch grades → Confirm pitch grades**. These phone changes retain the watch original. Use **Clear pitch grades → Confirm clear pitch grades** before changing the overall grade or linked-pitch count. Clearing the override restores the watch sequence, and **Reset to watch version** clears the entry’s phone edits. **Cancel pitch grades** discards the draft. Resync preserves matching phone pitch edits while the watch group and sequence remain unchanged. A changed watch group or sequence discards an obsolete phone pitch override. Review again after resync.

Logbook search includes recorded pitch grades, and Journal shows their route pitch numbers alongside the overall result. Complete valid sequences on named, located routes can contribute to the personal route catalog. Personal saved history retains each recorded grade in its original scale; grades are not converted. The catalog remains personal and requires valid pitch data. Grade summaries use the hardest overall grade and count the grouped entry once.

### Climbing

Climbing records lead and top-rope sessions together. New recordings start at rest/belay and track climbing and rest, with nearby routes and recorded climb laps. Older records retain their historical approach, preparation and descent data, including travel laps, for review and export. Historical nonrock entries remain in the logbook with their recorded grades and discipline data available for review and export.

### Historical Outdoor travel laps and reminders

Older Outdoor records may contain **Approach** and **Descent** laps. Their saved travel lap details remain readable and exportable; new Climbing recordings track climb and rest only and do not create approach, preparation, descent or travel laps.

Review older travel laps under **Stats → Laps** on the watch or **Lap details** on the phone.

In phone **Settings → Climbing → Options**, set the nutrition interval to any integer from **5–60 minutes**, **90**, or **0** for Off, then **Save** and watch **Display → Load phone**. Before starting, use watch **Display → Alerts → Nutrition** to edit the saved local profile. During recording, open **Options → Climbing controls → Nutrition** to change both the current interval and that saved local profile. **Load phone** can replace it and update the current session’s nutrition setting. Reminders use active session time, skip pauses and give a foreground message/vibration when due. Changing the interval or reopening starts from the current interval position without replaying missed reminders. They provide no intake or health recommendation. [COROS nutrition alerts](https://support.coros.com/hc/en-us/articles/4956724088468-Setting-Up-Nutrition-Alerts) define comparison scope.

Crux offers manual wrist lock and optional auto-lock after ten seconds of live-screen inactivity. To unlock Climbing auto-lock, **hold BACK, then press SELECT within three seconds**. Bouldering auto-lock uses a BACK tap followed by SELECT within three seconds. Manual lock unlocks with BACK. The two-step touch alternative is Unlock, then Confirm within three seconds.

Live data pages include clocks, climb/rest times, route counts, current/last/session HR, ascent, falls, altitude and recorded phase distance/gain/loss. Battery, skin temperature, calorie-counter changes and device Load/VO₂ appear when supported. Skin readings describe surface temperature. Missing values remain unavailable. When all climb heights are missing, the watch shows a dash and the phone shows Unavailable. With some heights missing, the watch marks the sum with ≥ and the phone labels it partial. FIT omits unknown heights and sums the rest. See the display guide below for custom pages and alerts.

On compatible **Zepp API 4.2+** devices, [getUserHrZoneSettings](https://docs.zepp.com/docs/reference/device-app-api/newAPI/sensor/Workout/#getuserhrzonesettings) supplies device HR thresholds by default. In phone **Settings**, select Climbing or Bouldering and open **Options**. Supply **Maximum HR** from 100–240 bpm for starts at rounded 50/60/70/80/90% of that value. Optional **Resting HR (bpm)** must be 30–120 and at least 10 below maximum. With both supplied, starts are resting HR plus those rounded percentages of the difference between maximum and resting HR. Crux estimates neither value.

Alternatively, choose **Custom zones** and enter five strictly increasing **Zone 1–5 start (bpm)** values from 30–240. To measure six zones, add **Zone 6 start (bpm, optional)** above the fifth boundary. Each lower bound includes equality. The highest zone stays open-ended. Custom starts replace maximum/resting inputs. **Maximum / resting HR** clears custom starts, and **Use watch zones** clears manual inputs. Review the draft after switching, then **Save** and use watch **Display → Load phone** before starting. Thresholds stay fixed once initialized for a recording. Missing thresholds or readings leave measurements unavailable. Watch Live stats, Stats and phone session details show the measured split. The load calculation combines zones 5 and 6 to preserve the existing calculation. Legacy descent checkpoints preserve the split after trim; older checkpoints without that measurement keep the combined figure. **Use lactate threshold** converts a measured threshold and five or six increasing percentages from your own plan to rounded bpm starts. Check the preview before saving. Crux does not estimate the threshold. [COROS HR-zone models](https://coros.com/stories/coros-metrics/coros-heart-rate-zones-the-ultimate-guide) describe its maximum-HR, reserve and custom options, with separate model definitions.

Climbing pressure alerts are optional and run only during an active, unpaused Climbing session. A fall of **4 hPa from a sampled high within three hours** triggers an advisory. This uses raw barometer pressure without elevation compensation. Ascending can trigger it. Treat it as a pressure-drop advisory, unreliable when elevation changes. Weather and safety forecasts are unavailable.

## Climbing breaks and Resume later

In Climbing, open **Options → Breaks → Share pauses**. Sharing starts off each session. Choose **Enable sharing** to send a paused snapshot of session stats to your paired phone. The last snapshot remains after resume until a finished sync, a replacement or a manual clear in Logbook.

Pause and choose **Options → Breaks → Resume later → Save & exit**. Crux verifies the paused save and exits. Reopen Crux to continue the same paused session, then resume deliberately. Overnight breaks remain pauses. Resume later creates no finished log. [COROS in-progress activities](https://support.coros.com/hc/en-us/articles/50115465441172-View-Activities-In-Progress) and [Resume Later](https://support.coros.com/hc/en-us/articles/4409363080980-How-to-Use-Resume-Later) define comparison scope.

## Live phone

Open Crux’s Zepp settings and keep the **Live** tab visible. On watch, use **Options → Auto / wrist lock → Live phone** and turn **Live phone** On. Keep Zepp connected and the watch session in the foreground.

Live shows the exercise name, stage countdown and available HR. Press **Customize fields** to open **Optional fields** and add, remove or reorder up to ten metrics. Selections are saved per mode. **More fields** reveals additional choices. Paused sessions show a frozen timer and unavailable live sensor readings. Without fresh updates, displayed values expire after six seconds. Reconnect and keep Live open to receive new values.

For Climbing, **Live → Customize fields** also offers **Now falls**, **Now longest fall** and **Longest fall**. These share aggregate counts and estimates only, with no event times or per-pitch attribution.

Live shows metrics only. Nearby route lookup works independently of Live.

## Connect to Dofek

On a configured iPhone, open **Settings → Dofek → Connect to Dofek**. Sign in and consent on Dofek in your browser. Return to Crux and check for **Connected**. A cancelled or declined request leaves uploads off. If the app quits during sign-in, start again.

Crux sends only newly recorded Climbing and Bouldering sessions **started after connection**. Each JSON summary contains a stable ID (`crux-` plus start time in milliseconds), Climbing or Bouldering as the name, sport `climbing`, start time with the recording device’s original offset and elapsed seconds including pauses. No coordinates, attempts, notes, heart rate or FIT file go to Dofek. Imports, historical records and recordings without an original offset are excluded. Set the watch’s local time zone correctly before starting. Don’t configure another export to forward the same sessions to Dofek.

Apple Watch transfers the recording to iPhone as usual. Only the iPhone uploads, on local finish or first receipt of a saved watch file. Keep the phone available for sync. Pending summaries retry when Crux runs, including on launch or return to the foreground. **Retry pending uploads** respects server delays. A rejected or conflicting summary is reported and does not block later sessions. **Disconnect and clear pending uploads** stops new uploads and requests revocation. On both iPhone and Zepp, a workout already sent to the server may still finish uploading. If you disconnect offline, Crux retries revocation when the app launches or returns to the foreground. You can also tap **Retry disconnect**. If Crux can’t access the saved credentials, revoke access in Dofek’s **Connected apps**. Already uploaded activities remain. Crux has one active athlete per installation. After authorization expires or is revoked, connect again for future sessions. Pending workouts never transfer to another grant.

### Configure the iPhone build

- Register Crux for **Upload activities** in [Dofek Developer integrations](https://dofek.fit/developer-integrations) using the [Activity API guide](https://dofek.fit/activity-api.html). Register exactly `https://<claimed-host>/oauth/dofek`. Use the public client ID only. No client secret is used. The request asks for `activity:write offline_access` on `https://dofek.fit/api/v1`.
- Enable **Associated Domains** for `com.asherlc.crux` and refresh the iPhone provisioning profiles, including **Crux iPhone App Store CI**. Leave the watch profile unchanged. Follow [Apple’s associated domains instructions](https://developer.apple.com/documentation/xcode/supporting-associated-domains). Serve this entry in `https://<claimed-host>/.well-known/apple-app-site-association` over HTTPS without redirects, as JSON, preserving any existing associations.

```json
{"applinks":{"details":[{"appIDs":["68LEL35DQ9.com.asherlc.crux"],"components":[{"/":"/oauth/dofek"}]}]}}
```

- After generating the Xcode project and configuring signing, run this build from the repository root. Replace the public client ID and host with the registered values. Use the bare host without a scheme or path. For CI, set both `DOFEK_CLIENT_ID` and `DOFEK_HOST` as variables in the `app-store-connect` environment when registration and signing are ready. The archive script selects the phone entitlements. Without configuration the app keeps its existing HealthKit entitlements and shows Dofek as unavailable.

```sh
rtk proxy xcodebuild build -project Apple/Crux.xcodeproj -scheme Crux \
  -destination 'generic/platform=iOS' DEVELOPMENT_TEAM=68LEL35DQ9 \
  DOFEK_CLIENT_ID="<public client ID>" DOFEK_HOST="<claimed-host>" \
  CRUX_PHONE_ENTITLEMENTS=Dofek.entitlements
```

- The listed support host `asherlc.com` is a candidate only. At implementation time it returned 404 for the association file and the iPhone App ID lacked Associated Domains. Verify both the origin and Apple CDN, then install a signed build and verify the link opens Crux from another domain. Do not log callback query strings or load third-party resources on a fallback page. Tokens are stored together in the iPhone’s device-only Keychain. The watch receives no credentials.

### Zepp through a private Field room

Zepp’s [Auth component](https://docs.zepp.com/docs/reference/app-settings-api/ui/auth/) documents PKCE but doesn’t expose the exact callback, issuer validation and token exchange controls this flow requires. [Settings storage](https://docs.zepp.com/docs/reference/app-settings-api/settings-storage/) is shared with the side service and has no documented Keychain equivalent. Use the existing single-athlete [Field room](#optional-field-room) with a trusted HTTPS reverse proxy. No public Crux relay is supplied.

1. Register the relay as a public Dofek activity client with exactly `https://<relay-host>/oauth/dofek`. Set `DOFEK_CLIENT_ID`, `DOFEK_REDIRECT_URI` and `DOFEK_TOKEN_FILE` before `rtk proxy npm run connect`. Use a new absolute file path outside the checkout and web root in a private directory (0700). Run one process per athlete and file on a POSIX host. The relay requires Node’s `process.getuid()` to verify token file ownership. The relay writes the OAuth pair atomically with mode 0600. Exclude Authorization headers, cookies, bodies and callback queries from proxy logs.
2. Open the private owner link in your system browser using the registered HTTPS origin instead of the local origin, retaining the private fragment. Choose **Connect to Dofek**, consent and return to the owner tab. Allow the new tab. If you close it before finishing, select **Cancel sign-in** on the owner page before starting again. Once connected, copy the **private upload link**. Never paste the owner link or Dofek tokens into Zepp.
3. In Zepp’s Crux settings open **Settings → Dofek**, paste the upload link, then tap **Enable Dofek uploads**. Zepp stores this upload-only key locally. Treat it as private. Only sessions started after both opt-ins qualify. The side service sends summaries after phone save and retries pending items from the retained Logbook on startup, the next save or **Retry pending uploads**. Manual retry can skip the local delay after a network error. It respects server delays. Watch sync acknowledgement only confirms the phone copy. A running relay and a watch runtime that supplies the local offset are required.
4. **Disconnect Dofek** in Zepp stops new uploads and clears pending items. Disconnect on the Field room owner page as well to invalidate the link and revoke the grant, or revoke from Dofek’s **Connected apps**. If the owner page shows **Disconnect pending**, choose **Retry disconnect** after connectivity returns. The relay disables uploads and keeps only the refresh token and registration details in the private file. If the relay cannot save this state, revoke access in Dofek’s **Connected apps** before restarting the relay. Complete revocation before reconnecting. Reconnect and pair with a fresh link after expiry or a change of athlete. Closing temporary Field room invitations is separate.

Use a test account and synthetic recordings for device checks. Confirm denial leaves uploads off, an older watch transfer stays local, a new session arrives once even after resend, and disconnect stops subsequent uploads.

## Direct FIT sync

In Zepp settings, open **Settings → Strava & FIT sync**. Enter a trusted receiver’s full HTTPS upload URL and bearer token without the `Bearer` prefix. For the Crux relay, use `https://<host>/api/strava` and the relay upload token. Choose **Enable FIT uploads**. The phone stores these credentials in Zepp settings. Uploads omit coordinates.

After the phone saves a finished watch recording, it sends a single [Garmin FIT activity](https://developer.garmin.com/fit/file-types/activity/) to that URL using HTTP POST with `Content-Type: application/octet-stream` and `Authorization: Bearer <token>`. The body contains raw bytes. The URL should accept uploads directly, without redirects. No Field room host is required. Imported activities and recordings started before enabling sync are excluded. Avoid enabling both direct and Field room uploads for the same receiver.

Files can include heart rate, altitude, ascent and recorded calories. Timed climbs with known pause boundaries include FIT splits with send or attempt results, falls and grades that match the Garmin profile. Unsupported grades are omitted. The session sub-sport identifies Bouldering (`bouldering`), indoor climbing (`indoorClimbing`) or outdoor climbing (`generic`). Each split with a known discipline carries it in the Crux developer string field `crux_discipline`, even without a grade. One linked pitch group stays one attempt. Private names, labels and notes stay out of the upload. Some receivers only read the activity summary and samples.

A successful watch sync confirms the phone copy. Moving a recording to trash suspends any pending upload. Restoring it preserves a previous upload receipt. HTTP 202 means the receiver accepted the file for processing. Crux treats all 2xx responses as accepted. It retries outstanding recordings from the phone Logbook when the side service starts, on the next watch save or on **Retry pending uploads**. The receiver should tolerate duplicate deliveries if its response is lost. Generate the relay upload token once and reuse it across relay restarts. Use **Update token** for a replacement credential belonging to the same account. The relay is single-account and uses the existing single FIT destination. Disconnecting clears the saved credential and pending retries. It cannot recall files already sent.

### Automatic Strava posting

Run the Field room relay with a Strava upload token and your existing Strava OAuth credentials:

```sh
export STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… STRAVA_TOKEN_FILE=…
export CRUX_STRAVA_UPLOAD_TOKEN="$(openssl rand -hex 32)"
rtk proxy npm run connect
```

Open **Settings → Strava & FIT sync** on iPhone or Zepp, enter the full relay URL (`https://<host>/api/strava`) and the relay upload token, then tap **Enable FIT uploads**. Generate the phone relay token once and reuse it across relay restarts. New finished recordings post automatically through the same queue as direct FIT sync. Uploads omit coordinates; they apply to future finished or received sessions. The relay is single-account and uses the existing single FIT destination. For another account or receiver URL, finish any pending uploads before disconnecting. Disconnecting clears the queue.

The relay's `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` and `STRAVA_TOKEN_FILE` come from the Field room Strava setup below. Keep `CRUX_STRAVA_UPLOAD_TOKEN` out of logs and shared messages. Use a trusted HTTPS reverse proxy; the receiver must be reachable whenever the phone retries. Obtain the `activity:write` refresh token with the Strava [authorization code flow](https://developers.strava.com/docs/authentication/) using stock tools: open the authorize URL with `scope=activity:write`, exchange the code for tokens with `curl`, and store just the refresh token in an owner-only 0600 file. Avoid also enabling the Field room Strava destination for the same relay, which can duplicate uploads.

## Optional Field room

From the source checkout after installation, run `rtk proxy npm run connect`. Open the printed private owner link locally. The server listens on 127.0.0.1, port 8787 by default (override with `PORT`). For another device, use a trusted HTTPS reverse proxy at the root of a dedicated origin and open that HTTPS address with the owner link’s full # fragment. Preserve POST requests and Authorization headers. Keep the terminal, owner link, request bodies and authorization values private. The browser removes the fragment on opening, so keep your link for reopening.

Create separate links for each person or function. Anyone holding a link has its permissions for 1, 4, 12 or 24 hours. Closing the tab alone leaves the grants active. Revoke all links to remove invitations and shared room data, or stop the server to clear in-memory state. Files and data already copied or uploaded remain with their recipients.

- **Member** links allow optional group location sharing from the Field room web page. Crux watch Live sessions send metrics only to the paired phone.
- **Activity** accepts a finished session or Journal JSON and shares mode, elapsed time and climb count. GPS is optional, up to 240 samples. **Satellite background** requests the displayed map area from [Mapbox](https://docs.mapbox.com/api/maps/static-images/) using your public token. Requests disclose bounds and may incur charges.
- Owners and members can preview photos and videos locally. Save files before leaving the room.

For optional FIT delivery, configure the trusted host before startup. Under **Settings → Field room**, enable only the destinations you intend to receive future recordings. New watch sessions synced after linking can send GPS, heart rate, grades, results, falls and climb timing to the server. Disconnect each destination on the phone to stop future sends. Check status and the destination before retrying a sync. A watch save can succeed while delivery fails.

- **Strava** needs `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` and `STRAVA_TOKEN_FILE`. Use an existing [OAuth grant](https://developers.strava.com/docs/authentication/) with activity:write permission. Store just the refresh token in an owner-only 0600 file. The server updates the file when the token rotates. [Upload processing](https://developers.strava.com/docs/uploads/) may continue after submission.
- **FIT partner** posts raw FIT bytes as `application/octet-stream` over HTTPS to `CRUX_FIT_URL` using `CRUX_FIT_TOKEN` as a bearer token. **FIT archive** writes to an existing private directory supplied as `CRUX_ARCHIVE_DIR` (owner only, 0700). Protect host credentials and archive files separately.

## Watch display and alerts

In Crux, use UP/DOWN or the crown to move focus between buttons. Press SELECT to activate the focused button. BACK clears focus. Touch controls remain available.

**Live stats** shows climb time, rest time, attempts, heart rate and ascent while you record. Cycle through configured pages, built-in pages and the final four-field tap-to-customize page using touch, UP/DOWN page controls or crown rotation. Auto scroll is Off or 3, 5, 10, 15 or 30 seconds and cycles only configured pages. On Live stats, SHORTCUT returns like BACK when the device reports that key. Adjust scrolling and alerts during sessions.

Phone alerts accept exact integer thresholds. Zero disables an alert. HR limits are 30–240 bpm with low below high. Time intervals are 1–1440 unpaused minutes. Distance and ascent intervals are 1–100000 metres. Watch edits use presets. HR must stay outside the limits for five seconds of fresh readings and rearms in range. Distance uses measured phase GPS distance. Ascent includes completed and current climbs. Alerts skip pauses and background transitions. They never enable GPS.

For optional spoken alerts, open **Display → Alerts → Voice**. Voice defaults Off. Choose **English**, **Français**, **Español**, **Deutsch**, **Mandarin** (Chinese) or **Japanese**. **Try voice** tests playback at the current system volume. Watch hardware, OS support and audio routing determine audibility. Crux provides no volume or routing controls, phone relay or cloud playback. Never rely on hearing a prompt. See [Zepp media support](https://docs.zepp.com/docs/reference/device-app-api/newAPI/media/) and [COROS voice alerts](https://support.coros.com/hc/en-us/articles/38299686686484-Receive-Voice-Alerts-on-COROS-Watches).

Spoken prompts accompany foreground activity alerts, including pressure and nutrition reminders.

Clips were generated locally using [Kokoro 82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M) and German [Piper Thorsten medium](https://huggingface.co/rhasspy/piper-voices/blob/main/de/de_DE/thorsten/medium/MODEL_CARD). No model files are shipped.

## Phone logbook

Use **Logbook → Filters** to search by title, route, grade or climb beta. Filter by activity, date, effort or workout plan.

**Delete activity → Confirm delete activity** moves a phone entry to **Recently deleted** for 30 days. Restore it there or erase it permanently.

To remove a saved watch activity, open **Stats → Delete → Delete from watch**. Check the phone copy first.

In a measured session’s **Zone load estimate**, **Load context** compares earlier same-mode recordings starting from 41 calendar dates before the activity date. Eligible recordings must finish by this activity’s start, including earlier recordings on the same day. With at least six measured comparisons, their lower and upper quartiles determine **Low**, **Typical** or **High**. This describes retained observations and provides no training prescription. Watch **Stats → Zone load** shows the saved total, with **Daily zone load** pages for multi-day measurements. **Logbook → Load** checks up to twelve local logs independently of the phone’s up to 100 active activities, edits and load exclusions.

In session review, **Inspect timeline** offers **Show HR**, **Show altitude** and **Show GPS speed**, with **Elapsed seconds from session start** or **Earlier sample / Later sample** for selection. **Lap details** offers **Active only / Show all intervals** and **Previous laps / Next laps**. Missing channels and gaps stay unavailable. **Compare activities** selects another retained activity, with **Same mode** / **All modes**, **Swap reference** and **Clear reference**. Comparisons use effective phone edits and trims, measured units and separate grade scales. [COROS activity summaries](https://support.coros.com/hc/en-us/articles/15284799576980-Activities-Page-Activity-Summary) define comparison scope.

In the Zepp phone logbook, edit individual climbs, grades, route names and route notes. Use **Effort** to rate the whole session.

Session details include climb and rest time, recorded heart rate, difficulty summaries and individual attempts.

Choose **Inspect effort** to see time, heart rate and altitude at each recorded sample. Use **Previous sample**, **Next sample**, **Peak HR** and **High point** to move between readings. If a sample belongs to exactly one climb, you can open that climb.

### Session grades and measurements



Older Hangboard records remain available in history. A linked entry counts once in climb entries even when it records several pitches. In a session, **Grade and style counts** shows recorded styles and attempts or sends within each grade scale. Unknown or ungraded entries remain visible without grade conversion. Watch **Stats** includes **Sends by grade**, **Style counts** and **Climbing trip**. Climbing trip reports total measured gain, loss and GPS distance across all phases, separately from climb gain.

Recorded distance, ascent and zone totals cover measured portions only. When a session or climb entry lacks a metric, totals include the measured portions. Gaps within a recorded session can still leave partial measurements. Zone thresholds can differ between sessions. Load-excluded activities retain grade counts but skip zone totals and load estimates. These are observed records, with no inferred GPS or zone coverage. [COROS climbing analysis](https://coros.com/us/stories/coros-metrics/climbing-analysis) and [Bouldering Mode](https://support.coros.com/hc/en-us/articles/50595889332628-Bouldering-Mode) define comparison scope.

Use **Inspect effort** to examine measured heart rate and altitude. Select **Effort · Overall** or an available session phase. Some older sessions include approach, preparation and descent.

### Legacy Outdoor descent trim

For older Outdoor sessions with a final descent, use **Review trim** to choose an earlier end time. Confirm the change only after checking the duration. You can undo the trim.

Trimming changes summaries and exports while preserving the original recording. Totals use the last retained checkpoint.

### Effort and load

Effort is optional, 0–10, including zero. Saved watch ratings sync to phone **Effort (0–10)** in Climbing and Bouldering. Older Hangboard ratings remain part of their records. A phone rating takes priority. **Clear effort** suppresses the watch rating, and both phone choices survive resync. **Use watch effort** removes that override or suppression, following future watch changes even when no watch rating is currently set. Session load is effort × unpaused session minutes in arbitrary units, including climbing and rest. Unrated sessions are omitted. This follows [session-RPE](https://pmc.ncbi.nlm.nih.gov/articles/PMC8229966/). FIT omits perceived-effort ratings.

## Journal and local media

On the watch, open a finished session in any mode. Choose **Rate** or its existing **RPE N**, adjust with **−** / **+**, then **Save rating**. **Clear → Clear rating** returns it to unrated, while **Keep rating** cancels clearing. Changes save locally and attempt sync. Use **Sync** again if disconnected.

Select a session in the phone logbook and choose **Open Journal** to edit beta for individual climbs or add a cover image. The watch original stays unchanged.

**Copy Journal JSON** includes the session, its effort rating and route annotations. Older exports may contain location, health data and notes. Review them before sharing.

## Areas and routes

In Zepp, open **Areas** and search by name. Only tapping **Current Location** requests a fix from the open watch app; the phone sends coordinates rounded to three decimal places to nearby catalogue search. No trail is recorded. The default radius is 1 km. Choose 250 m or 5 km to change it.

Tap a crag in the list to download it, or tap **Show map**, pick a numbered pin on the north-up diagram and tap **Download selected area**. The phone saves the download and tries to sync it to the open watch app. If the watch is disconnected or a sector needs replacing, use **From phone** on the watch to finish.

Open **Details** on a search result to browse its validated area path, drill into child areas, and return through breadcrumbs. The phone review shows provider links only when HTTPS host, path, provider and external ID match the verified catalogue source. Links stay in phone settings storage and are omitted from watch sector data.

The phone keeps one active region destination separately from downloaded sectors. Opt in to **Auto refresh** for watch-initiated updates. App and phone area discovery uses `@dofek/climbing-catalogue` for climbing and bouldering, with Mountain Project, OpenBeta, KAYA, 8a.nu and theCrag adapters. Area-name searches use configured area-search adapters; nearby searches use adapters that support them, currently OpenBeta, theCrag and 8a.nu. Catalogue downloads support 8a.nu sportclimbing routes with their published French grades. Optional phone access under **Areas → Catalogue access** offers theCrag **Website**, **Application API**, or **Both**; Both requires an approved application key, and any session cookie is sent only for website requests. Area details show available provider-attributed descriptions, access notes, ratings and counts. Packs contain both climbing routes and bouldering problems, including V and Font grades. Re-download older areas for bouldering problems. Synced route guides can retain complete multi-pitch sequences in their published YDS, French or UIAA scale. Personal saved history retains its recorded scale. Grades are not converted or guessed.

Open **Catalogue access** from area search to enter optional credentials. On Zepp that panel stays collapsed until you open it. KAYA works anonymously; a raw token is optional. theCrag defaults to Website mode, which can use an optional authorized session cookie. Application API needs an approved application key, not a personal logbook key. If Application API is selected without a key, iPhone search uses anonymous Website mode and omits both theCrag credentials; the saved API preference stays intact. Zepp omits theCrag and asks for the key until a valid key is saved. iPhone stores these secrets in the device Keychain. Zepp stores them in local phone settings, not Keychain. Zepp `fetch` does not guarantee `redirect: "error"`. Crux still attaches each active secret only to that provider’s HTTPS catalogue requests.

For name searches, use **Details** to review routes and pitch grades. Unified results can include Mountain Project, OpenBeta, KAYA, 8a.nu and theCrag and retain source attribution. Choose **Download to phone** for one result or **Add all results** for the batch. **Downloaded to phone** holds up to 24 sectors with up to 30 routes each. Choose **Delete from phone** on a sector and confirm to free its slot. Copies already on the watch stay there.

At a climbing start with several nearby matches, choose a sector or **History**. Check the route name and first grade, especially when several routes share coordinates.

When several local routes match, a name is shortened or a position is shared, tap a candidate to review the full name, first grade and approximate range. The bearing is relative to true north from the selection fix. **Shared GPS** means several routes use the same point. Check the name and grade before tapping **Start route**. A single short, unambiguous local match starts on selection. Cancel or choose **Unlisted** if none fits. During rest, choose a route manually. Phone and watch library deletion are independent, so removing a phone sector does not erase its downloaded watch copy.

### Online catalogue on a computer

After `npm ci`, run `npm run catalogue` from this checkout and open the printed localhost address on the same computer. Expand **Online catalogue**. The server listens on 127.0.0.1 until you press Ctrl+C. Keep it private.

- **By area name** sends the name to Mountain Project and OpenBeta. Choose **View routes** under the right area to request its direct routes from that provider. Try **Northeast Face** under Cragmont Park. If one provider fails, you can still use the other.
- **Near coordinates** sends the entered location and radius to OpenBeta. The results are partial. Each search shows up to 25 areas per provider. Direct route lists stop at 200. Try a smaller subarea for a large crag.
- **My theCrag logbook** uses your [personal supporter key](https://www.thecrag.com/en/article/logbookreadapi). **Load page** sends the key through the local server to theCrag for one page of your ascents. Crux clears the key field, omits private notes from results and never uses the logbook to query public sources. Enter missing coordinates yourself. Clear results and your selection when finished.

Use **Add to map** for rock routes with a supported YDS grade. Area points may be shared by several routes. Review the position and any published OpenBeta pitches in **Your route map** before exporting. Catalogue route guides use supported YDS grades. Phone OpenBeta and synced route guides can retain other published scales for complete multi-pitch sequences. Verify the last pitch against a current guidebook. Copy or download the map and import it into phone **Areas**, then validate and save the reviewed routes for download on the watch. Exports include selected names, coordinates, grades and source labels. Treat them as private. **Reopen route map** supports exports from the bundled snapshot only.

The local server keeps its provider-specific explorer. Phone area, route and boulder name search uses the published [`@dofek/climbing-catalogue` package](https://www.npmjs.com/package/@dofek/climbing-catalogue) to unify matching areas, discover child areas and retain source attribution in downloaded packs. The desktop explorer stays on Mountain Project and OpenBeta. KAYA area-climb reads paginate within the provider’s request limit. In phone area search, enter a KAYA gym name such as Pacific Pipe in Oakland.

### Route library

Search by area name on your phone to download its climbs and the climbs in its subareas. Saved areas keep each catalogue's full path, so the same crag can appear under different regional folders. Open any folder to browse its children or search the entire branch by name or grade. Climbing shows roped routes and Bouldering shows problems. On iPhone and Apple Watch, use the up arrow to return to the parent. Older downloads still work as individual areas. Download them again to get the hierarchy.

Named downloads retain up to six starting areas per provider, prioritizing returned ancestors, then follow up to 64 native source IDs and can return up to 24 sectors in total. For a larger tree, search for a smaller subarea. Coverage depends on the source. Coordinate searches stay within the chosen radius. Custom area packs can supply an optional `"path": ["Valley", "West", "Wall"]` from the top area through the pack's own area.

Crux uses sectors downloaded to the watch; the app does not ship the catalogue database. Phone saved sectors stay separate from the selected area. Review routes and confirm before replacing a sector or the active region destination.

On the watch, open **Choose route → Find route** in review or **GPS → Routes** during a session. Bouldering **Problems**, nearby **Problems** and review **Saved** open a read-only area browser. Manage downloads in **Settings → Offline areas**. A route is optional. To record without one, tap **Done** in review.

- On an empty watch, the route picker points to **Settings → Offline areas**. Use **From phone** there to list areas saved in the Zepp phone app, download an area or tap **Get all**. Use **Sync region** to refresh a saved destination. **Remove all** clears downloaded areas on this watch after confirmation. It keeps phone copies, the selected map and the logbook.
- In **Browse areas**, choose **All routes** or **All problems** at any level to search the whole branch without GPS.
- **Settings → Climbing → Custom start → Choose route** checks downloaded areas and online routes within 150 m. It requests a fix without starting a timed trail. **Browse areas** and **Search by name** remain available during the lookup and from nearby results; name search covers downloaded areas and checks online for names of 3–60 characters.

During a Climbing session, search by name to see saved routes and online matches together. On Zepp, open **Routes → Search by name** and tap **Done**. On iPhone and Apple Watch, open the route picker and submit a name or tap **Search catalogue**. Use 3–60 characters for online search. Name searches send the name without GPS coordinates or session data. No area download is required. Saved routes remain available offline.

Grades appear beside the results. Check the name and approximate location, then choose **Prepare route** before starting or **Use route** at rest. During a climb you can preview routes. In setup, **Clear** removes the prepared route and leaves recording stopped. A selected crag gives priority to exact matches, then to references within 30 m or in the same crag within 150 m.

On a custom Climbing start or an explicit route switch, review nearby choices and explicitly choose **Start route** or **Unlisted**. Downloaded sectors and loaded personal routes take priority. The nearby-route prompt can also open **Nearby** while **Unlisted** remains available. Automatic sector suggestions require fresh GPS. Confirmation checks a new fix within 150 m of the selected point. Movement or a lost fix can require another review. Without an eligible exact local guide, a nearby route selection supplies its single-grade YDS reference for deliberate recording. Check names, grades and location against a current guidebook and conditions before relying on them. Real-watch testing is still required.

The local catalogue includes route data from the prior raw [OpenBeta CC0 snapshot dated 2026-12-13](https://github.com/OpenBeta/parquet-exporter/releases/tag/v2026-12-13), stored at `.tools/openbeta.dat`. The snapshot has 141,192 eligible named US/Canada rock routes. The Zepp package does not include this snapshot. Invalid records, duplicates and conflicting grades are skipped during generation. Coverage is incomplete and coordinates are shared approximate references. Each route provides one overall YDS grade and unknown pitch count. In the bundled route book, enter **Route or area name**, optionally choose **Overall YDS grade** or **Near entered coordinates**, then **Search routes**. For example, search **Yosemite Snake Dike** with **5.7**. **Select route** adds up to 30 entries to **Your route map** within the 22 KiB limit. Review points, set **Map name**, then **Copy JSON** or **Download .json**. Paste/import into phone Areas, validate and select the map, save the reviewed routes and download them on the paired watch. Only selected routes are exported. The bundled book searches locally without location permission, network requests or coordinate upload.

In **Your route map**, open **Pitch guide**, enter **2–64 exact YDS grades**, one per line in **Ordered pitch grades**, and choose **Save guide**. **Cancel** discards the draft. **Clear guide** restores the original overall reference after confirmation. Guides stay in browser memory until exported. To resume an export from the same book edition, use **Reopen route map → Saved route JSON → Open map**. Missing routes, extra map layers, changed single reference grades and duplicate routes are rejected. Map names and valid individual grades can be edited without detection, so review the reopened content.

Watch guide lookup matches the route name and coordinates against loaded personal routes and nearby saved sectors.

**LOCAL GUIDE** shows the pitch count and hardest grade separately from a single-grade sector reference. Tap **Next** on the pitch row to inspect each grade. Start at P1 even if you previewed another pitch. Confirm with **Prepare route**, **Use route** or **Start route**, then follow the existing deliberate P2 progression. Changed local guide data requires another review. A sector reference has no inferred pitches.

<details>
<summary>Optional route-book regeneration</summary>

Only the local catalogue uses this snapshot. The watch app uses downloaded sectors and online searches. To regenerate the catalogue data, use GitHub CLI and stock DuckDB **2.0.1** with the [OpenBeta exporter](https://github.com/OpenBeta/parquet-exporter). In a clean temporary directory, download the fixed release and check its SHA-256.

```sh
rtk proxy gh release download v2026-12-13 -R OpenBeta/parquet-exporter -p openbeta-climbs.parquet
rtk proxy shasum -a 256 openbeta-climbs.parquet
```

The expected SHA-256 is `b61e17b4d68e4bf6125f73f87ccbee4af0fdf1310344980bdd3ce8de51a614a5`. Continue only on an exact match, then export the fixed columns and order in that directory.

```sh
rtk proxy duckdb -c "COPY (SELECT climb_name,grade_yds,country,state_province,region,area,crag,latitude,longitude FROM read_parquet('openbeta-climbs.parquet') WHERE country IN ('USA','Canada') AND (is_sport OR is_trad OR is_top_rope OR is_alpine) ORDER BY climb_id) TO 'routes.json' (FORMAT JSON, ARRAY true)"
```

From the Crux repository root, write `.tools/openbeta.dat` using the exported file’s absolute path. The local catalogue reads this snapshot. The Zepp package does not include it.

```sh
rtk proxy node .tools/route-book.js /path/to/routes.json
```

</details>

### Long routes and pitch guides

Phone **Areas** searches climbing catalogues by area name and shows paginated route and pitch details with source attribution. Use **Download to phone** on one result, or **Add all results** for the batch, to add sectors to the local library; replacing an existing phone sector requires confirmation. The watch reads sectors from that phone library through **Settings → Offline areas → From phone**. The selected area and its results remain available for review. Each route allows up to 64 known pitches within the pack’s 22 KiB budget. Split labels such as 5.10a/b remain unchanged.

To prepare a guide on Zepp, open **Settings → Climbing → Custom start → Choose route** and choose a route from a downloaded area. Check the pitch order and grades before confirming.

The kit includes **Crux-Long-Wall-0.46.0.json**, a copy of [examples/long-wall.json](examples/long-wall.json), alongside **Crux-Example-0.46.0.json**. Both are separate files outside npm builds. **Long Wall Practice → Granite Lantern** is fictional, never for navigation and represents no real route. Select it for practice, start P1 at 5.7, group through P16 and confirm **Hardest 5.10b YDS**. Choose **End climb → Done**, check the P17 prefill at 5.8, press **Start climb**, then group through P31 and confirm **Hardest 5.11a YDS**. The two entries record 16 + 15 pitches.

Review raw manual counts through **Height / falls / pitches → Linked pitches**. Manual counts do not invent missing individual grades. The phone’s personal-route catalog retains up to 30 routes or 720 pitch records total, with at most 64 per line. A grouped entry without a complete known guide-grade list excludes that whole route from the catalog. Missing coordinates, invalid grades and budget limits can also omit routes. Check the guide against your own source, review counts and sync after edits.

During active pitches Crux filters large GPS jumps before matching nearby climbs. Reflections from a steep wall can still make a fix inaccurate.

## Export and retention

In phone session detail, copy **Session JSON** to save a recording. For FIT uploads, see [Direct FIT sync](#direct-fit-sync).

Older Hangboard records remain readable and support FIT sync.

The watch holds 12 saved sessions. At capacity, open **Logbook** and verify the phone copy before deleting an activity.

The watch retains up to 240 rows of heart rate and altitude readings, reducing sample density as the session grows.

Storage failure, app removal or clearing data can lose records. There is no cloud backup. Review sensor estimates and keep exported files private. Optional hardware, native sensor fields and firmware behavior vary by device. Real-watch validation remains necessary for route matching, workout controls and sensor behavior. COROS proprietary training algorithms are unavailable.

## Reviewing a session

On the watch, the grade leads during a climb and the timer leads during rest. In the route results, turn the crown to focus a route first. **Shared GPS** means multiple nearby entries share coordinates. Confirm the name and grade before starting.

For bouldering with Auto on, open tracking controls at rest and enable **Low moves** to try detecting short rises during sustained motion. This option can mistake walking or pressure changes for attempts. Use manual controls for level traverses or quiet wrist movement. Automatic fall detection uses impact or recovery evidence and can miss real falls or count lowering. Never rely on them for safety.

In phone **Logbook**, **Climb sequence** shows five entries at a time. Tap a grade to review the entry. Bar lengths use each grade scale independently. In Crux Journal, **Compare climbs** shows recorded grades, results, times, ascent, falls and average HR. This table stays out of the shared timeline.

## Paired checks for Zepp and Apple Watch

For Zepp, check an offline route and nearby suggestion on the watch. Confirm the route, record a climb, correct the grade, save and reopen it on the phone. Repeat with location off. Use known recordings to check automatic fall detection. Verify that heart rate stops on pause and resumes with fresh readings. Confirm that Live and FIT uploads omit coordinates.

For Apple Watch, test on a provisioned paired iPhone and Watch with HealthKit enabled on both targets. Start on the Watch, check phone status, pause and resume, review an automatic attempt, then finish. Check for one Health workout and matching logbook totals. Repeat with the phone disconnected and retry the transfer after reconnecting. Verify wrist-down sampling, sensor accuracy and battery life during a real climb.
