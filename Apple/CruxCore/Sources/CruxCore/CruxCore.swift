import CQuickJS
import Foundation

public struct Totals: Decodable {
    public let totalDuration, climb, rest: Int64
    public let sends, routes: Int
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

/// One engine per logbook. All timestamps and durations are milliseconds.
/// Session strings are opaque Crux JSON, safe to persist without re-encoding.
@MainActor
public final class CruxCore {
    private let runtime: OpaquePointer
    private let context: OpaquePointer

    public init() throws {
        guard let url = Bundle.module.url(forResource: "core", withExtension: "js") else {
            throw EngineError("Missing Crux JavaScript bundle")
        }
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let runtime = JS_NewRuntime() else { throw EngineError("Cannot create QuickJS runtime") }
        guard let context = JS_NewContext(runtime) else {
            JS_FreeRuntime(runtime)
            throw EngineError("Cannot create QuickJS context")
        }
        // Finish initializing before evaluation so deinit owns both pointers
        // even if evaluating the bundle throws.
        self.runtime = runtime
        self.context = context
        let result = JS_Eval(context, source, source.utf8.count, "core.js", JS_EVAL_TYPE_GLOBAL)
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

    public func start(mode: String, now: Int64, automatic: Bool = false, health: Bool = false) throws -> String {
        try call("start", mode, String(now), String(automatic), String(health))
    }

    /// Motion rows contain milliseconds, acceleration in cm/s² and angular velocity in degrees/s.
    public func sample(_ json: String, now: Int64, grade: String, altitude: Double? = nil,
                       heartRate: Double? = nil, motion: [[Double]] = []) throws -> String {
        struct Reading: Encodable {
            let altitude, heartRate: Double?
            let motion: [[Double]]
        }
        let data = try JSONEncoder().encode(Reading(altitude: altitude, heartRate: heartRate, motion: motion))
        return try call("sample", json, String(now), grade, String(decoding: data, as: UTF8.self))
    }

    public func review(_ json: String, index: Int, style: String) throws -> String {
        try call("review", json, String(index), style)
    }

    public func startAttempt(_ json: String, grade: String, now: Int64) throws -> String {
        try call("startAttempt", json, String(now), grade)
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

    private func decode<T: Decodable>(_ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // Only the bundled module is evaluated. User data crosses the boundary as
    // values, never as source code.
    private func call(_ name: String, _ arguments: String...) throws -> String {
        let global = JS_GetGlobalObject(context)
        defer { JS_FreeValue(context, global) }
        let bridge = JS_GetPropertyStr(context, global, "CruxBridge")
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
