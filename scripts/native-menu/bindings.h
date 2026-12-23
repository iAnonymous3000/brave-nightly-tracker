// Data containers and a synthetic one-extension environment. No touch routing here.
#pragma once

#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <memory>
#include <string>
#include <vector>

#define BUILDFLAG(option) option
#define ENABLE_PRINTING 1
#define ENABLE_EXTENSIONS_CORE 1

enum Feature { kPrint, kDevTools, kExtensions, kFeatureCount };
namespace features {
constexpr Feature kBraveAndroidExtensions = kExtensions;
constexpr Feature kAndroidDevToolsFrontend = kDevTools;
}
namespace chrome::android {
constexpr Feature kPrintSelectionMenu = kPrint;
}

namespace base {
struct FeatureList {
  inline static std::array<bool, kFeatureCount> enabled{};
  static bool IsEnabled(Feature key) { return enabled.at(key); }
};
namespace test {
class ScopedFeatureList {
 public:
  ScopedFeatureList() = default;
  explicit ScopedFeatureList(Feature feature) { InitWithFeatures({feature}, {}); }
  ~ScopedFeatureList() { FeatureList::enabled = previous_; }
  void InitAndDisableFeature(Feature feature) { InitWithFeatures({}, {feature}); }
  void InitWithFeatures(std::initializer_list<Feature> enable,
                        std::initializer_list<Feature> disable) {
    for (auto item : enable) FeatureList::enabled.at(item) = true;
    for (auto item : disable) FeatureList::enabled.at(item) = false;
  }

 private:
  std::array<bool, kFeatureCount> previous_ = FeatureList::enabled;
};
}  // namespace test
}  // namespace base

using GURL = std::string;
namespace ui {
namespace mojom {
enum class MenuSourceType { kNone, kMouse, kKeyboard, kTouch, kLongPress, kTouchHandle };
inline std::ostream& operator<<(std::ostream& stream, MenuSourceType source) {
  return stream << static_cast<int>(source);
}
}
constexpr int NORMAL_SEPARATOR = -1;
struct MenuModel {
  virtual ~MenuModel() = default;
  size_t GetItemCount() const { return commands.size(); }
  int GetCommandIdAt(size_t index) const { return commands.at(index); }
  void AddItemWithStringId(int command, int) { commands.push_back(command); }
  void AddSeparator(int separator) { commands.push_back(separator); }
  std::vector<int> commands;
};
}  // namespace ui

namespace content {
struct RenderFrameHost { GURL url; };
struct ContextMenuParams {
  std::u16string selection_text;
  bool is_editable = false;
  GURL page_url, frame_url;
  ui::mojom::MenuSourceType source_type = ui::mojom::MenuSourceType::kNone;
};
}
namespace autofill {
inline bool ShouldShowSelectPasswordContextMenuItem(
    const content::RenderFrameHost&, const content::ContextMenuParams& params) {
  // The reviewed scenarios use non-editable text only.
  EXPECT_FALSE(params.is_editable);
  return false;
}
}
namespace prefs { constexpr int kPrintingEnabled = 0; }
struct Profile {
  Profile* GetPrefs() { return this; }
  void SetBoolean(int key, bool value) { values.at(key) = value; }
  std::array<bool, 1> values{};
};
class ChromeRenderViewHostTestHarness : public testing::Test {
 protected:
  void NavigateAndCommit(const GURL& url) { frame_.url = url; }
  content::RenderFrameHost* main_rfh() { return &frame_; }
  Profile* profile() { return &profile_; }
 private:
  content::RenderFrameHost frame_;
  Profile profile_;
};

enum {
  IDC_PRINT = 1, IDC_CONTENT_CONTEXT_INSPECTELEMENT, IDC_CONTENT_CONTEXT_AUTOFILL_FALLBACK_PASSWORDS_SELECT_PASSWORD,
  IDS_CONTEXTMENU_PRINT_SELECTION_DROPDOWN, IDS_INSPECT_ELEMENT_ANDROID,
  IDS_CONTENT_CONTEXT_AUTOFILL_FALLBACK_PASSWORDS_SELECT_PASSWORD, kFixtureExtensionCommand
};

namespace android {
class ChromeSelectionDropdownMenuModel final : public ui::MenuModel {
 public:
  ChromeSelectionDropdownMenuModel(content::RenderFrameHost& frame,
                                   const content::ContextMenuParams& params) {
    EXPECT_EQ(frame.url, params.frame_url);
  }
  void PopulateModel() {
    if (base::FeatureList::IsEnabled(features::kBraveAndroidExtensions))
      commands.push_back(kFixtureExtensionCommand);
  }
  ~ChromeSelectionDropdownMenuModel() override {
    // Extra control: an empty model must never satisfy the two negative
    // command assertions in the extension-enabled upstream touch test.
    if (base::FeatureList::IsEnabled(features::kBraveAndroidExtensions))
      EXPECT_EQ(1, std::count(commands.begin(), commands.end(), kFixtureExtensionCommand));
  }
};

class ChromeSelectionDropdownMenuDelegate {
 public:
  std::unique_ptr<ui::MenuModel> GetSelectionPopupExtraItems(
      content::RenderFrameHost&, const content::ContextMenuParams&);
};
}  // namespace android
