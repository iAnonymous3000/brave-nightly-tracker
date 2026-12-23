// The manager, group membership, selection, ordering, delegate callbacks,
// test factory and assertions come from pinned release files. Keep all
// observables under test in those files. The stand-ins below only supply
// configuration and external dependencies. No storage read is available.
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest

public protocol PrefService {}
public struct FakePrefService: PrefService { public init() {} }
public protocol Profile {
    var isOffTheRecord: Bool { get }
    var offTheRecordProfile: any Profile { get }
}
public struct UIView { func removeFromSuperview() {} }
public struct ButtonToast {}
struct WKWebViewConfiguration {}
enum TabStateFactory {
    struct CreateTabParams {
        let id: UUID
        let profile: any Profile
        let initialConfiguration: WKWebViewConfiguration?
        let lastActiveTime: Date?
    }
}

    // INSERT profile
    // INSERT protocol
}
    // INSERT metadata
    // INSERT fakeTab
}
    // INSERT ordering
    // INSERT group

extension URL {
    // INSERT urls
    // These properties are only used in the search and rewards paths.
    var baseDomain: String? { XCTFail("Unexpected search"); return nil }
    var isLocal: Bool { isFileURL }
}
extension NSURL {
    // The test requests are ASCII. Foundation checks syntax only.
    convenience init?(idnString: String) {
        precondition(idnString.utf8.allSatisfy { $0 < 128 })
        self.init(string: idnString)
    }
}
typealias PrivilegedRequest = URLRequest
extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

enum Preferences {
    final class Setting {
        var value = false
        func reset() { value = false }
    }
    enum Privacy {
        static let persistentPrivateBrowsing = Setting()
        static let privateBrowsingOnly = Setting()
    }
}
enum FeatureList {
    enum kTabGroupsEnabled { static let enabled = true }
    enum kUseProfileWebViewConfiguration { static let enabled = true }
}
final class PrivateBrowsingManager { var isPrivateBrowsing = false }
enum Strings { static let newTab = "New Tab" }

// Discard persistence writes. Tests that depend on reading them back or
// on a Core Data notification are excluded from this target.
enum SessionTab {
    static func setSelected(tabId: UUID) {}
    static func touch(tabId: UUID) {}
    static func delete(tabId: UUID) {}
    static func saveTabOrder(tabIds: [UUID]) {}
    static func createIfNeeded(windowId: UUID, tabId: UUID, title: String, tabURL: URL, isPrivate: Bool) {}
    static func update(tabId: UUID, interactionState: Data, title: String, url: URL) {}
}
enum SessionTabGroup {
    static func create(groupId: UUID, windowId: UUID, title: String, tabIds: [UUID]) {}
    static func rename(groupId: UUID, title: String) {}
    static func add(tabIds: [UUID], toGroup: UUID) {}
    static func delete(groupId: UUID) {}
    static func deleteAllEmpty() {}
}

struct UIImpactFeedbackGenerator {
    enum Style { case light }
    let style: Style
    func vibrate() {}
}
struct Logger {
    static let module = Logger()
    func warning(_ message: String) {}
    func debug(_ message: String) { XCTFail("Unexpected tab lookup failure") }
    func error(_ message: String) { XCTFail("Unexpected selection failure") }
}
let adsRewardsLog = Logger()
struct Rewards {
    func reportTabUpdated(tab: any TabState, isSelected: Bool, isPrivate: Bool) {
        XCTFail("Unexpected rewards call")
    }
}
struct FaviconHelper { var displayFavicon: String? }
extension TabState {
    var faviconTabHelper: FaviconHelper? { nil }
    var displayTitle: String { XCTFail("Unexpected search"); return "" }
}

    // INSERT delegates

public class TabManager: NSObject {
    let windowId = UUID()
    let privateBrowsingManager: PrivateBrowsingManager
    let profile = FakeProfile()
    let rewards: Rewards? = nil
    static let defaultConfiguration = WKWebViewConfiguration()
    static var privateConfiguration = WKWebViewConfiguration()
    static var nonPersistentDataStore: Int?

    init(_ manager: PrivateBrowsingManager) {
        privateBrowsingManager = manager
    }
    @MainActor private func tabCreationFactory(_ params: TabStateFactory.CreateTabParams) -> FakeTabState {
        makeTestTab(params)
    }
    static func getNewConfiguration(isPrivate: Bool) -> WKWebViewConfiguration {
        XCTFail("Unexpected WebKit configuration")
        return .init()
    }
    func preserveScreenshot(for tab: any TabState) {}
    func forgetDataIfNeeded(for url: URL, in tab: any TabState) {}
    func removeAllBrowsingDataForTab(_ tab: any TabState) {}
    func restoreTab(_ tab: any TabState) { XCTFail("Unexpected WebKit restoration") }

    // INSERT manager
}
    // INSERT groupMethods

    // INSERT testHelpers

    override func setUp() {
        super.setUp()
        MainActor.assumeIsolated {
            manager = TabManager(privateBrowsingManager)
            manager.isTabGroupsEnabled = true
            privateBrowsingManager.isPrivateBrowsing = false
            Preferences.Privacy.persistentPrivateBrowsing.reset()
            Preferences.Privacy.privateBrowsingOnly.reset()
        }
    }

    // INSERT tabTests
}

#if os(Linux)
// corelibs-xctest dispatches synchronous cases on the main thread. Preserve
// isolation and the original Thread.isMainThread checks in the release.
func onMain(_ run: @escaping @MainActor (TabManagerTests) -> Void) -> (TabManagerTests) -> () -> Void {
    { instance in { MainActor.assumeIsolated { run(instance) } } }
}
#endif
