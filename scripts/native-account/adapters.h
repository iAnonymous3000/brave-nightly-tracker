// In-memory Chromium dependencies for the isolated response and lifetime tests.
#pragma once
#include <gmock/gmock.h>
#include <gtest/gtest.h>
#include <nlohmann/json.hpp>
#include <concepts>
#include <cstdlib>
#include <expected>
#include <functional>
#include <list>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#define CHECK(condition) do { if (!(condition)) std::abort(); } while (false)
#define CHECK_DEREF(ptr) (*(ptr))
template<class T> using scoped_refptr = std::shared_ptr<T>;
namespace base {
using Value = nlohmann::json;
using std::expected;
using std::unexpected;
constexpr int JSON_PARSE_RFC = 0;
struct JSONReader {
  static std::optional<Value> Read(std::string_view text, int) {
    auto value = Value::parse(text, nullptr, false);
    if (value.is_discarded()) return std::nullopt;
    return value;
  }
};
template<class T> struct NoDestructor {
  T value;
  explicit NoDestructor(T v) : value(std::move(v)) {}
  const T* get() const { return &value; }
};
template<class T, template<class...> class U> constexpr bool is_instantiation = false;
template<class T> T* Unretained(T* ptr) { return ptr; }
template<class T> class WeakPtrFactory {
  std::shared_ptr<T> ref;
 public:
  explicit WeakPtrFactory(T* ptr) : ref(ptr, [](T*) {}) {}
  auto GetWeakPtr() { return std::weak_ptr<T>(ref); }
};
template<class Signature> struct OnceCallback;
template<class R, class... Args> struct OnceCallback<R(Args...)> {
  std::function<R(Args...)> fn;
  R Run(Args... args) {
    CHECK(fn);
    return std::exchange(fn, {})(std::move(args)...);
  }
  auto Then(OnceCallback<void()> next) requires std::is_void_v<R>;
  template<class T = R> auto Then(OnceCallback<void(T)> next) requires (!std::is_void_v<T>) {
    return OnceCallback<void(Args...)>{[first=*this, next](Args... args) mutable {
      next.Run(first.Run(std::move(args)...));
    }};
  }
};
template<class R, class... Args>
auto OnceCallback<R(Args...)>::Then(OnceCallback<void()> next) requires std::is_void_v<R> {
  return OnceCallback<void(Args...)>{[first=*this, next](Args... args) mutable {
    first.Run(std::move(args)...);
    next.Run();
  }};
}
template<class R, class... Args>
auto BindOnce(R (*fn)(Args...)) { return OnceCallback<R(Args...)>{fn}; }
template<class T, class First, class Last>
auto BindOnce(void (T::*fn)(First, Last), T* obj, First first) {
  return OnceCallback<void(Last)>{[=](Last response) mutable {
    (obj->*fn)(std::move(first), std::move(response));
  }};
}
template<class T, class Arg>
auto BindOnce(void (T::*fn)(Arg), std::weak_ptr<T> obj, Arg arg) {
  return OnceCallback<void()>{[=] { if (auto ptr = obj.lock()) ((*ptr).*fn)(arg); }};
}
template<class F> auto BindLambdaForTesting(F fn) { return fn; }
struct SequencedTaskRunner {
  static auto GetCurrentDefault() { return std::make_shared<SequencedTaskRunner>(); }
  bool RunsTasksInCurrentSequence() const { return true; }
};
namespace test {
inline std::function<void()> task;
struct TaskEnvironment {
  TaskEnvironment() { CHECK(!task); }
  ~TaskEnvironment() { EXPECT_FALSE(bool(task)); }
};
template<class T> class TestFuture {
  std::optional<T> value;
 public:
  auto GetCallback() {
    return OnceCallback<void(T)>{[this](T v) { CHECK(!value); value.emplace(std::move(v)); }};
  }
  bool IsReady() const { return value.has_value(); }
  bool Wait() {
    if (task) std::exchange(task, {})();
    return IsReady();
  }
  T Take() { CHECK(Wait()); return std::move(*value); }
};
inline auto IsJson(Value value) { return testing::Eq(std::move(value)); }
template<class T> auto EqualsProto(T value) { return testing::Eq(value); }
template<class T> auto ValueIs(testing::Matcher<const T&> m) {
  return testing::Truly([m](const auto& v) { return v.has_value() && m.Matches(*v); });
}
template<class T> auto ErrorIs(testing::Matcher<const T&> m) {
  return testing::Truly([m](const auto& v) { return !v.has_value() && m.Matches(v.error()); });
}
}  // namespace test
}  // namespace base

