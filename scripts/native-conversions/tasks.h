// Pump callbacks only at the upstream run-loop or future synchronization
// points. A missing callback is a hard failure, never implicit completion.
#pragma once
#include <deque>
#include <functional>
#include <tuple>
#define TRACE_EVENT(...) static_cast<void>(0)
namespace base {
template<class T> class WeakPtrFactory {
  T* target_;
 public:
  explicit WeakPtrFactory(T* target) : target_(target) {}
  T* GetWeakPtr() { return target_; }
};
template<class T> struct OnceCallback;
template<class... A> struct OnceCallback<void(A...)> : std::function<void(A...)> {
  using Fn = std::function<void(A...)>;
  using Fn::Fn;
  void Run(A... args) { std::exchange(*this, {})(std::forward<A>(args)...); }
};
using OnceClosure = OnceCallback<void()>;
template<class F, class... Args> auto BindOnce(F f, Args&&... args) {
  return std::bind_front(f, std::forward<Args>(args)...);
}
template<class Container, class Test> void EraseIf(Container& items, Test predicate) {
  for (auto it = items.begin(); it != items.end();) {
    if (predicate(*it)) it = items.erase(it);
    else ++it;
  }
}
namespace test {
inline std::deque<OnceClosure> tasks;
template<class F> bool RunUntil(F ready) {
  size_t remaining = 1000;
  while (!ready()) {
    if (tasks.empty() || !remaining--) return false;
    auto job = std::move(tasks.front());
    tasks.pop_front();
    job.Run();
  }
  return true;
}
inline auto RunOnceClosure(OnceClosure done) {
  return [done = std::move(done)](const auto&) mutable { done.Run(); };
}
template<class... T> class TestFuture {
  std::optional<std::tuple<T...>> value_;
 public:
  template<class... A> auto GetCallback() {
    return [this](T... values) { SetValue(std::move(values)...); };
  }
  void SetValue(T... values) {
    CHECK(!value_);
    value_.emplace(std::move(values)...);
  }
  bool IsReady() const { return value_.has_value(); }
  bool Wait() { return RunUntil([this] { return IsReady(); }); }
  const auto& Get() {
    static_assert(sizeof...(T) == 1);
    CHECK(Wait());
    return std::get<0>(*value_);
  }
  auto Take() {
    CHECK(Wait());
    auto result = std::move(*value_);
    value_.reset();
    if constexpr (sizeof...(T) == 1) return std::get<0>(std::move(result));
    else return result;
  }
};
template<> class TestFuture<void> {
  bool ready_ = false;
 public:
  OnceClosure GetCallback() { return [this] { CHECK(!ready_); ready_ = true; }; }
  bool Wait() { return RunUntil([this] { return ready_; }); }
};
}  // namespace test
class RunLoop {
  test::TestFuture<void> future_;
 public:
  OnceClosure QuitClosure() { return future_.GetCallback(); }
  void Run() { CHECK(future_.Wait()); }
};
}  // namespace base
