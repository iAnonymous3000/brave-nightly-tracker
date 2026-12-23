// Synthetic Chromium inputs. The real observer and AdsTabHelper methods
// decide which events request patterns, fetch fields, or schedule retries.
#pragma once
#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>
#include <gtest/gtest.h>

#define CHECK(x) do { if (!(x)) std::abort(); } while (0)
#define FROM_HERE 0

template<class T> using raw_ptr = T*;
struct GURL {
  std::string spec;
  explicit GURL(std::string value) : spec(std::move(value)) {
    CHECK(spec.starts_with("https://shop.invalid/") || spec.starts_with("http://shop.invalid/"));
  }
  bool SchemeIsCryptographic() const { return spec.starts_with("https://"); }
  bool operator==(const GURL&) const = default;
};
struct SessionID {
  int value = 0;
  static SessionID InvalidValue() { return {-1}; }
  int id() const { return value; }
};

namespace base {
using TimeDelta = std::chrono::milliseconds;
constexpr auto Milliseconds(int delay) { return TimeDelta(delay); }
template<class T> struct FeatureParam {
  const int* feature;
  const char* name;
  T value;
  T Get() const { return value; }
};
int ClampLsh(int value, size_t count) {
  CHECK(value == 1 && count < 30);
  return value << count;
}
template<class T> using flat_set = std::set<T>;
template<class T> struct WeakPtrFactory {
  T* target;
  T* GetWeakPtr() const { return target; }
};
template<class F, class... A> auto BindOnce(F fn, A... args) {
  return std::bind_front(fn, std::move(args)...);
}
template<class F, class... A> auto BindRepeating(F fn, A... args) {
  return std::bind_front(fn, std::move(args)...);
}
template<class Signature> struct RepeatingCallback;
template<class R, class... Args> struct RepeatingCallback<R(Args...)> : std::function<R(Args...)> {
  using std::function<R(Args...)>::function;
  R Run(Args... args) const { return (*this)(std::forward<Args>(args)...); }
};
using RepeatingClosure = RepeatingCallback<void()>;
template<class Manager, class Observer> class ScopedObservation {
  Manager* manager_ = nullptr;
  Observer* observer_;
 public:
  explicit ScopedObservation(Observer* observer) : observer_(observer) {}
  bool IsObserving() const { return manager_ != nullptr; }
  void Observe(Manager* manager) {
    CHECK(!manager_ && !manager->listener);
    manager_ = manager;
    manager_->listener = observer_;
  }
  void Reset() {
    if (!manager_) return;
    CHECK(manager_->listener == observer_);
    manager_->listener = nullptr;
    manager_ = nullptr;
  }
  ~ScopedObservation() { Reset(); }
};
class OneShotTimer {
  std::function<void()> callback_;
 public:
  TimeDelta delay{};
  bool IsRunning() const { return static_cast<bool>(callback_); }
  void Start(int, TimeDelta duration, std::function<void()> callback) {
    delay = duration;
    callback_ = std::move(callback);
  }
  void Stop() { callback_ = {}; }
  bool Fire() {
    if (!callback_) return false;
    std::exchange(callback_, {})();
    return true;
  }
};
}  // namespace base

namespace net {
constexpr int HTTP_OK = 200;
struct HttpResponseHeaders {
  int code;
  int response_code() const { return code; }
};
}
namespace ui {
bool PageTransitionIsNewNavigation(bool fresh) { return fresh; }
}

namespace autofill {
using FieldGlobalId = int;
using FormGlobalId = int;
enum class FieldTypeGroup { kCreditCard, kAddress };
struct AutofillField {
  std::set<FieldTypeGroup> groups;
  const auto& Type() const { return *this; }
  const auto& GetGroups() const { return groups; }
};
struct FormStructure {
  std::map<int, AutofillField> fields;
  const AutofillField* GetFieldById(int id) const {
    return fields.contains(id) ? &fields.at(id) : nullptr;
  }
};
struct AutofillManager {
  enum class LifecycleState { kActive, kPendingReset, kPendingDeletion };
  struct Observer {
    virtual ~Observer() = default;
    virtual void OnAutofillManagerStateChanged(AutofillManager&, LifecycleState, LifecycleState) = 0;
    virtual void OnAfterFocusOnFormField(AutofillManager&, FormGlobalId, FieldGlobalId) = 0;
  };
  Observer* listener = nullptr;
  FormStructure form;
  const FormStructure* FindCachedFormById(int id) const {
    return form.fields.contains(id) ? &form : nullptr;
  }
  void Focus(int id) { if (listener) listener->OnAfterFocusOnFormField(*this, 1, id); }
};
struct ContentAutofillDriver {
  AutofillManager manager;
  AutofillManager& GetAutofillManager() { return manager; }
  static auto* GetForRenderFrameHost(ContentAutofillDriver* frame) { return frame; }
};
}  // namespace autofill

