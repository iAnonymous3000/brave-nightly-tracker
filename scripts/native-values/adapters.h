// Narrow substitutes for Chromium types used by the pinned JSON fixtures.
// No profile, network, signing, real wallet, or persistent state.
#pragma once

#include <gmock/gmock.h>
#include <nlohmann/json.hpp>

#include <charconv>
#include <chrono>
#include <cmath>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

#define NOTREACHED() throw std::logic_error("unhandled case")
#define CHECK(v) do { if (!(v)) throw std::logic_error(#v); } while (false)
#define DCHECK_GE(a, b) CHECK((a) >= (b))
#define DCHECK_LT(a, b) CHECK((a) < (b))

namespace base {
struct Value;
struct DictValue {
  std::map<std::string, Value> entries;
  DictValue Clone() const;
  void Set(const std::string&, Value);
  void Remove(const std::string&);
  bool contains(const std::string&) const;
  const Value* Find(const std::string&) const;
  const std::string* FindString(const std::string&) const;
  const DictValue* FindDict(const std::string&) const;
  const struct ListValue* FindList(const std::string&) const;
  std::optional<int> FindInt(const std::string&) const;
  std::optional<bool> FindBool(const std::string&) const;
  std::optional<double> FindDouble(const std::string&) const;
  bool operator==(const DictValue&) const;
};
struct ListValue : std::vector<Value> {
  void Append(Value);
};
struct Value {
  using Storage = std::variant<std::monostate, int, bool, double, std::string, ListValue, DictValue>;
  Storage data;
  Value() = default;
  Value(const char* s) : data(std::string(s)) {}
  template <typename T> requires (!std::is_same_v<T, Value>)
  Value(T v) : data(std::move(v)) {}
  bool is_dict() const { return std::holds_alternative<DictValue>(data); }
  const DictValue* GetIfDict() const { return std::get_if<DictValue>(&data); }
  DictValue& GetDict() { return std::get<DictValue>(data); }
  const DictValue& GetDict() const { return std::get<DictValue>(data); }
  bool is_string() const { return std::holds_alternative<std::string>(data); }
  const std::string& GetString() const { return std::get<std::string>(data); }
  bool is_int() const { return std::holds_alternative<int>(data); }
  int GetInt() const { return std::get<int>(data); }
  bool operator==(const Value&) const = default;
};
void ListValue::Append(Value v) { push_back(std::move(v)); }
bool DictValue::operator==(const DictValue& other) const { return entries == other.entries; }
DictValue DictValue::Clone() const { return *this; }
void DictValue::Set(const std::string& k, Value v) { entries.insert_or_assign(k, std::move(v)); }
void DictValue::Remove(const std::string& k) { entries.erase(k); }
bool DictValue::contains(const std::string& k) const { return entries.contains(k); }
const Value* DictValue::Find(const std::string& k) const {
  return contains(k) ? &entries.at(k) : nullptr;
}
template<class T> const T* field(const DictValue& d, const std::string& k) {
  auto* v = d.Find(k);
  return v ? std::get_if<T>(&v->data) : nullptr;
}
const std::string* DictValue::FindString(const std::string& k) const { return field<std::string>(*this, k); }
const ListValue* DictValue::FindList(const std::string& k) const { return field<ListValue>(*this, k); }
const DictValue* DictValue::FindDict(const std::string& k) const { return field<DictValue>(*this, k); }
template<class T> std::optional<T> scalar(const DictValue& d, const std::string& k) {
  if (auto* v = field<T>(d, k)) return *v;
  return std::nullopt;
}
std::optional<int> DictValue::FindInt(const std::string& k) const { return scalar<int>(*this, k); }
std::optional<bool> DictValue::FindBool(const std::string& k) const { return scalar<bool>(*this, k); }
std::optional<double> DictValue::FindDouble(const std::string& k) const { return scalar<double>(*this, k); }

namespace test {
Value fromJson(const nlohmann::json& j) {
  if (j.is_string()) return j.get<std::string>();
  if (j.is_boolean()) return j.get<bool>();
  if (j.is_number_integer()) return j.get<int>();
  if (j.is_array()) {
    ListValue list;
    for (const auto& item : j) list.Append(fromJson(item));
    return list;
  }
  CHECK(j.is_object());
  DictValue d;
  for (const auto& [key, value] : j.items()) d.Set(key, fromJson(value));
  return d;
}
Value ParseJson(std::string text) {
  // Chromium's test reader accepts a trailing comma in an object.
  auto last = text.find_last_not_of(" \t\r\n}");
  if (last != std::string::npos && text[last] == ',') text.erase(last, 1);
  return fromJson(nlohmann::json::parse(text));
}
DictValue ParseJsonDict(std::string text) { return ParseJson(text).GetDict(); }
auto DictionaryHasValues(DictValue expected) {
  return testing::Truly([expected](const DictValue& actual) {
    for (auto& [key, value] : expected.entries)
      if (!actual.contains(key) || *actual.Find(key) != value) return false;
    return true;
  });
}
}  // namespace test
struct Uuid {
  static Uuid GenerateRandomV4() { return {}; }
  std::string AsLowercaseString() const { return "00000000-0000-4000-8000-000000000000"; }
};
struct Time {
  static constexpr std::chrono::microseconds fixture{1700000000123750};
  static Time Now() { return {}; }
  long long InMillisecondsSinceUnixEpoch() const {
    return std::chrono::duration_cast<std::chrono::milliseconds>(fixture).count();
  }
};
template<class T> T checked_cast(long long n) { return static_cast<T>(n); }
std::string ToLowerASCII(std::string s) {
  for (auto& c : s) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
  return s;
}
}  // namespace base

