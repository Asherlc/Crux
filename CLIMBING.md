# Crux climbing review

Crux supports roped climbing sessions from start through grade and send review. **Climbing** begins at rest/belay and detects pitch starts by default for both Lead and Top rope, with an independent opt-out. Pitch linking, route suggestions and optional single-pitch auto-finish are available for both disciplines. Lead fall estimates apply only to Lead. Bouldering and Training are separate activities. This is a feature comparison, not a claim of full parity with COROS. Real-wall accuracy remains unmeasured.

This comparison uses the climbing workflows in the COROS guides below. General navigation, terrain editing, media capture and general fitness tools are outside the assessment. **Ready** means the workflow is implemented and has automated coverage in Crux. **Partial** identifies a specific missing step. **Field check** means software tests exercise the behavior but cannot establish sensor accuracy or usability on the wall. The table does not imply complete feature parity.

## At the gym

Compared with [COROS Indoor Climb](https://support.coros.com/hc/en-us/articles/11216429256084-Indoor-Climb-mode) and [Bouldering](https://support.coros.com/hc/en-us/articles/50595889332628-Bouldering-Mode). Crux uses **Climbing** for roped sessions and selects Lead or Top rope as the discipline.

| Task | Assessment | Experience in Crux |
| --- | --- | --- |
| Lead, top rope and mixed sessions | Ready | Start Climbing and choose Lead or Top rope. Change discipline between attempts; a mixed day stays in one log. Manual recording works without sensor readings. |
| Grade and log an attempt | Ready | Choose a scale, record the outcome and discard a false start. V and Font are available for boulders. Scale changes preserve the grades already logged. |
| Read the watch mid-climb | Ready | The grade and climb state take priority. Rest has a separate timer. One- and two-field Data pages give larger readings. The standalone app supports button and crown navigation. |
| Detect roped climbs and rests | Field check | Automatic pitch starts are on by default for Lead and Top rope. Motion and height changes drive detection. Finishing at a different elevation can leave a pitch open; manual finish remains available. |
| Count boulder problems | Field check | Low moves helps with short traverses. Walking around the gym can look like an attempt. Compare against a manually counted circuit. |
| Review lead falls | Field check | Detection can run during manually started leads. Stats and phone review show up to 12 confirmation times per climb alongside editable totals. Estimated drops and confirmation times can differ from the actual event. |

## At the crag

Compared with [COROS Outdoor Climb](https://support.coros.com/hc/en-us/articles/4405798535060-Using-Outdoor-Climb-Mode), [route detection](https://support.coros.com/hc/en-us/articles/50075135255956-Climbing-Route-Name-Detection) and the [Climb/Rest shortcut](https://support.coros.com/hc/en-us/articles/55942235926292-December-2026-Feature-Update-Overview).

| Task | Assessment | Experience in Crux |
| --- | --- | --- |
| Start at the wall and track pitches | Ready | Climbing and Climbing Workout sessions begin at rest/belay. Lead and Top rope detect pitch starts by default, with manual starts and an independent opt-out. Track climbing and rest/belay with pause and finish. Optional lowering detection can finish a single pitch. |
| Find a crag and route offline | Partial | Fresh GPS finds candidates within 150 m. The watch prioritizes the selected crag, sorts ties by distance and can filter by first grade. Full names, estimated range and shared-point warnings aid selection. Identical coordinates still need your judgment. |
| Get names and grades without a phone | Partial | Downloaded sectors are available offline. Use **Climbing → Routes → Sync region** for the saved destination; manually downloaded sectors remain available too. Single-grade personal references remain YDS. |
| Locate a route against a steep wall | Field check | Jump filtering helps with isolated bad fixes. Reflections can still move the apparent position. Crux can display a supported host GPS mode but cannot switch it automatically. |
| Finish a single pitch | Field check | Optional auto-finish looks for a return to starting height. Linked climbs and multipitch guides have guards against early closure. |
| Belay, continue or change line | Field check | A known guide prefills the next pitch. Otherwise a stable elevated stop can suggest linking the next effort. Transition follows the suggestion. New route overrides it. Short or traversing pitches may require manual input. |
| Link pitches and correct grades | Ready | Watch and phone accept ordered grades for groups of 2–64 pitches and recompute the hardest grade. One linked effort keeps its own total duration and result. |

## After the climb

| Task | Assessment | Experience in Crux |
| --- | --- | --- |
| Review pitches against time and height | Ready | Phone Logbook visualizes pitch progression against time and elevation. Linked pitches share a span; active numbered pitches and grades lead review. Missing readings limit detail. |
| Correct an entry | Ready | Edit route names, grades, style, falls and pitch count after sync. Compatible phone edits persist on resync. |
| Track progress by grade | Ready | Review the climb sequence and use Trends Redpoint personal bests for recorded sends by scale. Comparisons cover retained history, so check the available dates before interpreting trends. |
| Follow a climbing workout | Ready | Training sessions combine target grades, repetitions and rests. Use manual confirmation for problems that Bouldering Auto misses. |

## What the replay verified

Synthetic readings exercised the single-pitch return, an elevated rest followed by pitch two, sensor gaps, lowering, manual overrides and changed route data in the watch tests. A Zepp OS simulator run showed the shared-point review and linked second pitch. These checks establish state transitions and screen behavior only.

## What still needs testing

Use a known gym circuit to check missed starts, false attempts and rest timing. Compare route suggestions with a known dense crag and check guide advancement against a familiar multipitch route. Review existing recordings for fall estimates. No deliberate fall is needed.

[Recording controls](README.md#record-a-climb) · [Route library](README.md#route-library) · [Phone review and workouts](README.md#phone-logbook-and-workouts)

Automated coverage includes [watch interactions](test/watch-page.test.js), [detection](test/detection.test.js), [route selection](test/book-view.test.js), [phone Areas](test/area-phone.test.js), [pitch review](test/pitch-profile.test.js), [Logbook](test/logbook.test.js) and [workouts](test/workouts.test.js).
