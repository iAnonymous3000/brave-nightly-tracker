// The view supplies URL values only. Drive ChromiumTabState's actual commit
// callback explicitly to check the two getters before and after navigation.
import Foundation
import XCTest

private final class Tab {
    struct View {
        var visibleURL: URL?
        var lastCommittedURL: URL?
    }
    var webView: View?

    // INSERT getters

    func commit(_ url: URL?) {
        let previous = webView?.lastCommittedURL
        webView?.lastCommittedURL = url
        webViewLastCommittedURLChanged(previous, newValue: url)
    }
}

final class TabStateChecks: XCTestCase {
    func testBeforeFirstCommit() {
        let tab = Tab()
        let saved = URL(string: "https://saved.invalid/")!
        let pending = URL(string: "https://pending.invalid/")!
        XCTAssertNil(tab.lastCommittedURL)
        tab.setLastKnownURL(saved)
        XCTAssertEqual(tab.lastCommittedURL, saved)
        XCTAssertEqual(tab.visibleURL, saved)
        tab.webView = .init(visibleURL: pending, lastCommittedURL: nil)
        tab.commit(nil)
        XCTAssertEqual(tab.visibleURL, pending)
        XCTAssertEqual(tab.lastCommittedURL, saved)
    }

    func testFirstCommitClearsFallback() {
        let tab = Tab()
        let committed = URL(string: "https://committed.invalid/")!
        tab.setLastKnownURL(URL(string: "https://saved.invalid/")!)
        tab.webView = .init(visibleURL: nil, lastCommittedURL: nil)
        tab.commit(committed)
        XCTAssertEqual(tab.lastCommittedURL, committed)
        XCTAssertNil(tab.visibleURL)
        tab.commit(nil)
        XCTAssertNil(tab.lastCommittedURL)
        XCTAssertEqual(tab.previousCommittedURL, committed)
    }
}
