// Deterministic, single-sequence substitutes for the Chromium base primitives
// used by the pinned fixtures. No OS timers, threads, processes or IPC.
#pragma once
#include <gtest/gtest.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <expected>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <random>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#define CHECK(x) GTEST_CHECK_(static_cast<bool>(x))
#define DCHECK_EQ(a,b) CHECK((a) == (b))
#define DCHECK_NE(a,b) CHECK((a) != (b))
#define DCHECK(x) CHECK(x)
#define NOTREACHED() std::abort()
#define FROM_HERE 0
#define NET_EXPORT
#define THREAD_CHECKER(x)
#define SEQUENCE_CHECKER(x)
#define DCHECK_CALLED_ON_VALID_SEQUENCE(x) ((void)0)
#define NOTIMPLEMENTED_LOG_ONCE() ((void)0)
#define BUILDFLAG(name) name
#define IS_LINUX 1
#define IS_WIN 0
#define IS_MAC 0

struct NullLog {
  template <class T> NullLog& operator<<(const T&) { return *this; }
};
#define VLOG(n) NullLog{}

template <class T> struct raw_ptr {
  T* p;
  raw_ptr(T* ptr) : p(ptr) {}
  T* get() const { return p; }
  T* operator->() const { return p; }
  operator T*() const { return p; }
};
template <class T> struct raw_ref {
  T* p;
  explicit raw_ref(T& obj) : p(&obj) {}
  T& operator*() const { return *p; }
  T* operator->() const { return p; }
};
template <class T> T& CHECK_DEREF(T* ptr) {
  CHECK(ptr);
  return *ptr;
}

