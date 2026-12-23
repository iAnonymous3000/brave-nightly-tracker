// ABI-independent stand-ins for the Chromium and iOS interfaces used by
// the reviewed WebUI routing tests. All feature values are process-local.
#pragma once

#include <gtest/gtest.h>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>

using PlatformTest = ::testing::Test;
using NSInteger = long;
constexpr NSInteger NSURLErrorNotConnectedToInternet = -1009;
constexpr NSInteger NSURLErrorUnsupportedURL = -1002;
template <class T> using raw_ptr = T*;

#define DCHECK(condition) do { if (!(condition)) throw std::logic_error(#condition); } while (false)
#define ENABLE_BRAVE_ADS 0
#define ENABLE_AI_CHAT 0
#define ENABLE_BRAVE_WALLET 0
#define BUILDFLAG(flag) (flag)

namespace base {
struct ListValue {};
struct ValueView {};
template <class T> using span = std::span<T>;
template <class T> class NoDestructor {
  T value;
 public:
  T* get() { return &value; }
};

struct Feature {
  bool default_enabled;
  std::optional<bool> state;
};
constexpr bool FEATURE_DISABLED_BY_DEFAULT = false;
#define BASE_FEATURE(name, initial) base::Feature name{initial, std::nullopt}
struct FeatureList {
  static bool IsEnabled(const Feature& f) { return f.state.value_or(f.default_enabled); }
};
namespace test {
class ScopedFeatureList {
  Feature* active = nullptr;
  void set(Feature& f, bool enabled) {
    DCHECK(!active && !f.state.has_value());
    active = &f;
    f.state = enabled;
  }
 public:
  void InitAndEnableFeature(Feature& f) { set(f, true); }
  void InitAndDisableFeature(Feature& f) { set(f, false); }
  ~ScopedFeatureList() { if (active) active->state.reset(); }
};
}
}  // namespace base

// The fixture uses a single ASCII chrome://host/ URL. Do not emulate
// normalization, URL rewriting or network loading.
class GURL {
  std::string_view text;
 public:
  explicit GURL(const char* url) : text(url) {
    DCHECK(text.find("://") != text.npos);
  }
  bool SchemeIs(std::string_view scheme) const {
    return text.substr(0, text.find("://")) == scheme;
  }
  std::string_view host() const {
    auto start = text.find("://") + 3;
    return text.substr(start, text.find('/', start) - start);
  }
  std::string_view GetHost() const { return host(); }
};
constexpr char kChromeUIScheme[] = "chrome";
constexpr char kChromeUIUntrustedScheme[] = "chrome-untrusted";
constexpr char kChromeUIDinoHost[] = "dino";
constexpr char kBraveAccountHost[] = "account";
constexpr char kSkusInternalsHost[] = "skus-internals";
namespace brave_account::features {
bool IsBraveAccountEnabled() { throw std::logic_error("Unexpected account route"); }
}

struct ProfileIOS {
  explicit ProfileIOS(bool off_the_record) : private_mode(off_the_record) {}
  bool IsOffTheRecord() const { return private_mode; }
 private:
  const bool private_mode;
};
struct TestProfileIOS : ProfileIOS {
  struct Builder {};
  TestProfileIOS() : ProfileIOS(false) {}
  ProfileIOS* GetOffTheRecordProfile() { return &private_profile; }
 private:
  ProfileIOS private_profile{true};
};
struct TestProfileManagerIOS {
  TestProfileIOS profile;
  TestProfileIOS* AddProfileWithBuilder(TestProfileIOS::Builder) { return &profile; }
};
struct IOSChromeScopedTestingLocalState {};

namespace web {
struct WebTaskEnvironment {};
struct WebState {
  struct InterfaceBinder { explicit InterfaceBinder(WebState*) {} };
  virtual ~WebState() = default;
  virtual InterfaceBinder* GetInterfaceBinderForMainFrame() = 0;
  ProfileIOS* GetBrowserState() const {
    DCHECK(state);
    return state;
  }
  void SetBrowserState(ProfileIOS* p) { state = p; }
 private:
  ProfileIOS* state = nullptr;
};
struct FakeWebState : WebState {};
struct WebUIIOSMessageHandler {};
struct WebUIIOSController { virtual ~WebUIIOSController() = default; };
struct WebUIIOS {
  using MessageCallback = void(*)();
  virtual ~WebUIIOS() = default;
  virtual WebState* GetWebState() const = 0;
  virtual WebUIIOSController* GetController() const = 0;
  virtual void SetController(std::unique_ptr<WebUIIOSController>) = 0;
  virtual void AddMessageHandler(std::unique_ptr<WebUIIOSMessageHandler>) = 0;
  virtual void RegisterMessageCallback(std::string_view, MessageCallback) = 0;
  virtual void ProcessWebUIIOSMessage(const GURL&, std::string_view, const base::ListValue&) = 0;
  virtual void CallJavascriptFunction(std::string_view, base::span<const base::ValueView>) = 0;
  virtual void ResolveJavascriptCallback(base::ValueView, base::ValueView) = 0;
  virtual void RejectJavascriptCallback(base::ValueView, base::ValueView) = 0;
  virtual void FireWebUIListenerSpan(base::span<const base::ValueView>) = 0;
};
}  // namespace web

namespace brave {
struct BraveRecapUIIOS : web::WebUIIOSController {
  BraveRecapUIIOS(web::WebUIIOS*, const GURL&) {}
};
struct UnexpectedController : web::WebUIIOSController {
  UnexpectedController(web::WebUIIOS*, const GURL&) {
    throw std::logic_error("Unexpected controller selected");
  }
};
using BraveAccountUIIOS = UnexpectedController;
using SkusInternalsUI = UnexpectedController;
}

// A synthetic empty Chromium host registry supplies the fallback lookup.
// Compile Chromium's actual public fallback methods in the translation unit.
class ChromeWebUIIOSControllerFactory {
 public:
  virtual ~ChromeWebUIIOSControllerFactory() = default;
  virtual NSInteger GetErrorCodeForWebUIURL(const GURL&) const;
  virtual std::unique_ptr<web::WebUIIOSController> CreateWebUIIOSControllerForURL(
      web::WebUIIOS*, const GURL&) const;
};
