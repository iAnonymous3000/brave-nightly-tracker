// Chromium input adapters for the two no-observer, top-level HTTPS fixtures.
#pragma once
#include <gtest/gtest.h>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <typeindex>
#include <utility>

#define CHECK(condition) do { if (!(condition)) throw std::logic_error(#condition); } while (false)
#define CHECK_IS_TEST() ((void)0)
#define DOCUMENT_USER_DATA_KEY_DECL()
#define DOCUMENT_USER_DATA_KEY_IMPL(type)
#define NAVIGATION_HANDLE_USER_DATA_KEY_DECL()
#define NAVIGATION_HANDLE_USER_DATA_KEY_IMPL(type)

namespace base {
template<class T> struct PassKey {};
struct SupportsUserData {
  struct Data {
    virtual ~Data() = default;
    virtual std::unique_ptr<Data> Clone() = 0;
  };
};
}

struct GURL {
  std::string spec;
  explicit GURL(std::string s = {}) : spec(std::move(s)) {}
  bool operator==(const GURL&) const = default;
};

namespace url {
struct Origin {
  std::string site;
  static Origin Create(const GURL& url) {
    CHECK(url.spec.starts_with("https://"));
    return {url.spec.substr(0, url.spec.find('/', 8))};
  }
  bool opaque() const { return site.empty(); }
  std::string scheme() const { return site.substr(0, site.find(':')); }
  GURL GetURL() const { return GURL(site + "/"); }
};
}

namespace content {
struct WebContents;
struct ChildProcessSecurityPolicy {
  static auto* GetInstance() { static ChildProcessSecurityPolicy policy; return &policy; }
  bool IsWebSafeScheme(const std::string& scheme) { return scheme == "https"; }
};
struct RenderFrameHost {
  GURL committed;
  const RenderFrameHost* GetOutermostMainFrame() const { return this; }
  const GURL& GetLastCommittedURL() const { return committed; }
};
struct NavigationEntry {
  base::SupportsUserData::Data* GetUserData(const void*) { return nullptr; }
};
struct NavigationHandle {
  enum Stage { created, started, ready, committed } stage = created;
  GURL destination;
  std::map<std::type_index, std::shared_ptr<void>> data;
  bool IsInOutermostMainFrame() const { return true; }
  bool IsSameDocument() const { return false; }
  bool IsPageActivation() const { return false; }
  bool IsWaitingToCommit() const { return stage == ready; }
  bool HasCommitted() const { return stage == committed; }
  bool WasServerRedirect() const { return false; }
  NavigationEntry* GetNavigationEntry() { return nullptr; }
  const GURL& GetURL() const { return destination; }
};
template<class T> struct NavigationHandleUserData {
  static T* GetForNavigationHandle(NavigationHandle& nav) {
    return static_cast<T*>(nav.data[typeid(T)].get());
  }
  static T* GetOrCreateForNavigationHandle(NavigationHandle& nav) {
    auto& slot = nav.data[typeid(T)];
    if (!slot) slot = std::make_shared<T>(nav);
    return static_cast<T*>(slot.get());
  }
};
template<class T> struct DocumentUserData {
  explicit DocumentUserData(RenderFrameHost*) {}
  static T* GetForCurrentDocument(const RenderFrameHost*) { return nullptr; }
};
struct RenderViewHostTestHarness : testing::Test {
  RenderFrameHost frame;
  auto* main_rfh() { return &frame; }
  auto* web_contents() { return &frame; }
};
struct NavigationSimulator {
  RenderFrameHost* frame;
  NavigationHandle nav;
  static auto CreateBrowserInitiated(const GURL& page, RenderFrameHost* frame) {
    auto result = std::make_unique<NavigationSimulator>();
    result->frame = frame;
    result->nav.destination = page;
    return result;
  }
  void Start() { CHECK(nav.stage == nav.created); nav.stage = nav.started; }
  void ReadyToCommit() { CHECK(nav.stage == nav.started); nav.stage = nav.ready; }
  NavigationHandle* GetNavigationHandle() { return &nav; }
  void Commit() {
    CHECK(nav.stage == nav.ready);
    frame->committed = nav.destination;
    nav.stage = nav.committed;
  }
  static void NavigateAndCommitFromBrowser(RenderFrameHost* frame, const GURL& page) {
    auto handle = CreateBrowserInitiated(page, frame);
    handle->Start();
    handle->ReadyToCommit();
    handle->Commit();
  }
};
}
