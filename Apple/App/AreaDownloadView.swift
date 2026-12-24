import SwiftUI

#if os(iOS)
import CoreLocation
import MapKit

private let areaSlate = Color(red: 0.14, green: 0.20, blue: 0.25)

// MARK: - Search model

// Pure transformations over raw catalogue packs. Kept free of view and IO state
// so grouping, depth and count behaviour can be tested directly.
struct AreaCatalogue {
    enum Provider: String, Equatable {
        case mountainProject = "Mountain Project"
        case openBeta = "OpenBeta"
        case combined = "Mountain Project + OpenBeta"
        case other = "Catalogue"

        static func detect(_ value: String) -> Provider {
            let text = value.lowercased()
            if text.contains("mountain project") && text.contains("openbeta") { return .combined }
            if text.contains("mountain-project") || text.contains("mountain project") { return .mountainProject }
            if text.contains("openbeta") { return .openBeta }
            return .other
        }
    }

    struct Route: Identifiable {
        let name, grade, area: String
        let sources: [RouteSource]
        var id: String { area + "|" + name }
    }

    struct RouteSource: Codable, Equatable, Identifiable {
        let providerId: String
        let externalId: String
        let url: String
        var id: String { providerId }

        var link: (title: String, url: URL)? {
            guard let url = URL(string: url), let host = url.host?.lowercased(), url.scheme?.lowercased() == "https",
                  url.user == nil, url.password == nil else { return nil }
            let title: String?
            switch providerId {
            case "mountain-project" where host == "www.mountainproject.com" && url.path.hasPrefix("/route/"):
                title = "Mountain Project"
            case "openbeta" where host == "openbeta.io" && url.path.hasPrefix("/climb/"):
                title = "OpenBeta"
            case "kaya" where host == "kaya-app.kayaclimb.com" && url.path.hasPrefix("/climb/"):
                title = "KAYA"
            case "thecrag" where host == "www.thecrag.com" && url.path.hasPrefix("/route/"):
                title = "theCrag"
            case "eight-a" where host == "www.8a.nu" && url.path.range(of: #"^/crags/(bouldering|sportclimbing)/[^/]+/[^/]+/sectors/[^/]+/routes/[^/]+$"#, options: .regularExpression) != nil:
                title = "8a.nu"
            default: title = nil
            }
            guard let title, !externalId.isEmpty else { return nil }
            return (title, url)
        }
    }

    private struct PackInput: Decodable {
        let raw: String?
        let links: [[RouteSource]]?
        let areaDetails: [String]?
    }

    struct Pack {
        let raw: String
        let download: String
        let path: [String]
        let provider, groupingProvider: Provider
        let routes: [Route]
        let areaDetails: [String]

        init?(raw: String, links: [[AreaCatalogue.RouteSource]] = [], areaDetails: [String] = []) {
            guard let data = raw.data(using: .utf8),
                  let input = try? JSONDecoder().decode(PackInput.self, from: data) else { return nil }
            let packRaw = input.raw ?? raw
            guard let packData = packRaw.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: packData) as? [String: Any] else { return nil }
            let name = object["name"] as? String ?? "Area"
            let parts = (object["path"] as? [String] ?? []).filter { !$0.isEmpty }
            let source = object["source"] as? String ?? "Catalogue"
            let rows = object["routes"] as? [[String: Any]] ?? []
            let routeLinks = input.links ?? links
            let routes: [Route] = rows.enumerated().compactMap { index, row in
                guard let name = row["name"] as? String else { return nil }
                let grades = (row["pitches"] as? [[String: Any]] ?? []).compactMap { $0["grade"] as? String }
                let sources = routeLinks.indices.contains(index) ? routeLinks[index] : []
                return Route(name: name, grade: grades.filter { !$0.isEmpty }.joined(separator: " · "),
                             area: parts.last ?? name, sources: sources)
            }
            self.download = raw
            self.raw = packRaw
            self.path = parts.isEmpty ? [name] : parts
            self.provider = Provider.detect(source)
            self.groupingProvider = Provider.detect(name)
            self.routes = routes
            self.areaDetails = input.areaDetails ?? areaDetails
        }
    }