namespace net {
constexpr int OK = 0, ERR_IO_PENDING = -1;
enum HttpStatusCode { HTTP_OK=200, HTTP_NO_CONTENT=204, HTTP_BAD_REQUEST=400,
                      HTTP_UNAUTHORIZED=401, HTTP_FORBIDDEN=403, HTTP_INTERNAL_SERVER_ERROR=500 };
struct HttpRequestHeaders {};
struct HttpResponseHeaders {
  int code;
  int response_code() const { return code; }
};
}  // namespace net
struct GURL {
  explicit GURL(const char*) {}
  std::string spec() const { return "in-memory"; }
};
namespace network {
inline bool IsSuccessfulStatus(int code) { return code >= 200 && code < 300; }
struct ResourceRequest { GURL url; };
struct TestURLLoaderFactory {
  std::function<void(const ResourceRequest&)> interceptor;
  std::optional<std::string> body;
  std::shared_ptr<net::HttpResponseHeaders> headers;
  int error = net::OK;
  int started = 0, completed = 0;
  std::weak_ptr<void> pending;
  void SetInterceptor(auto fn) { interceptor = fn; }
  void AddResponse(std::string, std::string text, int code) {
    body = text;
    headers = std::make_shared<net::HttpResponseHeaders>(code);
  }
};
struct SimpleURLLoader { std::shared_ptr<void> callback; };
namespace mojom { using URLLoaderFactory = TestURLLoaderFactory; }
}  // namespace network

namespace endpoint_client {
template<class E> concept IsEndpoint = requires { typename E::Response; };
template<class> struct WithHeaders;
namespace internal {
template<class T> concept IsResponseBody = requires(T body) { body.ToValue(); };
template<class T> concept IsJSONResponseBody = IsResponseBody<T>;
template<class> concept IsProtobufResponseBody = false;
template<class> concept IsProtobufMessage = false;
template<class T> concept HasToValue = IsResponseBody<T>;
template<class T> concept IsResponse = requires(T r) { r.status_code; };
template<class T> concept IsResponseWithBodies = requires(T r) { r.body; };
template<class T> concept IsResponseWithoutBodies = !IsResponseWithBodies<T>;
template<class T> using MaybeStripWithHeaders = T;
struct RequestOptions {};
template<class> concept IsRequestWithoutBody = true;
}  // namespace internal
struct EmptyRequest : internal::RequestOptions {
  static std::string_view Method() { return {}; }
};
using Get = EmptyRequest;
template<class...> using Post = EmptyRequest;
template<class...> using Delete = EmptyRequest;
struct JSONNonEmptyRequestBody {};
struct JSONSuccessBody {
  // Flow tests supply no headers. There must never be a response body.
  base::Value ToValue() const { std::abort(); }
  static std::optional<JSONSuccessBody> FromValue(base::Value) { std::abort(); }
};
using JSONErrorBody = JSONSuccessBody;
template<size_t N> struct Literal { constexpr Literal(const char (&)[N]) {} };
template<Literal, Literal, class Req, class Resp> struct BraveEndpoint {
  using Request = Req;
  using Response = Resp;
  static GURL URL() { return GURL(""); }
};
template<class Endpoint>
void MockResponseFor(network::TestURLLoaderFactory& factory, const typename Endpoint::Response& r) {
  CHECK(!r.status_code && !r.body);
  factory.error = r.net_error;
  factory.body = "";
}
}  // namespace endpoint_client
