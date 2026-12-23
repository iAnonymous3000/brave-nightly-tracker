// Standard-library adapters for the reviewed public address fixtures.
#include <bit>
#include <utility>
#define CHECK_LE(a, b) CHECK((a) <= (b))

namespace base {
static_assert(std::endian::native == std::endian::little);
template<class T> using StrictNumeric = T;
template<class T, class U> T checked_cast(U value) {
  CHECK(std::in_range<T>(value));
  return static_cast<T>(value);
}
template<class T> span<const uint8_t> byte_span_from_ref(const T& value) {
  return {reinterpret_cast<const uint8_t*>(&value), sizeof(T)};
}
span<const uint8_t> as_byte_span(std::string_view bytes) {
  return {reinterpret_cast<const uint8_t*>(bytes.data()), bytes.size()};
}
span<const uint8_t> SpanToRustSlice(span<const uint8_t> bytes) { return bytes; }
template<size_t N>
bool operator!=(const std::array<uint8_t, N>& a, span<uint8_t> b) { return !std::ranges::equal(a, b); }
struct ok {
  template<class E> operator std::expected<void, E>() const { return {}; }
};
std::string NumberToString(int n) { return std::to_string(n); }
enum class CompareCase { INSENSITIVE_ASCII };
bool StartsWith(std::string_view text, std::string_view prefix, CompareCase) {
  return ToLowerASCII(std::string(text)).starts_with(prefix);
}
std::string ToUpperASCII(std::string value) {
  for (char& c : value) if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
  return value;
}

template<class T> class SpanReader {
  span<T> rest;
  template<class U> std::optional<U> little() {
    auto bytes = Read(sizeof(U));
    if (!bytes) return std::nullopt;
    U value;
    std::memcpy(&value, bytes->data(), sizeof(U));
    return value;
  }
 public:
  explicit SpanReader(span<T> bytes) : rest(bytes) {}
  size_t remaining() const { return rest.size(); }
  std::optional<span<T>> Read(size_t count) {
    if (count > remaining()) return std::nullopt;
    span<T> head(rest.first(count));
    rest = rest.subspan(count);
    return head;
  }
  auto ReadU8LittleEndian() { return little<uint8_t>(); }
  auto ReadU16LittleEndian() { return little<uint16_t>(); }
  auto ReadU32LittleEndian() { return little<uint32_t>(); }
};
}  // namespace base

extern "C" {
bool orchard_format(const uint8_t*, size_t);
size_t address_encode(const uint8_t*, size_t, const char*, size_t, char*, size_t);
size_t address_decode(const char*, size_t, char*, size_t*, uint8_t*, size_t);
void jumble_checksum(const uint8_t*, size_t, const uint8_t*, uint8_t*, size_t);
}

namespace brave_wallet {
bool validate_orchard_receiver(base::span<const uint8_t> input) {
  return orchard_format(input.data(), input.size());
}
constexpr size_t kBlake2bPersonalizerLength = 16;
constexpr size_t kBlake2bMaxLength = 64;
void Blake2bHash(std::initializer_list<base::span<const uint8_t>> input, std::span<uint8_t> output,
                 const std::array<uint8_t, 16>& personal) {
  CHECK(input.size() == 1 && !input.begin()->empty() && output.size() > 0 && output.size() <= 64);
  jumble_checksum(input.begin()->data(), input.begin()->size(), personal.data(), output.data(), output.size());
}
template<size_t N>
auto Blake2bHash(std::initializer_list<base::span<const uint8_t>> input, const std::array<uint8_t, 16>& personal) {
  std::array<uint8_t, N> digest;
  Blake2bHash(input, digest, personal);
  return digest;
}
namespace bech32 {
enum class Encoding { kBech32m };
struct DecodeResult {
  Encoding encoding = Encoding::kBech32m;
  std::string hrp;
  std::vector<uint8_t> data;
};
std::optional<DecodeResult> Decode(std::string_view text) {
  if (text.empty()) return std::nullopt;
  DecodeResult result;
  size_t prefix_size = text.size();
  result.hrp.resize(prefix_size);
  result.data.resize(text.size());
  size_t size = address_decode(text.data(), text.size(), result.hrp.data(), &prefix_size,
                               result.data.data(), result.data.size());
  if (!size) return std::nullopt;
  result.hrp.resize(prefix_size);
  result.data.resize(size);
  return result;
}
std::string Encode(base::span<const uint8_t> input, std::string_view prefix, Encoding) {
  CHECK(!input.empty() && !prefix.empty());
  std::string text(2 * input.size() + prefix.size() + 7, '\0');
  text.resize(address_encode(input.data(), input.size(), prefix.data(), prefix.size(), text.data(), text.size()));
  return text;
}
}  // namespace bech32
}  // namespace brave_wallet
