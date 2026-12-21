import SwiftUI

#if os(iOS)
import CoreLocation
import MapKit

struct AreaDownloadView: View {
    let book: Logbook
    @State private var latitude = ""
    @State private var longitude = ""
    @State private var name = ""
    @State private var radius = 1000
    @State private var searchMode = "Nearby"
    @State private var loading = false
    @State private var message: String?

    var body: some View {
        Form {
            Picker("Search by", selection: $searchMode) {
                Text("Nearby").tag("Nearby")
                Text("Coordinates").tag("Coordinates")
                Text("Area name").tag("Area name")
            }
            .pickerStyle(.segmented)
            .onChange(of: searchMode) { message = nil }

            if searchMode != "Area name" {
                Section {
                    if searchMode == "Coordinates" {
                        TextField("Latitude", text: $latitude).keyboardType(.numbersAndPunctuation)
                        TextField("Longitude", text: $longitude).keyboardType(.numbersAndPunctuation)
                    }
                    Picker("Radius", selection: $radius) {
                        Text("250 m").tag(250)
                        Text("1 km").tag(1000)
                        Text("5 km").tag(5000)
                    }
                } footer: {
                    Text("Crux rounds coordinates to three decimal places before sending them to OpenBeta. Your phone checks the exact distance.")
                }
            } else {
                Section("Catalogue area search") {
                    TextField("Crag or area name", text: $name)
                        .textInputAutocapitalization(.words)
                    Text("Name searches go to Mountain Project and OpenBeta and include subareas. For large regions, search for a smaller area.").font(.footnote)
                }
            }

            if loading { ProgressView("Downloading…") }
            if let message { Text(message).font(.footnote) }

            if searchMode == "Nearby" {
                NearbyAreas(radius: radius) { area in
                    download { try await book.saveDownloads(CatalogueDownload.download(area)) }
                }
            } else {
                Button {
                    download {
                        if searchMode == "Area name" { return try await book.downloadAreaName(name) }
                        guard let lat = Double(latitude), let lon = Double(longitude) else {
                            throw NSError(domain: "CruxAreaDownload", code: 3, userInfo: [NSLocalizedDescriptionKey: "Enter a valid latitude and longitude."])
                        }
                        return try await book.downloadRegion(latitude: lat, longitude: lon, radius: radius)
                    }
                } label: {
                    Label("Search catalogue", systemImage: "arrow.down.circle")
                }
            }
            Text("Downloaded packs sync to your paired watch.").font(.footnote).foregroundStyle(.secondary)
        }
        .disabled(loading)
        .navigationTitle("Download areas")
    }

    private func download(_ save: @escaping @MainActor () async throws -> Int) {
        loading = true
        message = nil
        Task {
            defer { loading = false }
            do {
                let count = try await save()
                message = count == 0 ? "Already downloaded." : "Saved \(count) area pack\(count == 1 ? "" : "s")."
            } catch { message = error.localizedDescription }
        }
    }
}

private struct NearbyAreas: View {
    private struct Query: Equatable {
        let fix: CLLocation?
        let radius: Int
    }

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

// A single foreground fix independent of workout location recording.
@MainActor @Observable
private final class AreaLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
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
            error = "Location access is off. Enable it in Settings or search by name or coordinates."
            stop()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard manager === self.manager else { return }
        stop()
        guard let latest = locations.last, latest.horizontalAccuracy >= 0,
              latest.horizontalAccuracy <= 100, abs(latest.timestamp.timeIntervalSinceNow) <= 15 else {
            error = "Couldn’t get a precise, recent location. Try again or search by name or coordinates."
            return
        }
        fix = latest
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard manager === self.manager else { return }
        stop()
        self.error = "Location unavailable. Try again or search by name or coordinates."
    }
}
#endif