namespace content {
using MediaPlayerId = int;
enum class RestoreType { kNormal, kRestored };
struct NavigationHandle {
  GURL url;
  net::HttpResponseHeaders response;
  bool committed = true, restored = false, fresh = true, same_document = false, primary = true;
  bool IsInPrimaryMainFrame() const { return primary; }
  bool HasCommitted() const { return committed; }
  bool IsSameDocument() const { return same_document; }
  bool IsErrorPage() const { return false; }
  bool GetPageTransition() const { return fresh; }
  RestoreType GetRestoreType() const { return restored ? RestoreType::kRestored : RestoreType::kNormal; }
  const auto* GetResponseHeaders() const { return &response; }
  const GURL& GetURL() const { return url; }
  std::vector<GURL> GetRedirectChain() const { return {url}; }
};
}  // namespace content

namespace brave_ads::mojom {
struct OrderExtractionPatternsInfo {
  bool should_extract_id = false, should_extract_value = false;
  std::vector<std::string> id_extraction_campaign_ids, value_extraction_campaign_ids;
};
using OrderExtractionPatternsInfoPtr = std::unique_ptr<OrderExtractionPatternsInfo>;
struct ExtractedOrderInfo {
  std::optional<std::string> id, value, currency;
};
using ExtractedOrderInfoPtr = std::unique_ptr<ExtractedOrderInfo>;
}
namespace content {
struct WebContents {
  autofill::ContentAutofillDriver driver;
  auto* GetPrimaryMainFrame() { return &driver; }
  bool IsDocumentOnLoadCompletedInPrimaryMainFrame() const { return true; }
  std::optional<std::string> language = "fr";
  size_t fetches = 0;
  std::function<void(brave_ads::mojom::ExtractedOrderInfoPtr)> reply;
};
}

namespace brave_ads {
constexpr int kOrderFetcherFeature = 0;
std::optional<std::string> DetectedLanguage(content::WebContents& page) { return page.language; }
class OrderFetcher {
  content::WebContents& page_;
 public:
  explicit OrderFetcher(content::WebContents& page) : page_(page) {}
  ~OrderFetcher() { page_.reply = {}; }
  template<class Callback> void FetchOrder(const mojom::OrderExtractionPatternsInfo& patterns, Callback reply) {
    ++page_.fetches;
    page_.reply = [reply, patterns](auto result) {
      reply(patterns.should_extract_id, patterns.should_extract_value, std::move(result));
    };
  }
};
struct AdsService {
  struct Request {
    int tab;
    GURL url;
    std::optional<std::string> language;
    std::function<void(mojom::OrderExtractionPatternsInfoPtr)> reply;
  };
  struct Resolution {
    GURL url;
    std::vector<std::string> ids, values;
    bool wants_id, wants_value;
    std::optional<std::string> id, value, currency;
  };
  std::vector<Request> requests;
  std::vector<Resolution> resolutions;
  int abandoned = 0;
  template<class Callback> void MaybeGetOrderPatterns(int tab, const GURL& url,
      std::optional<std::string> language, Callback callback) {
    requests.push_back({tab, url, language, std::move(callback)});
  }
  void NotifyOrderExtractionWillNotResolve(int) { ++abandoned; }
  void NotifyOrderExtractionHasResolved(int, const GURL& url, const std::vector<std::string>& ids,
      const std::vector<std::string>& values, bool wants_id, std::optional<std::string> id,
      bool wants_value, std::optional<std::string> value, std::optional<std::string> currency) {
    resolutions.push_back({url, ids, values, wants_id, wants_value, id, value, currency});
  }
};
}  // namespace brave_ads
