// Proxy configuration is an in-memory value. Site inputs use only fixture
// domains, synthetic opaque identities and deterministic stand-ins for entropy.
#pragma once
#include "inputs.h"
#ifdef __APPLE__
#include <CommonCrypto/CommonDigest.h>
#else
#include <openssl/sha.h>
#endif

namespace crypto {
namespace hash {
auto Sha256(const std::string& bytes) {
  std::array<unsigned char, 32> out;
#ifdef __APPLE__
  CC_SHA256(bytes.data(), static_cast<CC_LONG>(bytes.size()), out.data());
#else
  CHECK(SHA256(reinterpret_cast<const unsigned char*>(bytes.data()), bytes.size(), out.data()));
#endif
  return out;
}
}
void RandBytes(std::vector<uint8_t>& data) {
  static uint8_t serial = 0;
  std::fill(data.begin(), data.end(), ++serial);
}
auto RandBytesAsVector(size_t count) {
  std::vector<uint8_t> data(count);
  RandBytes(data);
  return data;
}
}

namespace base {
std::string HexEncode(const auto& data) {
  constexpr char digits[] = "0123456789ABCDEF";
  std::string out;
  for (uint8_t b : data) {
    out += digits[b >> 4];
    out += digits[b & 15];
  }
  return out;
}
template<class T> struct NoDestructor { T value; T& operator*() { return value; } };
template<class Map> const auto* FindOrNull(const Map& map, const std::string& name) {
  auto found = map.find(name);
  return found == map.end() ? nullptr : &found->second;
}
struct TimeDelta {
  int64_t micros;
  auto InMicroseconds() const { return micros; }
};
constexpr TimeDelta Minutes(int n) { return {n * 60LL * 1000000}; }
constexpr TimeDelta Microseconds(int64_t n) { return {n}; }
struct Time {
  int64_t micros;
  auto operator<=>(const Time&) const = default;
  static Time Now() { return {1000000000}; }
  static Time FromDeltaSinceWindowsEpoch(TimeDelta t) { return {t.micros}; }
  TimeDelta ToDeltaSinceWindowsEpoch() const { return {micros}; }
  Time operator-(TimeDelta delta) const { return {micros - delta.micros}; }
};
void StringToInt64(const std::string& text, int64_t* out) { *out = std::stoll(text); }
struct OneShotTimer {
  void Start(auto...) {}
  void Stop() {}
};
}

namespace url {
struct SchemeHostPort {
  GURL url;
  bool IsValid() const { return url.is_valid(); }
  GURL GetURL() const { return url; }
};
struct Origin {
  inline static unsigned counter = 0;
  unsigned nonce = ++counter;
  SchemeHostPort tuple;
  static Origin Create(const GURL& url) { return {0, {url}}; }
  Origin DeriveNewOpaqueOrigin() const { return {++counter, tuple}; }
  const auto& GetTupleOrPrecursorTupleIfOpaque() const { return tuple; }
};
}

