namespace peek {
namespace tabs { struct TabInterface { enum class DetachReason { kDeleted }; }; }
namespace content { struct WebContents {}; }
struct TabStripSelectionChange {
  bool changed;
  bool active_tab_changed() const { return changed; }
};
struct TabStripModelChange {};
struct TabStripModel {
  tabs::TabInterface* active = nullptr;
  auto GetActiveTab() { return active; }
};
struct Browser {
  TabStripModel tabs;
  auto GetTabStripModel() { return &tabs; }
};
struct PeekControllerImpl {
  struct Peek {
    PeekControllerImpl* controller_;
    tabs::TabInterface& tab;
    content::WebContents contents;
    bool visible = false;
    Peek(PeekControllerImpl* parent, tabs::TabInterface& source) : controller_(parent), tab(source) {}
    auto& source_tab() { return tab; }
    auto web_contents() { return &contents; }
    void Hide() { visible = false; }
    void Show(bool animate) {
      assert(!animate);
      for (auto& other : controller_->peeks_) {
        if (other.get() != this) assert(!other->visible);
      }
      visible = true;
    }
    // NESTED
  };
  Browser* browser_;
  std::vector<std::unique_ptr<Peek>> peeks_;
  void Close();
  bool IsShowing() const;
  content::WebContents* GetWebContents();
  void OnTabStripModelChanged(TabStripModel*, const TabStripModelChange&, const TabStripSelectionChange&);
  Peek* GetActivePeek() const;
  Peek* FindPeek(const tabs::TabInterface&) const;
  Peek* FindPeek(const content::WebContents&) const;
  void UpdateVisibility();
  void ClosePeek(Peek&);
};

// RELEASE

void check() {
  Browser browser;
  PeekControllerImpl controller{&browser};
  tabs::TabInterface a, b, c;
  for (auto* tab : {&a,&b})
    controller.peeks_.push_back(std::make_unique<PeekControllerImpl::Peek>(&controller, *tab));
  auto* first = controller.FindPeek(a);
  auto* second = controller.FindPeek(b);
  assert(first && second && first != second);
  auto select = [&](tabs::TabInterface* tab) {
    browser.tabs.active = tab;
    controller.OnTabStripModelChanged(&browser.tabs, {}, {true});
  };
  select(&a);
  assert(first->visible && !second->visible && controller.GetWebContents() == first->web_contents());
  select(&b);
  assert(!first->visible && second->visible && controller.GetWebContents() == second->web_contents());
  select(&c);
  assert(!first->visible && !second->visible && !controller.IsShowing());
  select(&a);
  assert(first->visible && controller.FindPeek(*controller.GetWebContents()) == first);
  second->OnSourceTabWillDetach(&b, tabs::TabInterface::DetachReason::kDeleted);
  assert(controller.peeks_.size() == 1 && !controller.FindPeek(b) && first->visible);
  select(&b);
  assert(!controller.IsShowing() && !controller.GetWebContents());
  controller.Close();
  assert(controller.peeks_.size() == 1);
  select(&a);
  controller.Close();
  assert(controller.peeks_.empty() && !controller.IsShowing());
  select(nullptr);
  assert(!controller.GetWebContents());
}
}  // namespace peek
