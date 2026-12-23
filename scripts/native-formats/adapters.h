// Compatibility layer for the pinned, public format fixtures only.
#include <algorithm>
#include <array>
#include <cassert>
#include <charconv>
#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <expected>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include <gtest/gtest.h>
#include <nlohmann/json.hpp>
#include <openssl/evp.h>

#define CHECK(x) do { if (!(x)) std::abort(); } while (false)
#define DCHECK(x) CHECK(x)
#define DCHECK_EQ(x, y) CHECK((x) == (y))

namespace base {
using std::expected;
using std::unexpected;
template<class T> using flat_set = std::set<T>;

template<class T, size_t N = std::dynamic_extent>
class span : public std::span<T, N> {
 public:
  using std::span<T, N>::span;
  span(std::span<T, N> input) : std::span<T, N>(input) {}
  auto split_at(size_t i) const {
    CHECK(i <= this->size());
    return std::pair<span<T>, span<T>>{this->first(i), this->subspan(i)};
  }
  void copy_from(std::span<const uint8_t> src) {
    CHECK(src.size() == this->size());
    std::ranges::copy(src, this->begin());
  }
};
template<class T, size_t N> span(std::array<T, N>&) -> span<T, N>;
template<class T, size_t N> span(const std::array<T, N>&) -> span<const T, N>;
template<class T> span(std::vector<T>&) -> span<T>;

template<size_t N>
span<const uint8_t> byte_span_from_cstring(const char (&s)[N]) {
  return {reinterpret_cast<const uint8_t*>(s), N - 1};
}
std::vector<uint8_t> ToVector(span<const uint8_t> bytes) {
  return {bytes.begin(), bytes.end()};
}
void Extend(std::vector<uint8_t>& out, std::span<const uint8_t> bytes) {
  out.insert(out.end(), bytes.begin(), bytes.end());
}
class SpanWriter {
  std::span<uint8_t> out;
 public:
  explicit SpanWriter(std::span<uint8_t> bytes) : out(bytes) {}
  size_t remaining() const { return out.size(); }
  void Write(std::span<const uint8_t> bytes) {
    CHECK(remaining() >= bytes.size());
    std::ranges::copy(bytes, out.begin());
    out = out.subspan(bytes.size());
  }
  void WriteU8BigEndian(uint8_t byte) { Write({&byte, 1}); }
};

bool IsHexDigit(unsigned char c) { return std::isxdigit(c); }
bool HexStringToSpan(std::string_view hex, std::span<uint8_t> bytes) {
  if (hex.size() != bytes.size() * 2) return false;
  for (auto& byte : bytes) {
    auto result = std::from_chars(hex.data(), hex.data() + 2, byte, 16);
    if (result.ec != std::errc{} || result.ptr != hex.data() + 2) return false;
    hex.remove_prefix(2);
  }
  return true;
}
bool HexStringToBytes(std::string_view hex, std::vector<uint8_t>* out) {
  out->resize(hex.size() / 2);
  return HexStringToSpan(hex, *out);
}
std::string ToLowerASCII(std::string value) {
  for (char& c : value) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
  return value;
}
std::string ReplaceStringPlaceholders(std::string input, std::initializer_list<std::string> values, std::nullptr_t) {
  int i = 0;
  for (const auto& value : values) input.replace(input.find("$" + std::to_string(++i)), 2, value);
  return input;
}

struct Value {
  using Dict = std::map<std::string, Value>;
  using List = std::vector<Value>;
  std::optional<std::string> text;
  std::optional<Dict> dict;
  std::optional<List> list;

  explicit Value(const nlohmann::json& item) {
    if (item.is_string()) text = item.get<std::string>();
    if (item.is_object()) {
      dict.emplace();
      for (auto& [key, value] : item.items()) dict->emplace(key, Value(value));
    }
    if (item.is_array()) {
      list.emplace();
      for (auto& value : item) list->emplace_back(value);
    }
  }
  bool is_string() const { return text.has_value(); }
  const std::string& GetString() const { return text.value(); }
  const Dict* GetIfDict() const { return dict ? &*dict : nullptr; }
  const List* GetIfList() const { return list ? &*list : nullptr; }
};
enum class JSONParserOptions { JSON_PARSE_RFC };
struct JSONReader {
  static std::optional<Value> Read(std::string_view input, JSONParserOptions) {
    auto value = nlohmann::json::parse(input, nullptr, false);
    if (value.is_discarded()) return std::nullopt;
    return Value(value);
  }
};
namespace test { struct TaskEnvironment {}; }
}  // namespace base

namespace absl {
std::string StrFormat(std::string input, const std::string& value) {
  return input.replace(input.find("%s"), 2, value);
}
}

template<class T> struct Span : std::span<T> {
  using std::span<T>::span;
  Span(std::span<T> view) : std::span<T>(view) {}
};
template<class T> Span(std::vector<T>&) -> Span<T>;
bool IsSpace(unsigned char c) { return std::isspace(c); }
bool ContainsNoNUL(const std::string& s) { return s.find('\0') == std::string::npos; }
bool operator!=(std::span<uint8_t> a, std::span<uint8_t> b) { return !std::ranges::equal(a, b); }

// The corresponding Chromium and Bitcoin Core checksum interfaces. No keys.
template<size_t N>
std::array<uint8_t, N> digest(const EVP_MD* algorithm, std::span<const uint8_t> input) {
  std::array<uint8_t, N> output;
  unsigned int length = 0;
  CHECK(EVP_MD_size(algorithm) == N);
  CHECK(EVP_Digest(input.data(), input.size(), output.data(), &length, algorithm, nullptr) == 1);
  CHECK(length == N);
  return output;
}
using uint256 = std::array<uint8_t, 32>;
namespace crypto::hash {
uint256 Sha256(std::span<const uint8_t> bytes) { return digest<32>(EVP_sha256(), bytes); }
}
uint256 Hash(std::span<const uint8_t> bytes) {
  return crypto::hash::Sha256(crypto::hash::Sha256(bytes));
}
namespace brave_wallet {
using SHA256HashArray = uint256;
template<size_t N>
auto Blake2bHash(std::initializer_list<base::span<const uint8_t>> parts) {
  static_assert(N == 64);
  std::vector<uint8_t> bytes;
  for (auto part : parts) base::Extend(bytes, part);
  return digest<N>(EVP_blake2b512(), bytes);
}
class PolkadotDappUtilsUnitTest : public testing::Test {};
}
