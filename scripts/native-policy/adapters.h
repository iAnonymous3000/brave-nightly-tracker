#pragma once

#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

#include <gtest/gtest.h>

#define BUILDFLAG(flag) 0
#define TRACE_EVENT1(...) ((void)0)
#define FROM_HERE 0
#define VLOG(level) std::cerr

namespace base {
using std::to_address;
template <class T> T* Unretained(T* value) { return value; }
template <class... T> auto BindOnce(T... args) { return std::bind_front(args...); }
template <class... T> auto BindRepeating(T... args) { return std::bind_front(args...); }
namespace test {
// Initialization completes synchronously when the fixture supplies its fake ID.
template <class F> bool RunUntil(F condition) { return condition(); }
}
struct SequencedTaskRunner {
  static SequencedTaskRunner* GetCurrentDefault() {
    static SequencedTaskRunner instance;
    return &instance;
  }
  template <class F> void PostTask(int, F) { ADD_FAILURE() << "Unexpected deferred cleanup"; }
};
}

namespace brave_rewards {
namespace prefs {
constexpr char kEnabled[] = "rewards";
constexpr char kDisabledByPolicy[] = "disabled";
}
bool IsSupported(const void*) { return true; }
}

namespace brave_ads {
namespace prefs {
constexpr char kSponsoredEnabled[] = "sponsored";
constexpr char kNotificationsEnabled[] = "notifications";
constexpr char kMaximumNotificationAdsPerHour[] = "notification-count";
}

// Unmanaged synthetic preferences start disabled. All three tests explicitly
// choose the relevant preferences before completing startup.
struct Preferences {
  std::map<std::string, bool> values;
  std::map<std::string, std::function<void(const std::string&)>> listeners;
  bool IsManagedPreference(const std::string&) const { return false; }
  bool GetBoolean(const std::string& key) { return values[key]; }
  void SetBoolean(const std::string& key, bool value) {
    if (values[key] == value) return;
    values[key] = value;
    if (listeners.contains(key)) listeners.at(key)(key);
  }
};

struct PrefRegistrar {
  Preferences* prefs{};
  void Init(Preferences* source) { prefs = source; }
  template <class F> void Add(const std::string& key, F callback) {
    ASSERT_NE(nullptr, prefs);
    if constexpr (std::is_invocable_v<F, const std::string&>) {
      ASSERT_TRUE(prefs->listeners.emplace(key, callback).second);
    } else {
      ASSERT_TRUE(prefs->listeners.emplace(key, [callback](const auto&) { callback(); }).second);
    }
  }
};

struct Device {
  std::vector<std::function<void(std::string)>> pending;
  void GetDeviceId(std::function<void(std::string)> callback) {
    pending.push_back(std::move(callback));
  }
  void Complete() {
    ASSERT_FALSE(pending.empty());
    for (auto& callback : std::exchange(pending, {})) callback("fixture");
  }
};

// Count requests at the observer boundary. Neither class knows about ad
// eligibility, which preference changed or the expected counts.
struct SponsoredContent {
  size_t adds = 0, removes = 0;
  size_t register_call_count() const { return adds; }
  size_t unregister_call_count() const { return removes; }
};
struct Observation {
  SponsoredContent* source = nullptr;
  bool IsObserving() const { return source != nullptr; }
  void Observe(SponsoredContent* target) {
    ASSERT_FALSE(IsObserving());
    ASSERT_NE(nullptr, target);
    source = target;
    ++source->adds;
  }
  void Reset() {
    ASSERT_TRUE(IsObserving());
    ++source->removes;
    source = nullptr;
  }
};

struct Factory {
  size_t starts = 0;
  size_t initialize_count() const { return starts; }
};
struct Remote {
  bool bound = false;
  bool is_bound() const { return bound; }
};
struct ReadyPolicy {
  template <class F> void Wait(F callback) { callback(); }
};
struct Delegate {
  void MaybeInitNotificationHelper() {}
};
struct UnrelatedObservation {
  void Observe(const void*) {}
};

struct AdsServiceImpl {
  Preferences* prefs_;
  Device* device_id_;
  Factory* factory_;
  SponsoredContent* sponsored_content_service_;
  Observation sponsored_content_service_observation_;
  Remote bat_ads_service_remote_;
  PrefRegistrar pref_change_registrar_;
  bool is_shutting_down_ = false;
  bool is_bat_ads_initialized_ = false;
  std::optional<std::string> cached_device_id_;
  struct { std::string device_id; } sys_info_;
  struct Weak {
    AdsServiceImpl* owner;
    AdsServiceImpl* GetWeakPtr() { return owner; }
  } weak_ptr_factory_{this};
  std::unique_ptr<ReadyPolicy> policy_initialization_waiter_ = std::make_unique<ReadyPolicy>();
  std::unique_ptr<Delegate> delegate_ = std::make_unique<Delegate>();
  std::unique_ptr<int> resource_component_, host_content_settings_map_, application_state_monitor_;
  UnrelatedObservation resource_component_observation_, host_content_settings_map_observation_,
      application_state_monitor_observation_;

