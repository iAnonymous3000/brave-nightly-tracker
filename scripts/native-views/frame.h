namespace frame {
struct VerticalTabController {
  bool vertical = false, title = false;
  bool ShouldShowBraveVerticalTabs() { return vertical; }
  bool ShouldShowWindowTitleForVerticalTabs() { return title; }
  static auto From(VerticalTabController* controller) { return controller; }
};
struct BraveToolbarView {
  int updates = 0;
  void UpdateHorizontalPadding() { ++updates; }
};
struct View {
  VerticalTabController tabs;
  BraveToolbarView bar;
  bool custom = true, maximized = false, fullscreen = false;
  auto browser() { return &tabs; }
  auto toolbar() { return &bar; }
  bool IsMaximized() { return maximized; }
  bool IsFullscreen() { return fullscreen; }
};
bool ShouldBrowserCustomDrawTitlebar(View* view) { return view->custom; }
struct Size {
  int h;
  void Enlarge(int x, int y) { assert(!x); h += y; }
  int height() const { return h; }
};
struct Buttons {
  int x = 0, w = 0, h = 0;
  Size size() const { return {h}; }
  Size GetPreferredSize() const { return {h}; }
  int width() const { return w; }
  void SetX(int value) { x = value; }
  void SetSize(Size size) { h = size.h; }
};
struct BrowserFrameViewWin {
  mutable View view;
  Buttons buttons;
  Buttons* caption_button_container_ = &buttons;
  int window_width = 0, frame_height = 0;
  bool leading = false;
  struct Info { int tabstrip_preferred_height; } info;
  auto GetClientFrameElementInfo() const { return info; }
  View* GetBrowserView() const { return &view; }
  View* GetWidget() const { return &view; }
  View* browser_widget() const { return &view; }
  int width() const { return window_width; }
  bool CaptionButtonsOnLeadingEdge() const { return leading; }
  bool IsMaximized() const { return view.maximized; }
  int GetFrameHeight() const { return frame_height; }
  int FrameTopBorderThickness(bool) const { return 0; }
  int TopAreaHeight(bool) const { return 6; }
  int TitlebarHeight(bool) const { return 32; }
  int GetTopInset(bool) const { return 9; }
  void LayoutCaptionButtons() { buttons.x = 11; buttons.h = frame_height; }
};
struct BraveBrowserFrameViewWin : BrowserFrameViewWin {
  bool ShouldCaptionButtonsBeDrawnOverToolbar() const;
  bool ShouldReserveTopBorderOutline(bool) const;
  int GetTopInset(bool) const;
  void LayoutCaptionButtons();
  int FrameTopBorderThickness(bool) const;
  int GetFrameHeight() const;
};

// RELEASE

void check() {
  // Convert synthetic device dimensions to DIPs before calling the methods.
  for (double scale : {1., 1.25, 1.5, 2.}) {
    for (int px : {800, 1366, 1920}) {
      BraveBrowserFrameViewWin f;
      f.window_width = std::lround(px / scale);
      f.frame_height = std::lround(52 / scale);
      f.buttons.w = std::lround(120 / scale);
      f.info.tabstrip_preferred_height = f.frame_height;
      assert(f.FrameTopBorderThickness(false) == 1);
      assert(f.GetFrameHeight() == f.frame_height + 1);
      f.LayoutCaptionButtons();
      assert(f.buttons.h == f.frame_height && f.buttons.x == 11);
      f.view.fullscreen = true;
      assert(f.GetFrameHeight() == f.frame_height && f.FrameTopBorderThickness(false) == 0);
      f.view.fullscreen = false;
      f.info.tabstrip_preferred_height = 0;
      assert(f.FrameTopBorderThickness(false) == 0);
      f.view.tabs = {true, true};
      f.LayoutCaptionButtons();
      assert(f.buttons.h == f.frame_height - 1 && f.GetTopInset(false) == 9);
      f.view.custom = false;
      assert(f.GetTopInset(false) == 6 + f.buttons.h);
      f.view.tabs.title = false;
      f.LayoutCaptionButtons();
      assert(f.buttons.h == f.frame_height - 3);
      assert(f.buttons.x == f.window_width - f.buttons.w);
      assert(f.GetTopInset(false) == 1 && f.GetFrameHeight() == f.frame_height);
      f.leading = true;
      f.LayoutCaptionButtons();
      assert(f.buttons.x == 0 && f.view.bar.updates == 4);
      f.view.maximized = true;
      assert(f.GetTopInset(false) == 0);
      assert(f.FrameTopBorderThickness(true) == 1);
    }
  }
}
}  // namespace frame
