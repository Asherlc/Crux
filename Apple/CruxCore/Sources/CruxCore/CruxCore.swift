import CQuickJS
import Foundation

public struct Totals: Decodable {
    public let totalDuration, climb, rest: Int64
    public let sends, routes, pitches: Int
    public let hardest: [String: String]
    public let heartRateAvg, heartRateMax: Double?
    public let ascentM: Double
    public let falls: Int
}

public struct Detection: Decodable {
    public let state: String
    public let start, finish: Bool?
    public let fallM: Double?
}

public struct ClimbingChoices: Decodable {
    public let disciplines, systems, styles: [String]
    public let grades: [String: [String]]
}

public struct FallEvent: Decodable {
    public let at: Int64
    public let metres: Double
}

/// One engine per logbook. All timestamps and durations are milliseconds.
/// Session strings are opaque Crux JSON, safe to persist without re-encoding.
@MainActor
public final class CruxCore {
    private let runtime: OpaquePointer
    private let context: OpaquePointer

    private var transferLoaded = false

    public init() throws {
        guard let runtime = JS_NewRuntime() else { throw EngineError("Cannot create QuickJS runtime") }
        guard let context = JS_NewContext(runtime) else {
            JS_FreeRuntime(runtime)
            throw EngineError("Cannot create QuickJS context")
        }
        // Finish initializing before evaluation so deinit owns both pointers
        // even if evaluating the bundle throws.
        self.runtime = runtime
        self.context = context
        try evaluate("core")
    }

    private func evaluate(_ resource: String) throws {
        guard let url = Bundle.module.url(forResource: resource, withExtension: "js") else {
            throw EngineError("Missing Crux JavaScript bundle: \(resource)")
        }
        try evaluate(url)
    }

    private func evaluate(_ url: URL) throws {
        let source = try String(contentsOf: url, encoding: .utf8)
        let result = JS_Eval(context, source, source.utf8.count, url.lastPathComponent, JS_EVAL_TYPE_GLOBAL)
        defer { JS_FreeValue(context, result) }
        if JS_IsException(result) { throw exception() }
    }

    deinit {
        JS_FreeContext(context)
        JS_FreeRuntime(runtime)
    }

    public func grades(system: String) throws -> [String] {
        try decode(call("grades", system))
    }

    public func start(mode: String, now: Int64, automatic: Bool = false, health: Bool = false,
                      settings: String = "{}") throws -> String {
        let startDate = Date(timeIntervalSince1970: Double(now) / 1000)
        let utcOffsetMinutes = TimeZone.current.secondsFromGMT(for: startDate) / 60
        return try call("start", mode, String(now), String(automatic), String(health), settings, String(utcOffsetMinutes))
    }

    public func choices(mode: String, discipline: String) throws -> ClimbingChoices {
        try decode(call("choices", mode, discipline))
    }