// Only the simple, already-valid ASCII URLs in these fixtures are in scope.
struct GURL {
  std::string text;
  explicit GURL(const std::string& s) {
    for (auto c : s) {
      if (c == '{') text += "%7B";
      else if (c == '}') text += "%7D";
      else text += c;
    }
    CHECK(text.find("://") != std::string::npos);
    if (text.find('/', text.find("://") + 3) == std::string::npos) text += '/';
  }
  bool is_valid() const { return !text.empty(); }
  bool SchemeIs(std::string scheme) const { return text.starts_with(scheme + "://"); }
  const std::string& spec() const { return text; }
  bool operator==(const GURL&) const = default;
};
namespace url {
constexpr char kHttpsScheme[] = "https", kHttpScheme[] = "http";
struct Origin {
  std::string text;
  static Origin Create(const GURL& url) { return {url.spec().substr(0, url.spec().find('/', url.spec().find("://") + 3))}; }
  std::string Serialize() const { return text; }
};
}
namespace net {
bool IsLocalhost(const GURL& u) {
  auto start = u.text.find("://") + 3;
  auto host = u.text.substr(start, u.text.find('/', start) - start);
  return host == "localhost" || host == "127.0.0.1";
}
}
namespace brave_wallet {
// The numeric chain identifiers in the pinned fixtures fit in 64 bits.
using uint256_t = uint64_t;
bool HexValueToUint256(const std::string& s, uint256_t* value) {
  if (!s.starts_with("0x")) return false;
  auto end = s.data() + s.size();
  auto r = std::from_chars(s.data() + 2, end, *value, 16);
  CHECK(r.ec != std::errc::result_out_of_range);
  return r.ec == std::errc{} && r.ptr == end;
}

namespace mojom {
struct NetworkInfo;
using NetworkInfoPtr = std::unique_ptr<NetworkInfo>;
struct NetworkInfo {
  std::string chain_id, chain_name;
  std::vector<std::string> block_explorer_urls, icon_urls;
  int active_rpc_endpoint_index = 0;
  std::vector<GURL> rpc_endpoints;
  std::string symbol, symbol_name;
  int decimals = 0;
  CoinType coin{};
  std::vector<KeyringId> supported_keyrings;
  NetworkInfoPtr Clone() const { return std::make_unique<NetworkInfo>(*this); }
  bool operator==(const NetworkInfo&) const = default;
  bool Equals(const NetworkInfo& other) const { return *this == other; }
};
struct BlockchainToken;
struct BlockchainTokenPtr {
  std::unique_ptr<BlockchainToken> token;
  BlockchainTokenPtr(std::nullptr_t);
  BlockchainTokenPtr(std::unique_ptr<BlockchainToken> p);
  explicit operator bool() const { return bool(token); }
  BlockchainToken* operator->() const { return token.get(); }
  bool operator==(const BlockchainTokenPtr& other) const;
};
struct BlockchainToken {
  std::string contract_address, name, logo;
  bool is_compressed{}, is_erc20{}, is_erc721{}, is_erc1155{};
  SPLTokenProgram spl_token_program{};
  bool is_nft{}, is_spam{};
  std::string symbol;
  int decimals{};
  bool visible = true;
  std::string token_id, coingecko_id, chain_id;
  CoinType coin{};
  ZCashTokenType zcash_token_type{};
  template<class... Args> static BlockchainTokenPtr New(Args... args) {
    return std::make_unique<BlockchainToken>(BlockchainToken{args...});
  }
  bool operator==(const BlockchainToken&) const = default;
};
BlockchainTokenPtr::BlockchainTokenPtr(std::nullptr_t) {}
BlockchainTokenPtr::BlockchainTokenPtr(std::unique_ptr<BlockchainToken> p) : token(std::move(p)) {}
bool BlockchainTokenPtr::operator==(const BlockchainTokenPtr& other) const {
  return token && other.token ? *token == *other.token : !token && !other.token;
}
}  // namespace mojom
}  // namespace brave_wallet