    // Full path through the first component matching the query (case insensitive).
    // Falls back to the whole path (the leaf) when no component matches.
    static func groupingPath(for path: [String], query: String) -> [String] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return path }
        if let index = path.firstIndex(where: { $0.lowercased().contains(needle) }) {
            return Array(path[...index])
        }
        return path
    }

    static func groups(from raw: [String], query: String) -> [AreaGroup] {
        var order: [String] = []
        var buckets: [String: [Pack]] = [:]
        for json in raw {
            guard let pack = Pack(raw: json) else { continue }
            let path = groupingPath(for: pack.path, query: query)
            let key = pack.groupingProvider.rawValue + "|" + path.joined(separator: "›")
            if buckets[key] == nil { order.append(key) }
            buckets[key, default: []].append(pack)
        }
        return order.compactMap { key in
            guard let packs = buckets[key], let first = packs.first else { return nil }
            let providers = Set(packs.map(\.provider))
            let scopedProvider = providers.count > 1 ? Provider.combined : first.provider
            return AreaGroup(provider: scopedProvider, groupingProvider: first.groupingProvider,
                             path: groupingPath(for: first.path, query: query), packs: packs)
        }
    }

    static func children(of path: [String], in packs: [Pack]) -> [String] {
        Set(packs.filter { $0.path.count > path.count && $0.path.starts(with: path) }
            .map { $0.path[path.count] }).sorted()
    }

    static func directRoutes(at path: [String], in packs: [Pack]) -> [Route] {
        packs.filter { $0.path == path }.flatMap(\.routes)
    }

    static func subtreePacks(from path: [String], in packs: [Pack]) -> [Pack] {
        packs.filter { $0.path.starts(with: path) }
    }

    static func recursiveRouteCount(from path: [String], in packs: [Pack]) -> Int {
        subtreePacks(from: path, in: packs).reduce(0) { $0 + $1.routes.count }
    }

}

struct AreaGroup: Identifiable {
    let provider: AreaCatalogue.Provider
    let groupingProvider: AreaCatalogue.Provider
    let path: [String]
    let packs: [AreaCatalogue.Pack]

    var id: String { groupingProvider.rawValue + "|" + path.joined(separator: "›") }
    var name: String { path.last ?? "Area" }
    var ancestors: String { path.dropLast().joined(separator: " › ") }
    var childNames: [String] { AreaCatalogue.children(of: path, in: packs) }
    var childCount: Int { childNames.count }
    var routeCount: Int { AreaCatalogue.recursiveRouteCount(from: path, in: packs) }
    var directRoutes: [AreaCatalogue.Route] { AreaCatalogue.directRoutes(at: path, in: packs) }
    var rawPacks: [String] { packs.map(\.raw) }
    var areaDetails: [String] {
        var seen = Set<String>()
        return packs.filter { $0.path == path }.flatMap(\.areaDetails).filter { seen.insert($0).inserted }
    }

    func child(_ name: String) -> AreaGroup {
        let path = path + [name]
        let scopedPacks = AreaCatalogue.subtreePacks(from: path, in: packs)
        let providers = Set(scopedPacks.map(\.provider))
        let scopedProvider = providers.count > 1 ? AreaCatalogue.Provider.combined : scopedPacks.first?.provider ?? provider
        return AreaGroup(provider: scopedProvider, groupingProvider: groupingProvider, path: path,
                         packs: scopedPacks)
    }
}

extension AreaGroup {
    // Offline drill-down for one saved pack, including legacy packs without a path.
    init?(raw: String, links: [[AreaCatalogue.RouteSource]] = [], areaDetails: [String] = []) {
        guard let pack = AreaCatalogue.Pack(raw: raw, links: links, areaDetails: areaDetails) else { return nil }
        self.init(provider: pack.provider, groupingProvider: pack.groupingProvider,
                  path: pack.path, packs: [pack])
    }
}

// MARK: - Shared result row (root results and detail subareas)

private struct AreaRow: View {
    let book: Logbook
    let group: AreaGroup
    @Binding var status: String?
    var compact: Bool = false

    private var isSaved: Bool { !group.packs.isEmpty && group.packs.allSatisfy { book.hasDownload($0) } }

    var body: some View {
        HStack(spacing: 10) {
            NavigationLink { AreaDetailView(book: book, group: group) } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(group.name).font(.headline)
                    if !compact && !group.ancestors.isEmpty {
                        Text(group.ancestors).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            Button { download() } label: {
                Image(systemName: isSaved ? "checkmark.circle.fill" : "arrow.down.to.line")
                    .font(.title3)
                    .foregroundStyle(isSaved ? lime.opacity(0.85) : lime)
                    .frame(width: 44, height: 44)
                    .background(Color.green.opacity(0.18), in: Circle())
            }
            .buttonStyle(.plain)
            .disabled(isSaved)
            .accessibilityLabel(isSaved ? "\(group.name) downloaded" : "Download \(group.name)")
        }
    }

    private func download() {
        do {
            let count = try book.saveDownloads(group.packs.map(\.download))
            status = count == 0 ? "\(group.name) is already on your phone." : nil
        } catch { status = error.localizedDescription }
    }
}

// MARK: - Saved pack row

private struct DownloadedAreaRow: View {
    let book: Logbook
    let area: (file: URL, name: String, path: String, routes: Int)
    @Binding var status: String?
    @State private var confirmingDelete = false

