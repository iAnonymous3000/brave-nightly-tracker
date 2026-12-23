// Complete exactly one in-memory reply, or hold its callback in the loader until
// the production RequestHandle destroys it. No address lookup or I/O.
namespace endpoint_client::internal {
std::unique_ptr<network::SimpleURLLoader> StartSimpleURLLoader(
    network::mojom::URLLoaderFactory& factory, std::string_view, const GURL& url,
    net::HttpRequestHeaders, std::optional<std::string>, std::string_view,
    RequestOptions, RequestCancelability cancelability, bool headers_only,
    OnResponseCallback callback) {
  CHECK(++factory.started == 1 && !base::test::task);
  if (factory.interceptor) factory.interceptor(network::ResourceRequest{url});
  auto ref = std::make_shared<OnResponseCallback>(std::move(callback));
  factory.pending = ref;
  auto deliver = [&factory, headers_only](auto cb) {
    CHECK(cb && ++factory.completed == 1);
    cb->Run(factory.error, factory.headers, headers_only ? std::nullopt : factory.body);
  };
  if (cancelability == RequestCancelability::kCancelable) {
    if (factory.body) {
      base::test::task = [weak = std::weak_ptr(ref), deliver] {
        if (auto held = weak.lock()) deliver(held);
      };
    }
    return std::make_unique<network::SimpleURLLoader>(std::move(ref));
  }
  CHECK(factory.body);
  base::test::task = [ref, deliver] { deliver(ref); };
  return {};
}
}  // namespace endpoint_client::internal

namespace brave_account {
class FlowBase {
 public:
  explicit FlowBase(network::TestURLLoaderFactory& factory) : url_loader_factory_(&factory) {}
  FlowBase(const FlowBase&) = delete;
 protected:
  ~FlowBase();
#include "ownership.inc"
 private:
  void RemoveRequestHandle(std::list<endpoint_client::RequestHandle>::iterator slot);
  network::TestURLLoaderFactory* const url_loader_factory_;
#include "fields.inc"
};
#include "flow.inc"
class FlowBaseTest : public testing::Test {
 protected:
  base::test::TaskEnvironment task_environment_;
  network::TestURLLoaderFactory test_url_loader_factory_;
  struct CheckLifetime {
    network::TestURLLoaderFactory& factory;
    void operator()(TestFlow* flow) const {
      // Before destruction, a still-pending callback must remain parked.
      EXPECT_EQ(factory.pending.expired(), factory.completed == 1);
      delete flow;
      EXPECT_TRUE(factory.pending.expired());
    }
  };
  std::unique_ptr<TestFlow, CheckLifetime> flow_{
      new TestFlow(test_url_loader_factory_), CheckLifetime{test_url_loader_factory_}};
  void TearDown() override {
    // Also check that an unsatisfied request was actually parked then
    // released, and a delivered request was erased before flow destruction.
    EXPECT_EQ(test_url_loader_factory_.started, 1);
    EXPECT_EQ(test_url_loader_factory_.completed, flow_ ? 1 : 0);
    EXPECT_TRUE(test_url_loader_factory_.pending.expired());
  }
};
}  // namespace brave_account
