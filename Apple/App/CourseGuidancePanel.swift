import SwiftUI
import MapKit
import CruxCore

struct CourseGuidancePanel: View {
    let guidance: CourseGuidance?
    let waiting: Bool

    var body: some View {
        Group {
            if let guidance {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label(guidance.area, systemImage: "map")
                        Spacer()
                        if guidance.offTrackMetres > 20 {
                            Label("Off course · \(guidance.offTrackMetres.formatted(.number.precision(.fractionLength(0)))) m", systemImage: "location.slash")
                                .foregroundStyle(.orange)
                        } else if guidance.arrived {
                            Label("Arrived", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        } else if let remaining = guidance.remaining {
                            Text("\(remaining.formatted(.number.precision(.fractionLength(0)))) m left").foregroundStyle(lime)
                        }
                    }.font(.subheadline.bold())
                    if let waypoint = guidance.waypoint {
                        Text("Next: \(waypoint) · \(Int(guidance.waypointMetres ?? 0)) m").font(.footnote)
                    }
                    if guidance.offTrackMetres <= 20, let hill = guidance.hill {
                        Label("\(hill.direction) · \(hill.grade.formatted(.number.precision(.fractionLength(1))))% · \(hill.change >= 0 ? "+" : "")\(hill.change.formatted(.number.precision(.fractionLength(0)))) m · \(Int(hill.remaining)) m remaining",
                              systemImage: "mountain.2.fill").font(.footnote).foregroundStyle(.orange)
                    }
                    if let ascent = guidance.ascent, let descent = guidance.descent {
                        Text("Terrain · +\(Int(ascent)) m / −\(Int(descent)) m")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if guidance.path.count > 1 {
                        Map {
                            MapPolyline(coordinates: guidance.path.compactMap { point in
                                guard point.count >= 2, let longitude = point[0], let latitude = point[1] else { return nil }
                                return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
                            }).stroke(lime, lineWidth: 4)
                        }
                        .frame(height: 150)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        ElevationProfile(points: guidance.path)
                            .frame(height: 48)
                    }
                }
                .padding(12)
                .background(Color(red: 0.14, green: 0.20, blue: 0.25), in: RoundedRectangle(cornerRadius: 16))
            } else if waiting {
                Label("Waiting for a current GPS fix", systemImage: "location.circle")
                    .font(.footnote).foregroundStyle(.secondary).padding(10)
            }
        }
    }
}

private struct ElevationProfile: View {
    let points: [[Double?]]

    var body: some View {
        GeometryReader { geometry in
            let segments = elevationSegments(size: geometry.size)
            Path { path in
                for segment in segments {
                    guard let first = segment.first else { continue }
                    path.move(to: first)
                    for point in segment.dropFirst() { path.addLine(to: point) }
                }
            }
            .stroke(lime, style: StrokeStyle(lineWidth: 2, lineJoin: .round))
        }
        .accessibilityLabel("Course elevation profile")
    }

    private func elevationSegments(size: CGSize) -> [[CGPoint]] {
        let heights = points.compactMap { row -> Double? in
            guard row.count > 2 else { return nil }
            return row[2]
        }
        guard let low = heights.min(), let high = heights.max() else { return [] }
        let span = max(high - low, 1)
        var segments: [[CGPoint]] = []
        var current: [CGPoint] = []
        for (index, row) in points.enumerated() {
            guard row.count > 2, let elevation = row[2] else {
                if !current.isEmpty { segments.append(current); current = [] }
                continue
            }
            let x = size.width * CGFloat(index) / CGFloat(max(points.count - 1, 1))
            let y = size.height * (1 - CGFloat((elevation - low) / span))
            current.append(CGPoint(x: x, y: y))
        }
        if !current.isEmpty { segments.append(current) }
        return segments
    }
}
