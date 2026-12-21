import SwiftUI

#if os(iOS)
struct AreaDownloadView: View {
    let book: Logbook
    @State private var latitude = ""
    @State private var longitude = ""
    @State private var name = ""
    @State private var radius = 1000
    @State private var searchMode = "Coordinates"
    @State private var loading = false
    @State private var message: String?

    var body: some View {
        Form {
            Picker("Search by", selection: $searchMode) {
                Text("Coordinates").tag("Coordinates")
                Text("Area name").tag("Area name")
            }
            .pickerStyle(.segmented)
            Section(searchMode == "Coordinates" ? "Public crag center" : "Catalogue area search") {
                if searchMode == "Coordinates" {
                    TextField("Latitude", text: $latitude).keyboardType(.numbersAndPunctuation)
                    TextField("Longitude", text: $longitude).keyboardType(.numbersAndPunctuation)
                    Picker("Radius", selection: $radius) {
                        Text("250 m").tag(250)
                        Text("1 km").tag(1000)
                        Text("5 km").tag(5000)
                    }
                } else {
                    TextField("Crag or area name", text: $name)
                        .textInputAutocapitalization(.words)
                    Text("Includes subareas. For large regions, search for a smaller area.").font(.footnote)
                }
            }
            Section {
                Button {
                    loading = true
                    message = nil
                    Task {
                        defer { loading = false }
                        do {
                            let count: Int
                            if searchMode == "Area name" {
                                count = try await book.downloadAreaName(name)
                            } else {
                                guard let lat = Double(latitude), let lon = Double(longitude) else {
                                    throw NSError(domain: "CruxAreaDownload", code: 3, userInfo: [NSLocalizedDescriptionKey: "Enter a valid latitude and longitude."])
                                }
                                count = try await book.downloadRegion(latitude: lat, longitude: lon, radius: radius)
                            }
                            message = "Saved \(count) area pack\(count == 1 ? "" : "s")."
                        } catch { message = error.localizedDescription }
                    }
                } label: {
                    if loading { ProgressView() } else { Label("Search catalogue", systemImage: "arrow.down.circle") }
                }
                .disabled(loading)
                if let message { Text(message).font(.footnote).foregroundStyle(.secondary) }
            }
            Section {
                Text("Name searches go to Mountain Project and OpenBeta. For nearby searches, your phone rounds coordinates to three decimal places before sending them to OpenBeta. It filters results locally using your original coordinates and radius. Downloaded packs sync to your paired watch.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Download areas")
    }
}
#endif