namespace base {
using std::expected;
using std::unexpected;
struct Time { static constexpr int kMicrosecondsPerMillisecond = 1000; };
constexpr int kNullProcessId = 0;
struct TimeDelta {
  int64_t us = 0;
  static constexpr TimeDelta Max() { return {INT64_MAX}; }
  constexpr auto operator<=>(const TimeDelta&) const = default;
  constexpr TimeDelta operator+(TimeDelta b) const { return {us + b.us}; }
  constexpr TimeDelta operator-(TimeDelta b) const { return {us - b.us}; }
  constexpr TimeDelta operator*(double k) const { return {int64_t(us * k)}; }
  int64_t InMicroseconds() const { return us; }
  int64_t InMilliseconds() const { return us / 1000; }
};
constexpr TimeDelta Microseconds(int64_t n) { return {n}; }
constexpr TimeDelta Milliseconds(double n) { return {int64_t(n * 1000)}; }
constexpr TimeDelta Seconds(int n) { return Milliseconds(1000 * n); }
constexpr TimeDelta Minutes(int n) { return Seconds(n * 60); }

struct TimeTicks {
  TimeDelta value;
  static TimeTicks Now();
  auto operator<=>(const TimeTicks&) const = default;
  TimeDelta operator-(TimeTicks b) const { return value - b.value; }
  TimeTicks operator+(TimeDelta d) const { return {value + d}; }
};
struct TickClock {
  TimeTicks NowTicks() const { return TimeTicks::Now(); }
};
struct ElapsedTimer {
  TimeTicks start = TimeTicks::Now();
  TimeDelta Elapsed() const { return TimeTicks::Now() - start; }
};

// The real Chromium BackoffEntry uses these checked arithmetic operations.
template <class T> struct CheckedNumeric {
  T value{};
  bool valid = true;
  template <class U> CheckedNumeric(U x) {
    if constexpr (std::is_floating_point_v<U>) {
      valid = x >= static_cast<U>(std::numeric_limits<T>::min()) &&
              x < static_cast<U>(std::numeric_limits<T>::max());
    } else {
      valid = std::in_range<T>(x);
    }
    if (valid) value = static_cast<T>(x);
  }
  void operator*=(T k) { valid = valid && !__builtin_mul_overflow(value, k, &value); }
  void operator+=(T k) { valid = valid && !__builtin_add_overflow(value, k, &value); }
  T ValueOrDefault(T other) const { return valid ? value : other; }
};
template <class T> using ClampedNumeric = T;
struct Difference {
  int64_t n;
  int Max(int lo) const { return std::clamp<int64_t>(n, lo, INT32_MAX); }
};
inline Difference ClampSub(int a, int b) { return {int64_t(a) - b}; }
inline std::mt19937 random_engine;
inline double RandDouble() { return std::uniform_real_distribution<>(0, 1)(random_engine); }

template <class Signature> class RepeatingCallback : public std::function<Signature> {
 public:
  using std::function<Signature>::function;
  template <class... A> auto Run(A&&... args) const {
    return (*this)(std::forward<A>(args)...);
  }
};

template <class Signature> class OnceCallback : public std::function<Signature> {
 public:
  using std::function<Signature>::function;
  bool is_null() const { return !*this; }
  void Reset() { *this = OnceCallback{}; }
  template <class... A> auto Run(A&&... args) {
    auto callback = std::exchange(*this, OnceCallback{});
    return callback(std::forward<A>(args)...);
  }
};
using OnceClosure = OnceCallback<void()>;
using RepeatingClosure = RepeatingCallback<void()>;
template <class T> T* Unretained(T* ptr) { return ptr; }
template <class F> auto BindLambdaForTesting(F fn) { return fn; }
template <class F, class... A> auto BindRepeating(F fn, A... a) {
  return std::bind_front(fn, std::move(a)...);
}
template <class T> struct WeakPtr {
  T* ptr;
  std::weak_ptr<int> life;
  explicit operator bool() const { return !life.expired(); }
};
template <class T> struct WeakPtrFactory {
  T* ptr;
  std::shared_ptr<int> life = std::make_shared<int>();
  WeakPtr<T> GetWeakPtr() { return {ptr, life}; }
  void InvalidateWeakPtrs() { life = std::make_shared<int>(); }
};
template <class F, class T, class... Bound>
auto BindOnce(F fn, WeakPtr<T> weak, Bound... args) {
  return [=](auto&&... rest) {
    if (weak) std::invoke(fn, weak.ptr, args..., std::forward<decltype(rest)>(rest)...);
  };
}
template <class F, class... A> auto BindOnce(F fn, A... args) {
  auto bound = std::bind_front(std::move(fn), std::move(args)...);
  return [call = std::make_shared<decltype(bound)>(std::move(bound))]() {
    return std::move(*call)();
  };
}

// A stable queue preserves FIFO order for tasks with the same deadline.
// Canceled timers are removed before computing the next observable delay.
class Queue {
 public:
  using Key = std::pair<TimeDelta, uint64_t>;
  TimeDelta now{1000000};
  std::map<Key, OnceClosure> pending;
  Key Post(OnceClosure closure, TimeDelta delay = {}) {
    CHECK(delay.us >= 0 && delay.us < INT64_MAX - now.us);
    Key key{now + delay, ++serial};
    pending.emplace(key, std::move(closure));
    return key;
  }
  void Step() {
    CHECK(!pending.empty()) << "Fixture waited without a pending event";
    CHECK(++steps < 100000) << "Fixture did not quiesce";
    auto item = pending.extract(pending.begin());
    now = item.key().first;
    item.mapped().Run();
  }
  void Advance(TimeDelta delta) {
    CHECK(delta.us >= 0);
    const auto until = now + delta;
    while (!pending.empty() && pending.begin()->first.first <= until) Step();
    now = until;
  }
 private:
  uint64_t steps = 0, serial = 0;
};
inline Queue queue;
inline TimeTicks TimeTicks::Now() { return {queue.now}; }
class OneShotTimer {
  Queue::Key current{};
 public:
  ~OneShotTimer() { Stop(); }
  void Stop() { queue.pending.erase(current); }
  bool IsRunning() const { return queue.pending.contains(current); }
  void Start(int, TimeDelta delay, OnceClosure closure) {
    Stop();
    current = queue.Post(std::move(closure), delay);
  }
};
struct SequencedTaskRunner {
  static SequencedTaskRunner* GetCurrentDefault() {
    static SequencedTaskRunner runner;
    return &runner;
  }
  void PostTask(int, OnceClosure callback) { queue.Post(std::move(callback)); }
};
struct MayBlock {};
enum class TaskPriority { USER_VISIBLE };
enum class TaskShutdownBehavior { CONTINUE_ON_SHUTDOWN };
struct TaskTraits { MayBlock block; TaskPriority priority; TaskShutdownBehavior behavior; };
struct ThreadPool {
  template <class Task, class Reply>
  static void PostTaskAndReplyWithResult(int, TaskTraits, Task task, Reply reply) {
    queue.Post([=]() mutable {
      auto result = std::make_shared<decltype(task())>(task());
      queue.Post([reply, result]() mutable { reply(std::move(*result)); });
    });
  }
};
struct ThreadPoolInstance {
  static ThreadPoolInstance* Get() { static ThreadPoolInstance instance; return &instance; }
  void FlushForTesting() { queue.Advance({}); }
};
class RunLoop {
  bool quit = false;
 public:
  RepeatingClosure QuitClosure() { return [this] { quit = true; }; }
  void Run() {
    while (!quit) queue.Step();
    quit = false;
  }
};
namespace test {
class TaskEnvironment : public RunLoop, public TickClock {
 public:
  enum class TimeSource { MOCK_TIME };
  explicit TaskEnvironment(TimeSource = TimeSource::MOCK_TIME) {
    queue = Queue{};
    random_engine.seed(10417);
  }
  ~TaskEnvironment() { queue.pending.clear(); }
  const TickClock* GetMockTickClock() const { return this; }
  void FastForwardBy(TimeDelta delta) { queue.Advance(delta); }
  void FastForwardUntilNoTasksRemain() { while (!queue.pending.empty()) queue.Step(); }
  TimeDelta NextMainThreadPendingTaskDelay() const {
    return queue.pending.empty() ? TimeDelta::Max() : queue.pending.begin()->first.first - queue.now;
  }
  void RunUntilQuit() { Run(); }
};
}  // namespace test
}  // namespace base
