#pragma once

enum class ActionItemEngagedIndicatorStyle { kUnderline, kCircleHighlight };
enum class ActionItemProgressRingStatus { kIdle, kDormant, kScanning, kDownloading };
struct UnderlineKey {};
struct StyleKey {};
constexpr UnderlineKey kActionItemUnderlineIndicatorKey;
constexpr StyleKey kActionItemEngagedIndicatorStyleKey;

namespace actions {
struct ActionItem {
  ui::ImageModel image = ui::ImageModel::FromVectorIcon(kDownloadIcon, 0);
  std::function<void()> changed;
  bool engaged = false;
  const ui::ImageModel& GetImage() const { return image; }
  void SetImage(ui::ImageModel value) {
    image = value;
    if (changed) changed();
  }
  void SetProperty(UnderlineKey, bool state) {
    engaged = state;
    if (changed) changed();
  }
  bool GetProperty(UnderlineKey) const { return engaged; }
  ActionItemEngagedIndicatorStyle GetProperty(StyleKey) const {
    return ActionItemEngagedIndicatorStyle::kUnderline;
  }
  bool GetEnabled() const { return true; }
  bool GetIsShowingBubble() const { return false; }
  void SetTooltipText(const std::u16string&) {}
};
struct StatefulImageActionItem : ActionItem {
  const auto& GetStatefulImage() const { return GetImage(); }
};
template <class T> bool IsActionClass(ActionItem*) { return false; }
}

struct PinnedActionToolbarButton : ToolbarButton {
  bool action_engaged_ = false;
  bool is_icon_visible_ = true;
  ActionItemEngagedIndicatorStyle engaged_indicator_style_ = ActionItemEngagedIndicatorStyle::kUnderline;
  bool IsIconVisible() const { return is_icon_visible_; }
  void SetActionEngaged(bool);
  void SetEngagedIndicatorStyle(ActionItemEngagedIndicatorStyle);
  void UpdateIcon() override;
  void UpdateStatusIndicator() {}
  void UpdateFlexPriority() {}
  void SetIsActionShowingBubble(bool) {}
  void UpdateProgressRing(ActionItemProgressRingStatus, int) {}
  void UpdateBadge(bool, int, SkColor, SkColor) {}
};

// This view copies an action's vector identity. The actual Brave color
// and icon decisions run in the extracted methods and patch hooks.
struct ButtonActionViewInterface {
  PinnedActionToolbarButton* action_view_;
  void ActionItemChangedImpl(actions::ActionItem* item) {
    const auto image = item->GetImage();
    if (image.IsVectorIcon()) action_view_->SetVectorIcon(*image.GetVectorIcon().vector_icon());
  }
};
struct PinnedActionToolbarButtonActionViewInterface : ButtonActionViewInterface {
  void ActionItemChangedImpl(actions::ActionItem*);
  void OnViewChangedImpl(actions::ActionItem*) {}
};

constexpr int kActionShowDownloads = 1;
struct BrowserView {
  Profile profile;
  ui::ColorProvider colors;
  actions::ActionItem action;
  std::unique_ptr<PinnedActionToolbarButton> button;
  Profile* GetProfile() { return &profile; }
  const ui::ColorProvider* GetColorProvider() const { return &colors; }
  void ShowActionEphemerallyInToolbar(int id, bool show) {
    ASSERT_EQ(id, kActionShowDownloads);
    action.changed = nullptr;
    button.reset();
    if (show) {
      button = std::make_unique<PinnedActionToolbarButton>();
      action.changed = [this] {
        PinnedActionToolbarButtonActionViewInterface view{{button.get()}};
        view.ActionItemChangedImpl(&action);
      };
      action.changed();
    }
  }
  template <class F> void PostOrQueueActionAfterAnimation(F) { ADD_FAILURE() << "Unexpected animation"; }
};
BrowserView* GetPinnedToolbarActions(BrowserView* view) { return view; }
auto* GetDownloadsButton(BrowserView* view) { return view->button.get(); }
constexpr int IDS_DOWNLOAD_BUBBLE_TOOLTIP_IN_PROGRESS_COUNT = 1;
constexpr int IDS_TOOLTIP_DOWNLOAD_ICON_NEW_DOWNLOAD = 2;
namespace l10n_util {
std::u16string GetPluralStringFUTF16(int, int) { return u"items"; }
std::u16string GetStringUTF16(int) { return u"item"; }
}

struct DownloadDisplay {
  enum class IconState { kProgress, kComplete, kDeepScanning, kContentCheckPending };
  enum class IconActive { kActive, kInactive };
  struct ProgressInfo {
    int progress_percentage = 0, download_count = 0;
    bool FieldsEqualExceptPercentage(const ProgressInfo& p) const { return download_count == p.download_count; }
  };
  struct IconUpdateInfo {
    std::optional<IconState> new_state;
    std::optional<IconActive> new_active;
    std::optional<ProgressInfo> new_progress;
    bool show_animation = false;
  };
};

struct DownloadToolbarUIController : DownloadDisplay {
  explicit DownloadToolbarUIController(BrowserView* browser)
      : browser_view_(browser), action_item_(&browser->action) {}
  BrowserView* browser_view_;
  actions::ActionItem* action_item_;
  IconState state_ = IconState::kComplete;
  IconActive active_ = IconActive::kInactive;
  ProgressInfo progress_info_;
  bool is_dormant_ = false, redraw_progress_soon_ = false;
  bool show_download_started_animation_ = false, has_pending_download_started_animation_ = false;
  std::map<int, std::u16string> tooltip_texts_{{0, u"Downloads"}};
  struct Weak {
    DownloadToolbarUIController* owner;
    auto* GetWeakPtr() { return owner; }
  } weak_factory_{this};
  bool ShouldShowScanningAnimation() const { return false; }
  void ShowPendingDownloadStartedAnimation() { ADD_FAILURE(); }
  void HideDetails() {}
  void Show();
  void Hide();
  void UpdateIcon();
  void UpdateDownloadIcon(const IconUpdateInfo&);
};

class DownloadToolbarInsecureIconTest : public testing::Test {
 protected:
  NiceMock<download::MockDownloadItem> item_;
  BrowserView view_;
  FakeDownloadBubbleUpdateService service_{view_.GetProfile()};
  DownloadToolbarUIController controller_{&view_};
  void SetUp() override { view_.profile.service = &service_; }
  auto* controller() { return &controller_; }
  auto* fake_service() { return &service_; }
  auto& download_item() { return item_; }
  ToolbarButton* download_button() { return view_.button.get(); }
};
