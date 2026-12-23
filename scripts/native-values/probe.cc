// Separate observations for an endpoint boundary and a synthetic clock.
// GoogleTest writes these properties on the document root, outside its case
// inventory. The observation is never counted as an upstream test.
#include <gtest/gtest.h>
#include <iomanip>
#include <sstream>

int main(int argc, char** argv) {
  testing::InitGoogleTest(&argc, argv);
  auto data = base::test::ParseJson(brave_wallet::kNetworkDataValue);
  auto initial = brave_wallet::ValueToNetworkInfo(data);
  CHECK(initial && initial->rpc_endpoints.size() == 7);
  const int count = static_cast<int>(initial->rpc_endpoints.size());
  data.GetDict().Set("activeRpcEndpointIndex", count);
  auto parsed = brave_wallet::ValueToNetworkInfo(data);
  CHECK(parsed && parsed->rpc_endpoints.size() == initial->rpc_endpoints.size());
  testing::Test::RecordProperty("endpointCount", count);
  testing::Test::RecordProperty("requestedIndex", count);
  testing::Test::RecordProperty("parsedIndex", parsed->active_rpc_endpoint_index);

  auto response = brave_wallet::PermissionRequestResponseToValue(
      url::Origin::Create(GURL("https://example.invalid")), {});
  CHECK(response.size() == 1);
  std::ostringstream date;
  date << std::setprecision(17) << response[0].GetDict().FindDouble("date").value();
  testing::Test::RecordProperty("inputMicros", std::to_string(base::Time::fixture.count()));
  testing::Test::RecordProperty("outputMillis", date.str());
  return RUN_ALL_TESTS();
}
