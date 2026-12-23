// Exercise two decision points only. Stop at the first downstream dependency.
// No WebKit, scripts, Shields service, page load or deletion operation runs.
import Foundation
import XCTest

private struct PageData { let mainFrameURL: URL }
private final class Tab {
    var currentPageData: PageData?
    var lastCommittedURL: URL?
    var visibleURL: URL?
    var braveShieldsHelper: ShieldSpy?
}

private struct Request { let mainDocumentURL: URL? }
private struct RequestInfo { let isMainFrame: Bool }
private enum Flow { case allow, reachedScriptSetup }
private struct Level { let isEnabled: Bool }
private final class ShieldSpy {
    var consulted: [URL] = []
    func shieldLevel(for url: URL, considerAllShieldsOption: Bool) -> Level {
        consulted.append(url)
        // Stop at this guard. No substitute for an actual shield-level check.
        return Level(isEnabled: false)
    }
}
private extension URL {
    func isWebPage(includeDataURIs: Bool) -> Bool {
        XCTFail("Unexpected call beyond the tested guard")
        return false
    }
}

private func pageDecision(_ tab: Tab, request: Request, requestInfo: RequestInfo) -> Flow {
    // INSERT pageGuard
    return .reachedScriptSetup
}

private func checkShieldSite(_ tab: Tab?) -> URL? {
    // INSERT shieldGuard
    XCTFail("Unexpected call beyond the tested guard")
    return mainFrameURL
}

final class PrivacyChecks: XCTestCase {
    func testPendingNavigationPreservesPage() {
        let tab = Tab()
        let old = Request(mainDocumentURL: URL(string: "https://previous.invalid/")!)
        let new = Request(mainDocumentURL: URL(string: "https://pending.invalid/")!)
        let main = RequestInfo(isMainFrame: true)
        let frame = RequestInfo(isMainFrame: false)
        XCTAssertEqual(pageDecision(tab, request: old, requestInfo: frame), .reachedScriptSetup)
        XCTAssertEqual(tab.currentPageData?.mainFrameURL, old.mainDocumentURL)
        XCTAssertEqual(pageDecision(tab, request: new, requestInfo: main), .reachedScriptSetup)
        XCTAssertEqual(pageDecision(tab, request: old, requestInfo: frame), .allow)
        XCTAssertEqual(tab.currentPageData?.mainFrameURL, new.mainDocumentURL)
        XCTAssertEqual(pageDecision(tab, request: new, requestInfo: frame), .reachedScriptSetup)
        XCTAssertEqual(pageDecision(tab, request: .init(mainDocumentURL: nil), requestInfo: main), .allow)
    }

    func testCosmeticFilterConsultsCommittedSite() {
        let tab = Tab()
        let spy = ShieldSpy()
        tab.braveShieldsHelper = spy
        tab.visibleURL = URL(string: "https://visible.invalid/")!
        XCTAssertNil(checkShieldSite(tab))
        XCTAssertTrue(spy.consulted.isEmpty)
        let committed = URL(string: "https://committed.invalid/")!
        tab.lastCommittedURL = committed
        XCTAssertNil(checkShieldSite(tab))
        XCTAssertEqual(spy.consulted, [committed])
    }
}
