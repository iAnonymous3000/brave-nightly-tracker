#pragma once

#include <algorithm>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include <gmock/gmock.h>
#include <gtest/gtest.h>

// The assertions are reused as component probes. No browser runner is linked.
#define IN_PROC_BROWSER_TEST_F TEST_F
#define CHECK(test) do { if (!(test)) std::abort(); } while (false)
#define CHECK_GT(a, b) ASSERT_GT((a), (b))
using ::testing::NiceMock;
using ::testing::Return;
template <class T> using raw_ptr = T*;
using SkColor = unsigned int;

namespace base {
namespace test {
template <class F> bool RunUntil(F f) { return f(); }
}
template <class F, class T> auto BindOnce(F f, T t) { return std::bind_front(f, t); }
}
namespace webapps { using AppId = std::string; }
namespace download {
struct DownloadItem {
  enum class InsecureDownloadStatus { UNKNOWN, WARN, BLOCK };
  virtual ~DownloadItem() = default;
  virtual InsecureDownloadStatus GetInsecureDownloadStatus() const = 0;
};
struct MockDownloadItem : DownloadItem {
  MOCK_METHOD(InsecureDownloadStatus, GetInsecureDownloadStatus, (), (const, override));
};
}
struct DownloadUIModel { using DownloadUIModelPtr = download::DownloadItem*; };
struct DownloadItemModel {
  static auto Wrap(download::DownloadItem* item) { return item; }
};
struct Profile {
  struct DownloadBubbleUpdateService* service{};
};
struct DownloadBubbleUpdateService {
  explicit DownloadBubbleUpdateService(Profile*) {}
  virtual ~DownloadBubbleUpdateService() = default;
  virtual bool IsInitialized() const = 0;
  virtual bool GetAllModelsToDisplay(std::vector<DownloadUIModel::DownloadUIModelPtr>&,
                                     const webapps::AppId*, bool) = 0;
};
struct DownloadBubbleUpdateServiceFactory {
  static auto* GetForProfile(Profile* profile) { return profile->service; }
};

namespace gfx {
struct VectorIcon {};
}
namespace vector_icons {
constexpr gfx::VectorIcon kNotSecureWarningOldIcon{};
}
constexpr gfx::VectorIcon kArrowDownwardAltIcon{}, kDownloadInProgressTouchOldIcon{},
    kDownloadInProgressChromeRefreshOldIcon{}, kDownloadIcon{},
    kDownloadToolbarButtonTouchOldIcon{}, kDownloadToolbarButtonChromeRefreshOldIcon{};
constexpr int kColorDownloadToolbarButtonActive = 1, kColorDownloadToolbarButtonInactive = 2,
              kColorToolbarActionItemEngaged = 3, kColorToolbarButtonIconInactive = 4,
              kColorToolbar = 5;
namespace features { inline bool IsRoundedIconsEnabled() { return true; } }
namespace ui {
constexpr int kColorAlertMediumSeverityIcon = 6;
struct ColorProvider {
  SkColor GetColor(int key) const { return 100 + key; }
};
struct TouchUiController {
  static TouchUiController* Get() { static TouchUiController ui; return &ui; }
  bool touch_ui() const { return false; }
};
struct Color {
  SkColor value;
  SkColor ResolveToSkColor(const ColorProvider*) const { return value; }
  bool operator==(SkColor other) const { return value == other; }
};
struct Vector {
  const gfx::VectorIcon* icon;
  Color tint;
  const gfx::VectorIcon* vector_icon() const { return icon; }
  Color color() const { return tint; }
};
struct ImageModel {
  Vector vector;
  int pixels;
  static ImageModel FromVectorIcon(const gfx::VectorIcon& icon, SkColor tint, int pixels = 16) {
    return {{&icon, {tint}}, pixels};
  }
  Vector GetVectorIcon() const { return vector; }
  bool IsVectorIcon() const { return vector.icon != nullptr; }
  const ImageModel& Size() const { return *this; }
  int height() const { return pixels; }
};
}

namespace views {
struct Button {
  enum ButtonState { STATE_NORMAL, STATE_DISABLED, STATE_HOVERED, STATE_PRESSED };
};
template <class T, class B> T* AsViewClass(B* button) { return dynamic_cast<T*>(button); }
}

struct ToolbarButton_ChromiumImpl : views::Button {
  struct VectorIcons {
    const gfx::VectorIcon& icon;
    const gfx::VectorIcon& touch_icon;
  };
  std::optional<VectorIcons> vector_icons_;
  std::optional<ui::ImageModel> images[4];
  ui::ColorProvider palette;
  virtual ~ToolbarButton_ChromiumImpl() = default;
  const auto& GetVectorIcons() const { return vector_icons_; }
  const auto& GetImageModel(ButtonState id) const { return images[id]; }
  void SetImageModel(ButtonState id, ui::ImageModel model) { images[id] = model; }
  const ui::ColorProvider* GetColorProvider() const { return &palette; }
  const auto* GetThemeProvider() const { return &palette; }
  SkColor GetForegroundColor(ButtonState id) const { return 200 + id; }
  SkColor GetColor(int key) const { return palette.GetColor(key); }
  int GetIconSize() const { return 16; }
  bool HasVectorIcons() const;
  const gfx::VectorIcon& GetVectorIcon() const;
  const gfx::VectorIcon& GetVectorTouchIcon() const;
  void SetVectorIcon(const gfx::VectorIcon&);
  void SetVectorIcons(const gfx::VectorIcon&, const gfx::VectorIcon&);
  virtual void UpdateIcon();
  void UpdateIconsWithStandardColors(const gfx::VectorIcon&);
  void UpdateIconsWithColors(const gfx::VectorIcon&, SkColor, SkColor, SkColor, SkColor);
};
