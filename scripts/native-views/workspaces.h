namespace workspaces {
namespace base {
using Uuid = std::string;
const int* FindOrNull(const std::map<Uuid, int>& m, const Uuid& key) {
  return m.contains(key) ? &m.at(key) : nullptr;
}
}
using SessionID = int;
struct BrowserWindowInterface;
namespace tabs {
struct TabInterface {
  BrowserWindowInterface* window;
  auto GetBrowserWindowInterface() { return window; }
};
}
struct TabStripModel {
  tabs::TabInterface* tab = nullptr;
  bool observed = false;
  bool empty() const { return !tab; }
  auto GetTabAtIndex(int i) { assert(i == 0 && tab); return tab; }
  void AddObserver(void*) { observed = true; }
};
struct BrowserWindowInterface {
  int id;
  TabStripModel tabs;
  inline static std::map<int, BrowserWindowInterface*> windows;
  static auto FromSessionID(int id) { return windows.contains(id) ? windows.at(id) : nullptr; }
  int GetSessionID() { return id; }
  auto GetTabStripModel() { return &tabs; }
};
using Window = BrowserWindowInterface;
namespace sessions { using SessionCommand = int; }
using Commands = std::vector<std::unique_ptr<sessions::SessionCommand>>;
enum class WindowKind { kWorkspace };
struct WorkspaceService {
  std::map<base::Uuid,int> workspace_to_window_;
  std::set<base::Uuid> workspaces_pending_delete_;
  std::set<int> put_away_windows_;
  struct Callback { void Notify() {} } workspaces_changed_callbacks_;
  Window* target = nullptr;
  bool present = true;
  std::string events;
  bool GetWorkspace(const base::Uuid& id) { return present && id == "space"; }
  void OpenWorkspaceWindow(const base::Uuid&, Window*) { events += "read "; }
  Window* CreateWindowOver(Window*, WindowKind) { events += "create "; return target; }
  void SwapVisibleWindow(Window*, Window* to) { assert(to == target); events += "swap "; }
  void RestoreWorkspaceIntoWindow(Window* to, Commands c) {
    assert(GetWindowForWorkspace("space") == to->id && to->tabs.observed);
    assert(c.size() == 1 && *c.front() == 42);
    events += "restore ";
  }
  void SaveWorkspaceFromWindow(const base::Uuid& id, Window* w) {
    assert(id == "space" && w == target); events += "save ";
  }
  std::optional<base::Uuid> GetWorkspaceForWindow(SessionID) const;
  std::optional<SessionID> GetWindowForWorkspace(const base::Uuid&) const;
  void UnbindWindow(SessionID);
  bool IsWorkspaceOnScreenElsewhere(const base::Uuid&, SessionID) const;
  void SwitchWindowToWorkspace(const base::Uuid&, Window*);
  void DoOpenWorkspaceWindow(base::Uuid, SessionID, std::optional<Commands>);
  void BindWorkspaceToWindow(const base::Uuid&, Window*);
  void WillCloseAllTabs(TabStripModel*);
};

// RELEASE

void check() {
  Window from{1}, to{2};
  Window::windows = {{1,&from}, {2,&to}};
  WorkspaceService s;
  s.target = &to;
  s.SwitchWindowToWorkspace("missing", &from);
  assert(s.events.empty());
  s.SwitchWindowToWorkspace("space", &from);
  assert(s.events == "read ");
  s.DoOpenWorkspaceWindow("space", 1, std::nullopt);
  s.present = false;
  s.DoOpenWorkspaceWindow("space", 1, Commands{});
  s.present = true;
  s.put_away_windows_.insert(1);
  s.DoOpenWorkspaceWindow("space", 1, Commands{});
  s.put_away_windows_.clear();
  s.DoOpenWorkspaceWindow("space", 99, Commands{});
  assert(s.events == "read ");
  Commands c;
  c.push_back(std::make_unique<int>(42));
  s.DoOpenWorkspaceWindow("space", 1, std::move(c));
  assert(s.events == "read create restore swap ");
  s.events.clear();
  s.DoOpenWorkspaceWindow("space", 1, Commands{});
  s.SwitchWindowToWorkspace("space", &from);
  s.SwitchWindowToWorkspace("space", &to);
  s.WillCloseAllTabs(&to.tabs);
  assert(s.events.empty());
  s.put_away_windows_.insert(2);
  s.SwitchWindowToWorkspace("space", &from);
  tabs::TabInterface tab{&to};
  to.tabs.tab = &tab;
  s.WillCloseAllTabs(&to.tabs);
  s.workspaces_pending_delete_.insert("space");
  s.WillCloseAllTabs(&to.tabs);
  assert(s.events == "swap save ");
  s.UnbindWindow(2);
  assert(!s.GetWindowForWorkspace("space"));
  Window::windows.clear();
}
}  // namespace workspaces
