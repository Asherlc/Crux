import SwiftUI

#if os(iOS)
import CoreLocation
import MapKit
struct AreaDownloadView: View {
    let book: Logbook
    @State private var name = ""
    @State private var results: [String] = []
    @State private var loading = false
    @State private var message: String?
    @State private var deleting: (file: URL, name: String)?
    @State private var nearby = false
    @State private var radius = 1000

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
            Section("Find a climbing area") {
                TextField("Area name", text: $name).textInputAutocapitalization(.words)
                Button("Search") { search() }.disabled(loading || trimmedName.isEmpty || trimmedName.contains("://"))
                Button(nearby ? "Hide nearby" : "Use phone GPS") { nearby.toggle() }
                Text("Search shares the area name with climbing catalogues. Nearby search shares a rounded location.").font(.footnote).foregroundStyle(.secondary)
            }
            if nearby {
                Picker("Radius", selection: $radius) {
                    Text("250 m").tag(250); Text("1 km").tag(1000); Text("5 km").tag(5000)
                }
                NearbyAreas(radius: radius) { area in
                    Task { do { let packs = try await CatalogueDownload.download(area); save(packs) } catch { message = error.localizedDescription } }
                }
            }
            if loading { ProgressView("Searching catalogue…") }
            if let message { Text(message).font(.footnote) }
            if !results.isEmpty {
                Section("Results") {
                    Button("Add all results") { save(results) }.disabled(loading)
                    ForEach(Array(results.enumerated()), id: \.offset) { _, raw in
                        if let summary = summary(raw) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(summary.name).font(.headline)
                                Text("\(summary.count) routes · \(summary.source)").font(.footnote).foregroundStyle(.secondary)
                                Button("Download to phone") { save([raw]) }.disabled(loading)
                            }
                        }
                    }
                }
            }
            Section("Downloaded to phone") {
                if book.downloadedAreas.isEmpty { Text("No downloaded areas.").foregroundStyle(.secondary) }
                ForEach(book.downloadedAreas, id: \.file) { area in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(area.path).font(.headline)
                        Text("\(area.routes) routes").font(.footnote).foregroundStyle(.secondary)
                        Button("Delete from phone", role: .destructive) { deleting = (area.file, area.path) }
                    }
                }
            }
            Section("Download to watch") {
                Text("New downloads transfer automatically to your paired watch. If a transfer is pending, you can retry it here.")
                    .font(.footnote).foregroundStyle(.secondary)
                ForEach(book.downloadedAreas, id: \.file) { area in
                    Button("Retry transfer · \(area.name)") { book.companion.sendArea(area.file) }
                }
            }
        }
        .disabled(loading)
        .scrollContentBackground(.hidden)
        .navigationTitle("Areas")
        .confirmationDialog("Delete \(deleting?.name ?? "area") from phone? The watch copy stays.", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button("Delete from phone", role: .destructive) {
                guard let deleting else { return }
                do { try book.deleteArea(file: deleting.file); message = "Deleted \(deleting.name) from phone." }
                catch { message = "Couldn’t delete \(deleting.name): \(error.localizedDescription)" }
                self.deleting = nil
            }
            Button("Cancel", role: .cancel) { deleting = nil }
        }
    }

    private func search() {
        let query = trimmedName
        guard !query.isEmpty, !query.contains("://") else { message = "Enter an area name, not a URL."; return }
        loading = true; message = nil; results = []
        Task {
            defer { loading = false }
            do { results = try await CatalogueDownload.search(name: query); if results.isEmpty { message = "No areas found." } }
            catch { message = error.localizedDescription }
        }
    }

    private func save(_ packs: [String]) {
        do {
            let count = try book.saveDownloads(packs)
            message = "Downloaded \(count) new area pack\(count == 1 ? "" : "s") to phone."
        } catch { message = error.localizedDescription }
    }

    private func summary(_ raw: String) -> (name: String, count: Int, source: String)? {
        guard let data = raw.data(using: .utf8), let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let routes = object["routes"] as? [[String: Any]] ?? []
        return (object["name"] as? String ?? "Area", routes.count, object["source"] as? String ?? "Catalogue")
    }
}

