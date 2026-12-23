// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "appubot-helper",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "appubot-helper", targets: ["appubot-helper"]),
        // ships in AppuBot.app/Contents/MacOS so macOS takes it for the app (notification permission)
        .executable(name: "appubot-notify", targets: ["appubot-notify"]),
        // ships in AppuBot.app/Contents/MacOS: starts a bot without computer use apart from AppuBot's privacy permissions
        .executable(name: "appubot-spawn", targets: ["appubot-spawn"]),
        // ships as Resources/bin/appubot-glass.node: loaded into AppuBot's main process, Liquid Glass behind the sidebar
        .library(name: "appubot-glass", type: .dynamic, targets: ["appubot-glass"]),
    ],
    targets: [
        // Hey Appu's rules for the helper with no system calls in them (the tap's decisions, the change gate, the
        // password-field verdicts, Private mode's crop, the element table): unit tested on any machine
        .target(name: "HeyAppuCore", path: "Sources/HeyAppuCore"),
        .executableTarget(
            name: "appubot-helper",
            dependencies: ["HeyAppuCore"],
            path: "Sources/appubot-helper",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("VideoToolbox"),
                .linkedFramework("CoreMedia"),
                .linkedFramework("Carbon"),
            ]
        ),
        .executableTarget(
            name: "appubot-notify",
            path: "Sources/appubot-notify",
            exclude: ["Info.plist"],
            linkerSettings: [
                .linkedFramework("UserNotifications"),
                // its Info.plist, embedded, makes codesign sign it as ai.appubot.desktop
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", "Sources/appubot-notify/Info.plist"]),
            ]
        ),
        .executableTarget(name: "appubot-spawn", path: "Sources/appubot-spawn"),
        .target(
            name: "appubot-glass",
            path: "Sources/appubot-glass",
            // no headers of its own to export: Electron finds napi_register_module_v1 by name
            publicHeadersPath: ".",
            cSettings: [.unsafeFlags(["-fobjc-arc"])],
            linkerSettings: [
                .linkedFramework("AppKit"),
                // the Node-API calls are Electron's own, found when it loads the module
                .unsafeFlags(["-Xlinker", "-undefined", "-Xlinker", "dynamic_lookup"]),
            ]
        ),
        .testTarget(name: "HeyAppuCoreTests", dependencies: ["HeyAppuCore"], path: "Tests/HeyAppuCoreTests"),
        // the built helper against the bench's fixture window, on a Mac with Accessibility and Screen Recording
        // (HELPER_BIN and FIXTURE_BIN name them; skipped without)
        .testTarget(name: "HeyAppuLiveTests", path: "Tests/HeyAppuLiveTests"),
    ],
    swiftLanguageVersions: [.v5]
)
