// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "CruxCore",
    platforms: [.iOS(.v17), .watchOS(.v10), .macOS(.v14)],
    products: [.library(name: "CruxCore", targets: ["CruxCore"])],
    targets: [
        .target(name: "CQuickJS"),
        .target(name: "CruxCore", dependencies: ["CQuickJS"], resources: [
            .copy("core.js"), .copy("transfer.js"), .copy("QuickJS-LICENSE.txt")
        ]),
        .testTarget(name: "CruxCoreTests", dependencies: ["CruxCore"])
    ]
)
