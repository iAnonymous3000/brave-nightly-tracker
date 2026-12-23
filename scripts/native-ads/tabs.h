// Deliver upstream fixture events synchronously. All business logic, including
// observer ordering, navigation and extraction state, stays in TabManager.
#pragma once
#include <unordered_map>
namespace absl {
template<class K, class V> using flat_hash_map = std::unordered_map<K, V>;
}
namespace base {
struct CheckedObserver { virtual ~CheckedObserver() = default; };
template<class T> class ObserverList {
  std::vector<T*> listeners_;
 public:
  bool empty() const { return listeners_.empty(); }
  void AddObserver(T* listener) {
    CHECK(std::find(listeners_.begin(), listeners_.end(), listener) == listeners_.end());
    listeners_.push_back(listener);
  }
  void RemoveObserver(T* listener) { CHECK(std::erase(listeners_, listener) == 1); }
  template<class Method, class... Args> void Notify(Method method, const Args&... args) {
    CHECK(!empty());
    for (auto* listener : listeners_) (listener->*method)(args...);
  }
};
// No pinned test sends text for hashing.
inline uint32_t FastHash(const std::string&) { std::abort(); }
}  // namespace base

namespace brave_ads {
using Ids = base::span<const std::string>;
using OptionalText = base::optional_ref<const std::string>;
struct AdsClientNotifierObserver {
  virtual ~AdsClientNotifierObserver() = default;
  virtual void OnNotifySponsoredContentComponentDidChange(base::optional_ref<const base::DictValue>) {}
  virtual void OnNotifyDidUnregisterSponsoredContentComponent() {}
  virtual void OnNotifyTabTextContentDidChange(int32_t, const std::vector<GURL>&, const std::string&) {}
  virtual void OnNotifyTabDidStartPlayingMedia(int32_t) {}
  virtual void OnNotifyTabDidStopPlayingMedia(int32_t) {}
  virtual void OnNotifyTabDidChange(int32_t, const std::vector<GURL>&, bool, bool, bool) {}
  virtual void OnNotifyTabDidLoad(int32_t, int) {}
  virtual void OnNotifyTabDidFailToLoad(int32_t) {}
  virtual void OnNotifyDidCloseTab(int32_t) {}
  virtual void OnNotifyOrderExtractionWillNotResolve(int32_t) {}
  virtual void OnNotifyOrderExtractionHasResolved(
      int32_t, const GURL&, Ids, Ids, bool, OptionalText, bool, OptionalText, OptionalText) {}
};
class TabNotifications : public base::ObserverList<AdsClientNotifierObserver> {
  using Listener = AdsClientNotifierObserver;
 public:
  void NotifyTabDidChange(int32_t id, const std::vector<GURL>& urls, bool fresh, bool restored, bool visible) {
    Notify(&Listener::OnNotifyTabDidChange, id, urls, fresh, restored, visible);
  }
  void NotifyTabDidStartPlayingMedia(int32_t id) { Notify(&Listener::OnNotifyTabDidStartPlayingMedia, id); }
  void NotifyTabDidStopPlayingMedia(int32_t id) { Notify(&Listener::OnNotifyTabDidStopPlayingMedia, id); }
  void NotifyTabDidFailToLoad(int32_t id) { Notify(&Listener::OnNotifyTabDidFailToLoad, id); }
  void NotifyDidCloseTab(int32_t id) { Notify(&Listener::OnNotifyDidCloseTab, id); }
#if defined(TRACKER_CONVERSIONS)
  void NotifyOrderExtractionWillNotResolve(int32_t id) { Notify(&Listener::OnNotifyOrderExtractionWillNotResolve, id); }
#endif
  void NotifyOrderExtractionHasResolved(int32_t tab, const GURL& url, Ids ids, Ids values,
                                       bool wants_id, OptionalText id, bool wants_value,
                                       OptionalText value, OptionalText currency) {
    Notify(&Listener::OnNotifyOrderExtractionHasResolved, tab, url, ids, values,
           wants_id, id, wants_value, value, currency);
  }
};
}  // namespace brave_ads

#include "brave/components/brave_ads/core/internal/tabs/tab_manager.h"
namespace brave_ads {
// One manager per upstream fixture. TestBase releases it after the fixture's
// ScopedObservation has removed the upstream StrictMock.
class GlobalState {
  std::unique_ptr<TabManager> manager_;
 public:
  static GlobalState* GetInstance() {
    static GlobalState state;
    return &state;
  }
  TabManager& GetTabManager() {
    if (!manager_) manager_ = std::make_unique<TabManager>();
    return *manager_;
  }
  void Reset() { manager_.reset(); }
};
}  // namespace brave_ads
