import SwiftUI
import CruxCore

struct RecoveryReadout: View {
    let recovery: HeartRecovery
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Heart rate recovery").font(.headline)
            if let baseline = recovery.baseline { Text("Start · \(baseline) bpm") }
            if let drop = recovery.drop60 { Text("1 min drop · \(drop) bpm") }
            if let drop = recovery.drop120 { Text("2 min drop · \(drop) bpm") }
            if let latest = recovery.latest { Text("Latest measured · \(latest) bpm") }
        }.font(.caption)
    }
}