    public func configure(_ json: String, discipline: String, system: String, grade: String, now: Int64) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: ["discipline": discipline, "system": system, "grade": grade])
        return try call("configure", json, String(now), String(decoding: data, as: UTF8.self))
    }

    public func settings(_ json: String, leadFalls: Bool, pitchAutoFinish: Bool, autoPitchStart: Bool? = nil, automatic: Bool? = nil, lowMoves: Bool, now: Int64) throws -> String {
        var options: [String: Any] = ["leadFalls": leadFalls, "pitchAutoFinish": pitchAutoFinish, "lowMoves": lowMoves]
        if let autoPitchStart { options["autoPitchStart"] = autoPitchStart }
        if let automatic { options["auto"] = automatic }
        let data = try JSONSerialization.data(withJSONObject: options)
        return try call("settings", json, String(now), String(decoding: data, as: UTF8.self))
    }

    public func falls(_ json: String, index: Int) throws -> [FallEvent] {
        try decode(call("falls", json, String(index)))
    }

    /// Motion rows contain milliseconds, acceleration in cm/s² and angular velocity in degrees/s.
    public func sample(_ json: String, now: Int64, grade: String, altitude: Double? = nil,
                       heartRate: Double? = nil, hrSource: String? = nil, point: [String: Double]? = nil, motion: [[Double]] = []) throws -> String {
        struct Reading: Encodable {
            let altitude, heartRate: Double?
            let hrSource: String?
            let point: [String: Double]?
            let motion: [[Double]]
        }
        let data = try JSONEncoder().encode(Reading(altitude: altitude, heartRate: heartRate, hrSource: hrSource, point: point, motion: motion))
        return try call("sample", json, String(now), grade, String(decoding: data, as: UTF8.self))
    }

    public func review(_ json: String, index: Int, style: String, grade: String? = nil, problem: String? = nil) throws -> String {
        try call("review", json, String(index), style, grade ?? "", problem ?? "")
    }

    public func startAttempt(_ json: String, grade: String, now: Int64, point: [String: Double]? = nil) throws -> String {
        let pointJSON = String(decoding: try JSONEncoder().encode(point), as: UTF8.self)
        return try call("startAttempt", json, String(now), grade, pointJSON)
    }

    public func nextPitch(_ json: String, grade: String, now: Int64, point: [String: Double]? = nil) throws -> String {
        let pointJSON = String(decoding: try JSONEncoder().encode(point), as: UTF8.self)
        return try call("nextPitch", json, String(now), grade, pointJSON)
    }

    public func endPitch(_ json: String, now: Int64) throws -> String {
        try call("endPitch", json, String(now))
    }

    public func finishAttempt(_ json: String, style: String, now: Int64) throws -> String {
        try call("finishAttempt", json, String(now), style)
    }

    public func pause(_ json: String, now: Int64) throws -> String {
        try call("pause", json, String(now))
    }

    public func resume(_ json: String, now: Int64) throws -> String {
        try call("resume", json, String(now))
    }

    public func finish(_ json: String, now: Int64) throws -> String {
        try call("finish", json, String(now))
    }

    public func markRecording(_ json: String, device: String, at: Int64) throws -> String {
        try call("markRecording", json, device, String(at))
    }

    public func watchWorkout(_ json: String) throws -> String {
        try call("watchWorkout", json)
    }

    public func reconcile(watch: String, phone: String, now: Int64) throws -> String? {
        let merged = try call("reconcileRecordings", watch, phone, String(now))
        return merged.isEmpty ? nil : merged
    }

    public func totals(_ json: String, now: Int64) throws -> Totals {
        try decode(call("totals", json, String(now)))
    }

    public func zoneLoad(_ json: String) throws -> Double? {
        try decode(call("zoneLoad", json))
    }

    /// Pass "{}" for the first sample and return the previous state on later calls.
    public func detect(state: String, now: Int64, altitude: Double, kind: String) throws -> Detection {
        try decode(call("detect", state, String(now), String(altitude), kind))
    }

    func decode<T: Decodable>(_ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // Only the bundled module is evaluated. User data crosses the boundary as
    // values, never as source code.
    func call(_ name: String, _ arguments: String..., bridgeName: String = "CruxBridge") throws -> String {
        // Recording never needs the FIT SDK and its large device profile.
        if bridgeName == "CruxTransfer", !transferLoaded {
            try evaluate("transfer")
            transferLoaded = true
        }
        let global = JS_GetGlobalObject(context)
        defer { JS_FreeValue(context, global) }
        let bridge = JS_GetPropertyStr(context, global, bridgeName)
        defer { JS_FreeValue(context, bridge) }
        let function = JS_GetPropertyStr(context, bridge, name)
        defer { JS_FreeValue(context, function) }
        if JS_IsException(function) { throw exception() }

        var values = arguments.map { JS_NewStringLen(context, $0, $0.utf8.count) }
        defer { for value in values { JS_FreeValue(context, value) } }
        if values.contains(where: JS_IsException) { throw exception() }
        let result = JS_Call(context, function, bridge, Int32(values.count), &values)
        defer { JS_FreeValue(context, result) }
        if JS_IsException(result) { throw exception() }
        guard let text = JS_ToCString(context, result) else { throw exception() }
        defer { JS_FreeCString(context, text) }
        return String(cString: text)
    }

    public struct CatalogueRequest: Decodable, Sendable {
        public let url: String
        public let method, body: String?
        public let headers: [String: String]?
    }

    // Keep provider code and outstanding promises separate from the workout engine.
    public static func lookupClimbs(bouldering: Bool, query: String,
                                    fetch: @escaping @Sendable (CatalogueRequest) async throws -> String) async throws -> [String] {
        struct Batch: Decodable {
            let requests: [CatalogueRequest]?
            let rows: [String]?
            let error: String?
        }
        guard let url = Bundle.main.url(forResource: "catalogue", withExtension: "js") else {
            throw EngineError("Missing climbing catalogue")
        }
        let engine = try CruxCore()
        try engine.evaluate(url)
        _ = try engine.call("startClimbLookup", bouldering ? "boulder" : "route", query, bridgeName: "Catalogue")
        while true {
            try Task.checkCancellation()
            var jobContext: OpaquePointer?
            while true {
                let status = JS_ExecutePendingJob(engine.runtime, &jobContext)
                if status == 0 { break }
                if status < 0 { throw engine.exception() }
            }
            let batch: Batch = try engine.decode(engine.call("lookupStep", bridgeName: "Catalogue"))
            if let rows = batch.rows { return rows }
            guard let requests = batch.requests, !requests.isEmpty else {
                throw EngineError(batch.error ?? "Catalogue unavailable")
            }
            let bodies = await withTaskGroup(of: (Int, String?).self) { group in
                for (index, request) in requests.enumerated() {
                    group.addTask { (index, try? await fetch(request)) }
                }
                var replies = [String?](repeating: nil, count: requests.count)
                for await (index, body) in group { replies[index] = body }
                return replies
            }
            try Task.checkCancellation()
            let json = String(decoding: try JSONEncoder().encode(bodies), as: UTF8.self)
            _ = try engine.call("resolveLookupReplies", json, bridgeName: "Catalogue")
        }
    }

    private func exception() -> EngineError {
        let value = JS_GetException(context)
        defer { JS_FreeValue(context, value) }
        guard let text = JS_ToCString(context, value) else { return EngineError("QuickJS error") }
        defer { JS_FreeCString(context, text) }
        return EngineError(String(cString: text))
    }

    private struct EngineError: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }
}
