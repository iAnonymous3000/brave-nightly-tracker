// Inert data adapters for the three pinned tests. No socket or browser APIs.
#pragma once
#include <gtest/gtest.h>
#include <algorithm>
#include <array>
#include <cstdint>
#include <fnmatch.h>
#include <initializer_list>
#include <map>
#include <memory>
#include <optional>
#include <queue>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#define CHECK(value) do { if (!(value)) throw std::logic_error(#value); } while (false)
#define DCHECK(value) CHECK(value)
#define FROM_HERE base::Location{}

namespace base {
struct Location { std::string ToString() const { return "in-memory fixture"; } };
std::string StrCat(std::initializer_list<std::string_view> values) {
  std::string out;
  for (auto v : values) out += v;
  return out;
}
std::string NumberToString(auto n) { return std::to_string(n); }
bool MatchPattern(const std::string& path, const std::string& pattern) {
  return fnmatch(pattern.c_str(), path.c_str(), 0) == 0;
}
}

namespace url {
constexpr char kStandardSchemeSeparator[] = "://";
constexpr char kHttpsScheme[] = "https";
constexpr char kHttpScheme[] = "http";
}

// Only the simple absolute ASCII fixture URLs, without ports or escapes.
class GURL {
  std::string text_, scheme_, host_, path_;
 public:
  GURL() = default;
  explicit GURL(std::string text) : text_(std::move(text)) {
    const size_t end = text_.find("://");
    if (end == std::string::npos) return;
    scheme_ = text_.substr(0, end);
    const size_t slash = text_.find('/', end + 3);
    host_ = text_.substr(end + 3, slash - end - 3);
    path_ = slash == std::string::npos ? "/" : text_.substr(slash);
  }
  bool operator==(const GURL&) const = default;
  bool is_valid() const { return !scheme_.empty() && !host_.empty(); }
  bool SchemeIs(const char* scheme) const { return scheme_ == scheme; }
  const auto& scheme() const { return scheme_; }
  const auto& host() const { return host_; }
  const auto& GetHost() const { return host_; }
  const auto& path() const { return path_; }
  const auto& spec() const { return text_; }
  const auto& possibly_invalid_spec() const { return text_; }
};
