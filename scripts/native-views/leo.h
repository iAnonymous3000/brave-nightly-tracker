namespace leo {
using GURL = std::string;
namespace base {
using OnceClosure = std::function<void()>;
struct ScopedClosureRunner {
  OnceClosure fn;
  ~ScopedClosureRunner() { fn(); }
};
std::optional<std::string_view> RemovePrefix(std::string_view input, std::string_view prefix) {
  if (!input.starts_with(prefix)) return std::nullopt;
  return input.substr(prefix.size());
}
std::string StrCat(std::initializer_list<std::string_view> pieces) {
  std::string s;
  for (auto p : pieces) s += p;
  return s;
}
struct Uuid {
  bool valid;
  static Uuid ParseLowercase(std::string_view text) {
    static const std::regex shape("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}");
    return {std::regex_match(text.begin(), text.end(), shape)};
  }
  bool is_valid() const { return valid; }
};
}  // namespace base
enum class Type { AI_CHAT };
namespace ui {
constexpr int PAGE_TRANSITION_LINK = 1;
namespace mojom { enum class WindowOpenDisposition { kOther, kNewForegroundTab }; }
}
struct Profile {
  std::string events, url, closed;
  void Close(Type type, const std::string& id) {
    assert(type == Type::AI_CHAT); events += "close "; closed = id;
  }
};
struct NotificationDisplayServiceFactory {
  static Profile* GetForProfile(Profile* profile) { return profile; }
};
struct NavigateParams {
  Profile* profile;
  GURL url;
  int transition;
  ui::mojom::WindowOpenDisposition disposition{};
  enum class WindowAction { kNone, kShowWindow };
  WindowAction window_action{};
};
void Navigate(NavigateParams* params) {
  assert(params->disposition == ui::mojom::WindowOpenDisposition::kNewForegroundTab);
  assert(params->window_action == NavigateParams::WindowAction::kShowWindow);
  assert(params->transition == ui::PAGE_TRANSITION_LINK);
  params->profile->events += "navigate ";
  params->profile->url = params->url;
}
struct AIChatNotificationHandler {
  void OnClick(Profile*, const GURL&, const std::string&, const std::optional<int>&,
               const std::optional<std::u16string>&, base::OnceClosure);
};

// RELEASE

void check() {
  AIChatNotificationHandler handler;
  const std::string uuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const auto id = GetAIChatNotificationId(uuid);
  assert(id == "ai_chat." + uuid);
  for (const std::string& invalid : {uuid, std::string("ai_chat."), id + "/extra", "other." + uuid}) {
    Profile profile;
    handler.OnClick(&profile, {}, invalid, {}, {}, [&] { profile.events += "done"; });
    assert(profile.events == "done" && profile.url.empty() && profile.closed.empty());
  }
  Profile profile;
  handler.OnClick(&profile, {}, id, {}, {}, [&] { profile.events += "done"; });
  assert(profile.url == "chrome://leo-ai/" + uuid && profile.closed == id);
  assert(profile.events == "navigate close done");
}
}  // namespace leo
