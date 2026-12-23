// Run the final policy-result callback on fixture strings only. LoadURL
// records its argument in memory. No page, script, resolver or socket exists.
#pragma once
#include "inputs.h"
namespace base {
struct Value {
  std::string next_url;
  std::string DebugString() const { return "in-memory policy result"; }
};
}
namespace content { struct Referrer {}; }
namespace ui { constexpr int PAGE_TRANSITION_LINK = 1; }
namespace psst {
namespace mojom {
enum class PsstStatus { kFailed, kCompleted, kInProgress };
enum class PsstLogLevel { kError, kInfo, kWarn };
}
struct PolicyScriptResult {
  struct Progress {
    int progress = 100;
    std::vector<std::string> applied_tasks;
  } psst;
  std::optional<std::string> next_url;
  static std::optional<PolicyScriptResult> FromValue(const base::Value& value) {
    return PolicyScriptResult{{}, value.next_url};
  }
};
struct MatchedRule;
struct PsstTabWebContentsObserver {
  struct Sink {
    std::optional<GURL> pending;
    auto& GetController() { return *this; }
    void LoadURL(const GURL& url, content::Referrer, int, std::string) {
      CHECK(!pending);
      pending = url;
    }
    void UpdateTasks(int progress, const std::vector<std::string>&, mojom::PsstStatus status) {
      CHECK(progress == 100 && status == mojom::PsstStatus::kCompleted);
      updated = true;
    }
    bool updated = false;
  } sink;
  Sink* ui_delegate_ = &sink;
  auto* web_contents() { return &sink; }
  struct Timer { void Stop() {} } timeout_timer_;
  void Log(mojom::PsstLogLevel, const std::string&) {}
  void OnPolicyScriptResult(std::unique_ptr<MatchedRule>, base::Value);
};
}
