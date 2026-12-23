// In-memory adapters for the five pinned fixtures. No profile, storage or IO.
#pragma once
#include <gmock/gmock.h>
#include <gtest/gtest.h>
#include <algorithm>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <variant>
#include <vector>

#define CHECK(x) EXPECT_TRUE(x)
#define DCHECK(x) EXPECT_TRUE(x)
template<class T> using raw_ptr = T*;

// Only the synthetic HTTPS hosts and paths in these tests are modeled.
class GURL {
  std::string spec_, host_;
 public:
  explicit GURL(std::string spec = {}) : spec_(std::move(spec)) {
    if (!spec_.starts_with("https://")) return;
    const auto slash = spec_.find('/', 8);
    host_ = spec_.substr(8, slash - 8);
    if (slash == std::string::npos) spec_ += '/';
  }
  bool is_valid() const { return !host_.empty(); }
  std::string host() const { return host_; }
  std::string spec() const { return spec_; }
  bool operator==(const GURL&) const = default;
};

namespace base {
struct FeatureList { static bool IsEnabled(int) { return true; } };
struct DictValue : std::map<std::string, std::string> {
  DictValue& Set(std::string k, std::string v) { emplace(k, v); return *this; }
  const std::string* FindString(const std::string& key) const {
    auto i = find(key);
    return i == end() ? nullptr : &i->second;
  }
};
struct Value : std::variant<std::string, int, DictValue> {
  using variant::variant;
  bool is_string() const { return index() == 0; }
  bool is_dict() const { return index() == 2; }
  const auto& GetString() const { return std::get<0>(*this); }
  const auto& GetDict() const { return std::get<2>(*this); }
};
struct ListValue : std::vector<Value> {
  ListValue& Append(Value value) { push_back(std::move(value)); return *this; }
  void EraseValue(const Value& value) {
    erase(std::remove(begin(), end(), value), end());
  }
};
int Seconds(int n) { return n; }
}  // namespace base

struct ContentSettingsPattern {
  std::string host;
  bool IsValid() const { return true; }
  bool MatchesAllHosts() const { return host.empty(); }
  GURL ToRepresentativeUrl() const { return GURL("https://" + host + "/"); }
  static ContentSettingsPattern Wildcard() { return {}; }
};
namespace content_settings {
ContentSettingsPattern CreateDomainPattern(const GURL& url) { return {url.host()}; }
}

namespace brave_shields {
namespace features { constexpr int kBraveShredFeature = 1; }
namespace mojom { enum class AutoShredMode { NEVER, APP_EXIT, LAST_TAB_CLOSED }; }
using mojom::AutoShredMode;
struct AutoShredSetting {
  static constexpr int kContentSettingsType = 1;
  static auto FromValue(AutoShredMode mode) { return mode; }
  static auto ToValue(AutoShredMode mode) { return mode; }
};
struct Settings {
  struct Entry { ContentSettingsPattern primary_pattern; AutoShredMode setting_value; };
  std::vector<Entry> entries;
  void SetWebsiteSettingCustomScope(ContentSettingsPattern pattern, ContentSettingsPattern,
                                    int, AutoShredMode mode) {
    std::erase_if(entries, [&](const auto& e) { return e.primary_pattern.host == pattern.host; });
    entries.push_back({pattern, mode});
  }
  const auto& GetSettingsForOneType(int) { return entries; }
};
void ReportAutoShredSettingsP3A(Settings&) {}
struct BraveShieldsSettingsService {
  Settings map;
  Settings* host_content_settings_map_ = &map;
  void SetDefaultAutoShredMode(AutoShredMode);
  void SetAutoShredMode(AutoShredMode, const GURL&);
  std::vector<GURL> GetUrlsWithAutoShredMode(AutoShredMode);
};
}  // namespace brave_shields

using brave_shields::mojom::AutoShredMode;
struct BraveShieldsSettingsServiceShredFeatureTest : testing::Test {
  const GURL kTestUrl{"https://brave.com"};
  brave_shields::BraveShieldsSettingsService settings;
  auto* brave_shields_settings() { return &settings; }
};

namespace content {
struct BrowserContext { bool IsOffTheRecord() const { return false; } };
struct StoragePartitionConfig {
  std::string domain, name;
  static StoragePartitionConfig CreateDefault(BrowserContext*) { return {}; }
  static StoragePartitionConfig Create(BrowserContext*, std::string d, std::string n, bool) {
    return {d, n};
  }
  bool operator==(const StoragePartitionConfig&) const = default;
};
}

namespace ephemeral_storage {
using TLDEphemeralAreaKey = std::pair<std::string, content::StoragePartitionConfig>;
struct EphemeralStorageServiceDelegate {
  MOCK_METHOD(std::optional<base::ListValue>, GetCleanupOnStartupUrls, ());
  MOCK_METHOD(void, CleanupFirstPartyStorageArea, (const TLDEphemeralAreaKey&));
  MOCK_METHOD(void, CleanupTLDBrowsingHistory, (const TLDEphemeralAreaKey&));
  MOCK_METHOD(std::optional<AutoShredMode>, GetAutoShredMode, (const GURL&));
  MOCK_METHOD(bool, IsShredBrowsingHistoryEnabled, ());
};
constexpr int kFirstPartyStorageOriginsToCleanup = 1;
struct Prefs {
  base::ListValue entries;
  void SetList(int, base::ListValue v) { entries = std::move(v); }
  const auto& GetList(int) { return entries; }
};
struct ScopedListPrefUpdate {
  Prefs* prefs;
  ScopedListPrefUpdate(Prefs* p, int) : prefs(p) {}
  auto* operator->() { return &prefs->entries; }
};
struct EphemeralStorageService {
  content::BrowserContext* context_;
  EphemeralStorageServiceDelegate* delegate_;
  Prefs* prefs_;
  base::ListValue first_party_storage_areas_to_cleanup_on_startup_;
  void CleanupOnStartup();
};
struct EphemeralStorageServiceAutoShredForgetFirstPartyTest : testing::Test {
  content::BrowserContext context;
  Prefs pref;
  testing::StrictMock<EphemeralStorageServiceDelegate> delegate;
  auto* prefs() { return &pref; }
  auto* browser_context() { return &context; }
  EphemeralStorageServiceDelegate* mock_delegate_ = &delegate;
  testing::MockFunction<void()> mock_observer_;
  EphemeralStorageService service{&context, &delegate, &pref, {}};
  // Only the source snapshot and one timer firing are modeled.
  void RestartServiceAndScheduleStartupCleanup() {
    service.first_party_storage_areas_to_cleanup_on_startup_ = pref.entries;
  }
  struct ManualTimer {
    EphemeralStorageService& service;
    void FastForwardBy(int) { service.CleanupOnStartup(); }
  } task_environment_{service};
};
}  // namespace ephemeral_storage