    private func watchLabel(_ state: AreaStatus) -> Text {
        switch state {
        case .onWatch(let date): Text("On watch · checked \(date, style: .relative) ago")
        case .missing(let date): Text("Not on watch · checked \(date, style: .relative) ago")
        case .failed: Text("Transfer failed")
        case .sending: Text("Sending")
        case .waiting: Text("Awaiting confirmation")
        }
    }

    var body: some View {
        let state = book.areaPack(file: area.file).map { book.companion.areaStatus(file: area.file, raw: $0) }
        HStack(spacing: 10) {
            NavigationLink {
                if let group = book.downloadedGroup(file: area.file) {
                    AreaDetailView(book: book, group: group)
                } else {
                    Text("This area is no longer available.")
                }
            } label: {
                VStack(alignment: .leading, spacing: 3) {
                    Text(area.path).font(.headline)
                    if let state { watchLabel(state).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            if let state {
                switch state {
                case .failed, .missing:
                    Button(state == .failed ? "Retry" : "Send") { book.companion.sendArea(area.file) }
                        .buttonStyle(.borderless)
                        .accessibilityHint("Send \(area.path) to Apple Watch")
                default: EmptyView()
                }
            }
            Button(role: .destructive) { confirmingDelete = true } label: {
                Image(systemName: "trash")
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Delete \(area.path) from phone")
            .confirmationDialog("Delete \(area.path) from phone? The watch copy stays.", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete from phone", role: .destructive) {
                    do { try book.deleteArea(file: area.file); status = "Deleted \(area.path) from phone." }
                    catch { status = "Couldn’t delete \(area.path): \(error.localizedDescription)" }
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }
}

// MARK: - Search screen

struct AreaDownloadView: View {
    let book: Logbook
    @State private var name = ""
    @State private var groups: [AreaGroup] = []
    @State private var loading = false
    @State private var message: String?
    @State private var nearby = false
    @State private var radius = 1000

    private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var validQuery: Bool { !trimmedName.isEmpty && !trimmedName.contains("://") }

    var body: some View {
        Form {
            Section { searchCard }
            if nearby {
                Picker("Radius", selection: $radius) {
                    Text("250 m").tag(250); Text("1 km").tag(1000); Text("5 km").tag(5000)
                }
                NearbyAreas(radius: radius) { area in
                    Task {
                        do { let packs = try await CatalogueDownload.download(area); save(packs) }
                        catch { message = error.localizedDescription }
                    }
                }
            }
            if loading { ProgressView("Searching catalogue…") }
            if let message { Text(message).font(.footnote).foregroundStyle(.secondary) }
            if !groups.isEmpty {
                Section("Results") {
                    ForEach(groups) { AreaRow(book: book, group: $0, status: $message) }
                }
            }
            Section("Downloaded to phone") {
                if book.downloadedAreas.isEmpty { Text("No downloaded areas.").foregroundStyle(.secondary) }
                ForEach(book.downloadedAreas, id: \.file) { area in
                    DownloadedAreaRow(book: book, area: area, status: $message)
                }
            }
        }
        .disabled(loading)
        .scrollContentBackground(.hidden)
    }

    private var searchCard: some View {
        VStack(spacing: 12) {
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("Area name", text: $name)
                        .textInputAutocapitalization(.words)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .onSubmit { search() }
                }
                .padding(.horizontal, 12)
                .frame(height: 44)
                .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                Button { search() } label: {
                    Text("Search")
                        .font(.subheadline.bold())
                        .foregroundStyle(validQuery && !loading ? Color.black : lime.opacity(0.85))
                        .frame(height: 44)
                        .padding(.horizontal, 16)
                        .background(lime.opacity(validQuery && !loading ? 1 : 0.3), in: RoundedRectangle(cornerRadius: 10))
                }
                .disabled(!validQuery || loading)
            }
            HStack(spacing: 10) {
                rule
                Text("or").font(.footnote).foregroundStyle(.secondary)
                rule
            }
            Button { withAnimation { nearby.toggle() } } label: {
                HStack(spacing: 8) {
                    Image(systemName: "location.fill")
                    Text(nearby ? "Hide nearby" : "Current Location")
                }
                .font(.subheadline.bold())
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(areaSlate, in: Capsule())
            }
            .buttonStyle(.plain)
            NavigationLink("Catalogue access") { CatalogueAccessSettings() }
                .font(.footnote)
        }
    }

    private var rule: some View {
        Rectangle().fill(Color.secondary.opacity(0.3)).frame(height: 1).frame(maxWidth: .infinity)
    }

    private func search() {
        let query = trimmedName
        guard !query.isEmpty, !query.contains("://") else { message = "Enter an area name, not a URL."; return }
        loading = true; message = nil; groups = []
        Task {
            defer { loading = false }
            do {
                let raw = try await CatalogueDownload.search(name: query)
                guard !Task.isCancelled else { return }
                groups = AreaCatalogue.groups(from: raw, query: query)
                if groups.isEmpty { message = "No areas found." }
            } catch {
                if !Task.isCancelled { message = error.localizedDescription }
            }
        }
    }

    private func save(_ packs: [String]) {
        do {
            let count = try book.saveDownloads(packs)
            message = count == 0 ? "Those areas are already on your phone." : "Downloaded to phone."
        } catch { message = error.localizedDescription }
    }
}

// MARK: - Native drill-down

struct AreaDetailView: View {
    let book: Logbook
    let group: AreaGroup
    @State private var error: String?
    @State private var selectedRoute: AreaCatalogue.Route?

    private var isSaved: Bool { !group.packs.isEmpty && group.packs.allSatisfy { book.hasDownload($0) } }

    var body: some View {
        let label = isSaved ? "Downloaded to phone" : group.childCount == 0 ? "Download to phone" : "Download entire area"
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    if !group.ancestors.isEmpty {
                        Text(group.ancestors).font(.footnote).foregroundStyle(.secondary)
                    }
                    Text(group.name).font(.title2.bold())
                }
                Button { download(group.packs.map(\.download)) } label: {
                    Text(label)
                        .font(.subheadline.bold())
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .foregroundStyle(isSaved ? Color.secondary : Color.black)
                        .background(isSaved ? Color.white.opacity(0.08) : lime, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(isSaved)
                if let error { Text(error).font(.footnote).foregroundStyle(.orange) }
            }
            if group.childCount > 0 {
                Section("Subareas") {
                    ForEach(group.childNames, id: \.self) { child in
                        AreaRow(book: book, group: group.child(child), status: $error, compact: true)
                    }
                }
            }
            if !group.areaDetails.isEmpty {
                Section("Area details") {
                    ForEach(Array(group.areaDetails.enumerated()), id: \.offset) { _, detail in
                        Text(detail).font(.footnote).textSelection(.enabled)
                    }
                }
            }
            if !group.directRoutes.isEmpty {
                Section("Routes") {
                    ForEach(Array(group.directRoutes.enumerated()), id: \.offset) { _, route in
                        HStack {
                            Text(route.name).multilineTextAlignment(.leading)
                            Spacer()
                            if !route.grade.isEmpty {
                                Text(route.grade).font(.caption.bold()).foregroundStyle(.secondary)
                                    .padding(.horizontal, 8).padding(.vertical, 4)
                                    .background(Color.white.opacity(0.08), in: Capsule())
                            }
                            if route.sources.contains(where: { $0.link != nil }) {
                                Button { selectedRoute = route } label: {
                                    Image(systemName: "link")
                                        .font(.system(size: 15, weight: .bold)).foregroundStyle(lime)
                                        .frame(width: 44, height: 44)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Links for \(route.name)")
                            }
                        }
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color(red: 0.035, green: 0.05, blue: 0.063))
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $selectedRoute) { route in RouteLinksSheet(route: route).presentationDetents([.medium]).presentationDragIndicator(.visible) }
    }

    private func download(_ packs: [String]) {
        do {
            _ = try book.saveDownloads(packs)
            self.error = nil
        } catch { self.error = error.localizedDescription }
    }
}

private struct RouteLinksSheet: View {
    let route: AreaCatalogue.Route
    @Environment(\.dismiss) private var dismiss
    @State private var links: [AreaCatalogue.RouteSource] = []
    @State private var loading = true

    private let lime = Color(red: 0.72, green: 0.92, blue: 0.20)

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(links.filter { $0.link != nil }) { source in
                        if let link = source.link {
                            Link(destination: link.url) {
                                HStack {
                                    Text(link.title).foregroundStyle(.primary)
                                    Spacer()
                                    Image(systemName: "arrow.up.right").foregroundStyle(lime)
                                }
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Color(red: 0.035, green: 0.05, blue: 0.063))
            .safeAreaInset(edge: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(route.name).font(.headline)
                    Text([route.grade, route.area].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal).padding(.top, 12)
                .background(Color(red: 0.035, green: 0.05, blue: 0.063))
            }
            .overlay { if loading && links.isEmpty { ProgressView().tint(lime) } }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { dismiss() } label: { Image(systemName: "xmark").foregroundStyle(.secondary) }
                        .accessibilityLabel("Close")
                }
            }
            .task {
                var seen = Set<String>()
                let existing = route.sources.filter { $0.link != nil && seen.insert($0.providerId).inserted }
                links = existing
                do {
                    let additional = try await CatalogueDownload.routeLinks(name: route.name, sources: existing)
                    seen = []
                    links = (existing + additional).filter { source in
                        source.link != nil && seen.insert(source.providerId).inserted
                    }
                } catch { links = existing }
                loading = false
            }
        }
        .preferredColorScheme(.dark)
    }
}

// MARK: - Nearby areas (GPS)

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