namespace net {
struct SchemefulSite {
  url::Origin site_as_origin_;
  explicit SchemefulSite(const url::Origin& origin) : site_as_origin_(origin) {}
  explicit SchemefulSite(const GURL& url) : SchemefulSite(url::Origin::Create(url)) {}
  bool opaque() const { return site_as_origin_.nonce != 0; }
  GURL GetURL() const {
    if (opaque()) return GURL();
    // The pinned HTTPS examples have two-label registrable domains.
    const auto& url = site_as_origin_.tuple.url;
    auto host = url.host();
    if (std::count(host.begin(), host.end(), '.') == 2) host.erase(0, host.find('.') + 1);
    return GURL(url.scheme() + "://" + host + "/");
  }
  std::optional<std::string> SerializeWithNonce() const {
    return "fixture-" + std::to_string(site_as_origin_.nonce);
  }
};
struct NetworkAnonymizationKey {
  std::optional<SchemefulSite> frame;
  static NetworkAnonymizationKey CreateFromFrameSite(const SchemefulSite& top, const SchemefulSite&) {
    return {top};
  }
  const auto& GetTopFrameSite() const { return frame; }
};

struct HostPortPair {
  std::string user, pass, address;
  int number = 0;
  const auto& username() const { return user; }
  const auto& password() const { return pass; }
  const auto& host() const { return address; }
  int port() const { return number; }
  void set_username(std::string value) { user = std::move(value); }
  void set_password(std::string value) { pass = std::move(value); }
};
struct ProxyServer {
  enum Scheme { INVALID, SCHEME_SOCKS5 } kind = INVALID;
  HostPortPair endpoint;
  auto scheme() const { return kind; }
  bool is_valid() const { return kind != INVALID; }
  const auto& host_port_pair() const { return endpoint; }
};
ProxyServer ProxyUriToProxyServer(const std::string& uri, ProxyServer::Scheme kind) {
  CHECK(uri.starts_with("socks5://"));
  auto pos = uri.rfind(':');
  return {kind, {{}, {}, uri.substr(9, pos - 9), std::stoi(uri.substr(pos + 1))}};
}
struct ProxyChain {
  ProxyServer server;
  bool is_single_proxy() const { return server.is_valid(); }
  const auto& GetProxyServer(int index) const { CHECK(index == 0); return server; }
};
struct NetworkTrafficAnnotationTag { int unique_id_hash_code; };
using MutableNetworkTrafficAnnotationTag = NetworkTrafficAnnotationTag;
constexpr NetworkTrafficAnnotationTag DefineNetworkTrafficAnnotation(const char*, const char*) { return {1}; }
struct ProxyConfig {
  struct ProxyRules {
    enum class Type { EMPTY, PROXY_LIST } type = Type::EMPTY;
    struct Bypass { void AddRulesToSubtractImplicit() {} } bypass_rules;
    struct Servers {
      ProxyChain chain;
      bool IsEmpty() const { return !chain.is_single_proxy(); }
      const auto& First() const { return chain; }
      void SetSingleProxyServer(ProxyServer server) { chain.server = std::move(server); }
    } single_proxies;
    bool empty() const { return type == Type::EMPTY; }
  } rules;
  auto& proxy_rules() { return rules; }
  const auto& proxy_rules() const { return rules; }
};
struct ProxyConfigWithAnnotation {
  ProxyConfig config;
  NetworkTrafficAnnotationTag annotation{};
  const auto& value() const { return config; }
  auto traffic_annotation() const { return annotation; }
};
struct ProxyInfo {
  ProxyChain chain;
  void UseProxyChain(ProxyChain value) { chain = std::move(value); }
  const auto& proxy_chain() const { return chain; }
  void set_traffic_annotation(NetworkTrafficAnnotationTag) {}
};
struct ProxyResolutionService {};
struct ProxyConfigServiceTor {
  enum ConfigAvailability { CONFIG_UNSET, CONFIG_PENDING, CONFIG_VALID };
  struct Observer { void OnProxyConfigChanged(const ProxyConfigWithAnnotation&, ConfigAvailability) {} };
  std::vector<Observer> observers_;
  ProxyServer proxy_server_;
  static bool bypass_tor_proxy_config_for_testing_;
  ProxyConfigServiceTor();
  explicit ProxyConfigServiceTor(const std::string&);
  ~ProxyConfigServiceTor();
  void UpdateProxyURI(const std::string&);
  void SetNewTorCircuit(const GURL&);
  static std::string CircuitAnonymizationKey(const GURL&);
  static void SetProxyAuthorization(const ProxyConfigWithAnnotation&, const GURL&,
                                    const NetworkAnonymizationKey&, ProxyResolutionService*, ProxyInfo*);
  static void ClearProxyAuthorization(ProxyResolutionService*);
  ConfigAvailability GetLatestProxyConfig(ProxyConfigWithAnnotation*);
};
}
