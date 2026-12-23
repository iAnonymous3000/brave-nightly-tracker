// Deterministic event adapters. Nothing creates a PDF, process, file or IPC channel.
#pragma once
#include <deque>
#include <functional>
#include <string_view>
#include <vector>

#define FROM_HERE 0
#define DVLOG(level) if (false) std::cerr
#define CHECK_DEREF(p) (*(p))

namespace base {
template<class Signature> struct OnceCallback : std::function<Signature> {
  using Fn = std::function<Signature>;
  using Fn::Fn;
  template<class... Args> void Run(Args&&... args) {
    auto callback = std::exchange(static_cast<Fn&>(*this), {});
    CHECK(callback);
    callback(std::forward<Args>(args)...);
  }
};
template<class T> struct WeakPtrFactory {
  T* object;
  std::shared_ptr<int> token = std::make_shared<int>();
  auto GetWeakPtr() { return std::pair(object, std::weak_ptr(token)); }
  void InvalidateWeakPtrs() { token.reset(); }
};
template<class F, class T> auto BindOnce(F fn, std::pair<T*, std::weak_ptr<int>> weak) {
  return [fn, weak](auto&&... args) {
    if (!weak.second.expired()) std::invoke(fn, weak.first, std::forward<decltype(args)>(args)...);
  };
}
template<class F, class... A> auto BindOnce(F fn, A... args) {
  return std::bind_front(fn, std::move(args)...);
}
struct SequencedTaskRunner {
  static auto* GetCurrentDefault() { static SequencedTaskRunner runner; return &runner; }
  std::deque<std::function<void()>> pending;
  void PostTask(int, std::function<void()> task) { pending.push_back(std::move(task)); }
  void Next() {
    CHECK(!pending.empty());
    auto task = std::move(pending.front());
    pending.pop_front();
    task();
  }
};
struct RunLoop {
  bool done = false;
  auto QuitClosure() { return [this] { done = true; }; }
  void Run() { while (!done) SequencedTaskRunner::GetCurrentDefault()->Next(); }
};
using TerminationStatus = int;
// File writes/deletes and successful extraction are outside the pinned inputs.
int MayBlock() { return 0; }
struct ThreadPool {
  static void PostTask(int, std::initializer_list<int>, std::function<void()>) {
    ADD_FAILURE() << "Unexpected background work";
  }
};
template<class T> using FixedArray = std::vector<T>;
template<class T, class F> auto BarrierCallback(unsigned, F) {
  throw std::logic_error("Unexpected PDF pages");
  return OnceCallback<void(T)>();
}
std::string UTF16ToUTF8(const std::u16string&) { throw std::logic_error("Unexpected text"); }
std::string JoinString(const std::vector<std::string_view>&, const char*) { throw std::logic_error("Unexpected text"); }
}

namespace network::mojom { enum class WebSandboxFlags { kPlugins }; }
namespace pdf { struct PDFDocumentHelper; }
namespace content {
struct MockRenderProcessHost {
  std::function<void()> on_exit;
  bool exited = false;
  void SimulateCrash() { exited = true; on_exit(); }
  auto* GetProcess() { return this; }
};
struct WebContents {
  pdf::PDFDocumentHelper* helper;
  void SetDelegate(std::nullptr_t) {}
};
}

namespace pdf {
namespace mojom { struct PdfListener { enum class GetPdfBytesStatus { kFailed }; }; }
struct PDFDocumentHelper {
  PDFDocumentHelper* operator->() { return this; }
  bool loaded = false;
  bool notifying = false;
  unsigned notifications = 0;
  unsigned reads = 0;
  std::function<void()> ready;
  static auto* MaybeGetForWebContents(content::WebContents& contents) { return contents.helper; }
  void Notify() {
    if (!loaded || !ready) return;
    ++notifications;
    auto& pending = base::SequencedTaskRunner::GetCurrentDefault()->pending;
    const auto before = pending.size();
    notifying = true;
    std::exchange(ready, {})();
    notifying = false;
    // A no-op handler must not count as exercising the deferred task.
    EXPECT_EQ(pending.size(), before + 1);
  }
  void RegisterForDocumentLoadComplete(std::function<void()> callback) {
    ready = std::move(callback);
    Notify();
  }
  void OnDocumentLoadComplete() { loaded = true; Notify(); }
  void FlushForTesting() { CHECK(loaded); }  // Messages are synchronous.
  template<class F> void GetPdfBytes(int, F callback) {
    CHECK(!notifying);
    ++reads;
    callback(mojom::PdfListener::GetPdfBytesStatus::kFailed, std::vector<uint8_t>(), 0u);
  }
  template<class F> void GetPageText(unsigned, F) { ADD_FAILURE() << "Unexpected PDF pages"; }
};
}

namespace ai_chat {
using PdfTextCallback = base::OnceCallback<void(std::optional<std::string>)>;
void DeleteTempFile(std::string) { ADD_FAILURE() << "Unexpected file operation"; }
struct FileTextExtractorBase {
  virtual ~FileTextExtractorBase();
  virtual void OnDocumentReady() = 0;
  virtual network::mojom::WebSandboxFlags AdditionalUnsandboxFlags() const = 0;
  virtual void DocumentOnLoadCompletedInPrimaryMainFrame() = 0;
  virtual void DidFinishLoad(content::RenderFrameHost*, const GURL&) = 0;
  void PrimaryMainFrameRenderProcessGone(base::TerminationStatus);
  void Finish(std::optional<std::string>);
  void Cleanup();
  void Observe(std::nullptr_t) {}
  content::WebContents* GetWebContents() { return web_contents_.get(); }
  std::unique_ptr<content::WebContents> web_contents_;
  base::WeakPtrFactory<FileTextExtractorBase> weak_ptr_factory_{this};
  std::string temp_file_path_;
  struct Timer { void Stop() {} } timeout_timer_;
  PdfTextCallback callback_;
};
}