private struct NearbyAreas: View {
    private struct Query: Equatable { let fix: CLLocation?; let radius: Int }
    let radius: Int
    let download: (CatalogueDownload.NearbyArea) -> Void
    @State private var location = AreaLocation()
    @State private var areas: [CatalogueDownload.NearbyArea] = []
    @State private var status: String?
    @State private var showMap = false
    @State private var selectedID: String?

    var body: some View {
        Section("Nearest areas") {
            if let notice = location.error ?? status {
                Text(notice)
                Button("Try again") {
                    status = nil
                    location.start()
                }
            } else if areas.isEmpty {
                ProgressView(location.fix == nil ? "Finding your location…" : "Finding nearby areas…")
            }
            if !areas.isEmpty, let fix = location.fix {
                Button(showMap ? "Show list" : "Show map") { showMap.toggle() }
                if showMap {
                    let span = Double(radius) * 2.4
                    let region = MKCoordinateRegion(center: fix.coordinate, latitudinalMeters: span, longitudinalMeters: span)
                    Map(initialPosition: .region(region), selection: $selectedID) {
                        Annotation("You", coordinate: fix.coordinate) {
                            Circle().fill(.blue).stroke(.white, lineWidth: 2).frame(width: 16, height: 16)
                        }
                        ForEach(areas) { area in
                            Marker(area.name, coordinate: CLLocationCoordinate2D(latitude: area.latitude, longitude: area.longitude))
                                .tag(area.id)
                        }
                    }
                    .frame(height: 290)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    if let selected = areas.first(where: { $0.id == selectedID }) {
                        Button("Download \(selected.name) · \(Int(selected.metres.rounded())) m") { download(selected) }
                    } else {
                        Text("Select a pin to download an area.").font(.footnote)
                    }
                } else {
                    ForEach(areas) { area in
                        Button { download(area) } label: {
                            HStack {
                                Text(area.name).foregroundStyle(Color.primary).multilineTextAlignment(.leading)
                                Spacer()
                                Text("\(Int(area.metres.rounded())) m").foregroundStyle(Color.secondary)
                                Image(systemName: "arrow.down.circle")
                            }
                        }
                        .accessibilityHint("Download this area")
                    }
                }
            }
        }
        .onAppear { location.start() }
        .onDisappear { location.stop() }
        .task(id: Query(fix: location.fix, radius: radius)) {
            areas = []
            status = nil
            selectedID = nil
            guard let fix = location.fix else { return }
            let center = ["lat": fix.coordinate.latitude, "lon": fix.coordinate.longitude]
            do {
                let matches = try await CatalogueDownload.nearby(center: center, radius: radius)
                guard !Task.isCancelled else { return }
                areas = matches
                selectedID = matches.first?.id
                status = matches.isEmpty ? "No areas found. Try a larger radius or search by name." : nil
            } catch {
                if !Task.isCancelled { status = error.localizedDescription }
            }
        }
    }
}

@MainActor @Observable private final class AreaLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    private var manager: CLLocationManager?
    private(set) var fix: CLLocation?
    private(set) var error: String?
    func start() {
        stop()
        error = nil
        fix = nil
        manager = CLLocationManager()
        manager?.delegate = self
    }

    func stop() {
        manager?.delegate = nil
        manager?.stopUpdatingLocation()
        manager = nil
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager === self.manager else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedAlways, .authorizedWhenInUse: manager.requestLocation()
        default:
            error = "Location access is off. Enable it in Settings or search by name."
            stop()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard manager === self.manager else { return }
        stop()
        guard let latest = locations.last, latest.horizontalAccuracy >= 0,
              latest.horizontalAccuracy <= 100, abs(latest.timestamp.timeIntervalSinceNow) <= 15 else {
            error = "Couldn’t get a precise, recent location. Try again or search by name."
            return
        }
        fix = latest
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard manager === self.manager else { return }
        stop()
        self.error = "Location unavailable. Try again or search by name."
    }
}
#endif
