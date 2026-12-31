import XCTest

#if DEBUG && targetEnvironment(simulator)
private struct WatchParity: Decodable {
    let modes: [String]
    let pause: [String]
    let pitchPause: [String]
    let finish: [String]
    let confirm: [String]
}

@MainActor
final class WatchParityTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    private func load() throws -> WatchParity {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "watch-parity", withExtension: "json"))
        return try JSONDecoder().decode(WatchParity.self, from: Data(contentsOf: url))
    }

    private func wait(_ e: XCUIElement, _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.exists || e.waitForExistence(timeout: 5), name, file: file, line: line)
    }

    private func tap(_ app: XCUIApplication, _ label: String, byPrefix: Bool = false, file: StaticString = #filePath, line: UInt = #line) {
        let q = byPrefix ? app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", label)) : app.buttons.matching(NSPredicate(format: "label == %@", label))
        let b = q.firstMatch
        if !b.exists { app.swipeUp() }
        if b.exists, !b.isHittable {
            if b.frame.minY > app.frame.maxY { app.swipeUp() } else { app.swipeDown() }
        }
        wait(b, label, file: file, line: line)
        b.tap()
    }

    private func ordered(_ app: XCUIApplication, _ labels: [String], file: StaticString = #filePath, line: UInt = #line) {
        var elements: [XCUIElement] = []
        for label in labels {
            let e = app.buttons[label]
            wait(e, label, file: file, line: line)
            elements.append(e)
        }
        let frames = elements.map(\.frame)
        let screen = app.frame
        for (i, f) in frames.enumerated() {
            XCTAssertLessThanOrEqual(f.maxX, screen.maxX + 4, labels[i], file: file, line: line)
            XCTAssertGreaterThanOrEqual(f.minX, -2, labels[i], file: file, line: line)
            if i > 0 { XCTAssertLessThan(frames[i - 1].maxY - 1, f.minY + 1, "\(labels[i - 1]) then \(labels[i])", file: file, line: line) }
        }
    }

    private func orderedActions(_ app: XCUIApplication, _ labels: [String], file: StaticString = #filePath, line: UInt = #line) {
        ordered(app, labels, file: file, line: line)
        XCTAssertEqual(app.otherElements["pausedSessionControls"].buttons.allElementsBoundByIndex.map(\.label), labels, file: file, line: line)
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    func testBoulderingParitySave() throws { try run(mode: "Bouldering", save: true) }
    func testBoulderingParityDiscard() throws { try run(mode: "Bouldering", save: false) }
    func testClimbingParitySave() throws { try run(mode: "Climbing", save: true) }
    func testClimbingParityDiscard() throws { try run(mode: "Climbing", save: false) }

    private func run(mode: String, save: Bool) throws {
        let f = try load()
        XCTAssertEqual(f.modes, ["Climbing", "Bouldering"])
        let app = XCUIApplication()
        app.launchArguments = ["-watchParity", "-healthWorkouts", "NO", "-automaticClimbs", "YES", "-autoPitchStart", "YES"]
        app.launch()

        ordered(app, Array(f.modes.reversed()))

        tap(app, mode)
        let choose = mode == "Bouldering" ? "Choose problem" : "Choose route"
        wait(app.buttons[choose], choose)

        if !save {
            let detection = mode == "Climbing" ? "Pitch start" : "Auto"
            tap(app, "\(detection): On")
            wait(app.buttons["Climb"], "Manual start after turning off detection")
            tap(app, "\(detection): Off")
            wait(app.buttons["Start manually"], "Automatic detection restored")
            tap(app, "Pause")
            orderedActions(app, f.pause)
            tap(app, "Finish")
            orderedActions(app, f.finish)
            tap(app, "Discard session")
            let dialog = app.tables.firstMatch
            wait(dialog.staticTexts["Discard this paused session?"], "Discard confirmation")
            XCTAssertEqual(dialog.buttons.allElementsBoundByIndex.map(\.label), f.confirm)
            shot("\(mode)-discard-confirm")
            dialog.buttons["Keep tracking"].tap()
            wait(app.buttons["Save & finish"], "Finish choices after keep tracking")
            tap(app, "Discard session")
            wait(dialog.staticTexts["Discard this paused session?"], "Discard confirmation again")
            dialog.buttons["Discard session"].tap()
            wait(app.staticTexts["Finished sessions will appear here."], "Empty home")
            shot("\(mode)-discard-home")
            return
        }

        tap(app, "Start manually")
        wait(app.buttons["Pause"], "Live after start")

        tap(app, "Pause")
        shot("\(mode)-save-pause")
        let pauseButtons = mode == "Climbing" ? f.pitchPause : f.pause
        orderedActions(app, pauseButtons)

        tap(app, "Resume")
        wait(app.buttons["Pause"], "Live after resume")
        tap(app, "Pause")

        if mode == "Climbing" {
            tap(app, "End pitch")
            wait(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Next pitch")).firstMatch, "Next pitch")
            tap(app, "Next pitch", byPrefix: true)
            tap(app, "Record pitch and continue")
        } else {
            tap(app, "Resume")
        }

        tap(app, "Flash")
        wait(app.buttons["Pause"], "Rest after flash")
        if mode == "Climbing" {
            wait(app.buttons["Review climb 2"], "Review climb 2 exists")
        }
        tap(app, "Pause")
        orderedActions(app, f.pause)

        tap(app, "Finish")
        shot("\(mode)-save-finish")
        orderedActions(app, f.finish)

        tap(app, "Keep tracking")
        wait(app.buttons["Finish"], "Finish after keep tracking")
        tap(app, "Finish")

        tap(app, "Save & finish")
        wait(app.staticTexts["Logbook"], "Home after save")
        shot("\(mode)-save-home")
        let expected = mode == "Climbing" ? "1 of 3 sent" : "1 of 1 sent"
        let row = app.staticTexts[expected]
        XCTAssertTrue(row.waitForExistence(timeout: 8), expected)
    }
}
#endif