  // Declarations only. Definitions come directly from the pinned Ads source.
  void Init();
  void InitializePrefChangeRegistrar();
  void InitializeBraveRewardsPrefChangeRegistrar();
  void InitializeNotificationAdsPrefChangeRegistrar();
  void InitializeSponsoredAdsPrefChangeRegistrar();
  bool UserHasJoinedBraveRewards() const;
  bool IsSponsoredAdsEnabled() const;
  bool IsNotificationAdsEnabled() const;
  bool CanStartBatAdsService() const;
  void MaybeStartBatAdsService();
  void GetDeviceIdAndMaybeStartBatAdsServiceCallback(std::string device_id);
  void InitializeBatAdsCallback(bool success);
  bool ShouldClearAdsData(const std::string& path) const;
  void OnAdsPrefChanged(const std::string& path);
  void RegisterOrUnregisterSponsoredContentServiceObservation();

  // Substitute only the service transport between eligibility and the
  // original initialization callback. No IPC, profile or actual device ID.
  void StartBatAdsService() {
    ASSERT_FALSE(bat_ads_service_remote_.is_bound());
    bat_ads_service_remote_.bound = true;
    ++factory_->starts;
    InitializeBatAdsCallback(true);
  }
  void ShutdownAdsService() { ADD_FAILURE() << "Unexpected shutdown"; }
  void MaybeClearAdsData(const std::string&) { ADD_FAILURE() << "Unexpected cleanup"; }
  void Migrate() {}
  void InitializeLocalStatePrefChangeRegistrar() {}
  void InitializeSubdivisionTargetingPrefChangeRegistrar() {}
  void InitializeNewTabPageBackgroundImagePrefChangeRegistrar() {}
  void NotifyAdsServiceIneligibleToStart() {}
  void RegisterResourceComponents() {}
  void MaybeShowOnboardingNotification() {}
  void MaybeOpenNewTabWithAd() {}
  void CheckIdleStateAfterDelay() {}
  void NotifyDidInitializeAdsService() {}
  void NotifyPrefChanged(const std::string&) const {}
  void MaybeCloseAllNotificationAds() {}
  void UnregisterCountryResourceComponent() {}
  void UnregisterLanguageResourceComponent() {}
  void RegisterOrUnregisterLanguageResourceComponent() {}
};

class BraveAdsAdsServiceImplTest : public testing::Test {
 protected:
  Preferences prefs_;
  Device device_;
  Factory factory_;
  Factory* bat_ads_service_factory_ = &factory_;
  SponsoredContent fake_sponsored_content_service_;
  AdsServiceImpl service_{&prefs_, &device_, &factory_, &fake_sponsored_content_service_};
  void SetUp() override { service_.Init(); }
  void Startup() { device_.Complete(); }
};
}
