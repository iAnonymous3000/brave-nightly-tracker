// Minimal WebNode interface. The tree, CSS queries, attributes and text
// come from the DOM parser. Every extraction decision lives in Brave code.
#pragma once
#include <cstdio>
#include <codecvt>
#include <locale>
#include <gmock/gmock.h>
#include "base.h"

namespace base {
inline constexpr int TRIM_ALL = 0;
inline std::u16string UTF8ToUTF16(const std::string& text) {
  return std::wstring_convert<std::codecvt_utf8_utf16<char16_t>, char16_t>().from_bytes(text);
}
inline void TrimWhitespace(std::u16string text, int, std::u16string* output) {
  constexpr auto spaces = u" \t\n\r\v\f\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";
  auto start = text.find_first_not_of(spaces);
  *output = start == text.npos ? u"" : text.substr(start, text.find_last_not_of(spaces) - start + 1);
}
inline std::string_view TruncateUTF8ToByteSize(std::string_view text, size_t length) {
  if (length >= text.size()) return text;
  while (length && (static_cast<unsigned char>(text[length]) & 0xc0) == 0x80) --length;
  return text.substr(0, length);
}
inline bool EqualsCaseInsensitiveASCII(std::string_view a, std::string_view b) {
  return std::ranges::equal(a, b, [](unsigned char x, unsigned char y) {
    return std::tolower(x) == std::tolower(y);
  });
}
}  // namespace base

namespace blink {
using Json = nlohmann::json;
inline Json request(std::string action, std::string value = {}, int id = -1) {
  static auto* out = fdopen(3, "w");
  const Json msg = {{"action", action}, {"value", value}, {"id", id}};
  CHECK(out && std::fprintf(out, "%s\n", msg.dump().c_str()) > 0 && std::fflush(out) == 0);
  std::string reply;
  CHECK(std::getline(std::cin, reply));
  return Json::parse(reply);
}
struct WebString {
  Json value;
  static WebString FromUtf8(const std::string& s) { return {s}; }
  std::string Utf8() const { return IsNull() ? "" : value.get<std::string>(); }
  bool IsNull() const { return value.is_null(); }
  bool IsEmpty() const { return Utf8().empty(); }
};
struct WebNode {
  int id = -1;
  static inline Json document;
  auto operator<=>(const WebNode&) const = default;
  explicit operator bool() const { return !IsNull(); }
  bool IsNull() const { return id == -1; }
  void Reset() { id = -1; }
  const Json& attr(const char* key) const { return document.at("nodes").at(id).at(key); }
  bool IsElementNode() const { return attr("type") == 1; }
  bool IsTextNode() const { return attr("type") == 3; }
  WebNode FirstChild() const { return {attr("first").get<int>()}; }
  WebNode NextSibling() const { return {attr("next").get<int>()}; }
  WebNode ParentNode() const { return {attr("parent").get<int>()}; }
  WebNode GetDocument() const { return {0}; }
  WebNode DocumentElement() const { return {document.at("root").get<int>()}; }
  template<class T> T To() const { return T{id}; }
  bool HasHTMLTagName(const char* tag) const { return attr("tag") == tag; }
  WebString NodeValue() const { return {attr("value")}; }
  WebString TextContent() const { return {request("text", "", id)}; }
  WebString GetAttribute(WebString key) const { return {request("attribute", key.Utf8(), id)}; }
  std::vector<WebNode> QuerySelectorAll(WebString selector) const {
    std::vector<WebNode> result;
    for (int i : request("query", selector.Utf8()).get<std::vector<int>>()) result.push_back({i});
    return result;
  }
};
using WebElement = WebNode;
using WebDocument = WebNode;
}  // namespace blink

namespace brave_ads {
namespace mojom {
struct OrderSelectorInfo {
  static auto New() { return std::make_unique<OrderSelectorInfo>(); }
  std::string selector;
  std::optional<std::string> attribute_name, pattern, validation_pattern;
};
using OrderSelectorInfoPtr = std::unique_ptr<OrderSelectorInfo>;
struct OrderPatternsInfo {
  static auto New() { return std::make_unique<OrderPatternsInfo>(); }
  std::vector<OrderSelectorInfoPtr> id_selectors, value_selectors;
  std::vector<std::string> id_regexes, value_keyword_regexes;
  uint32_t id_max_combined_text_length_to_search = 0;
  uint32_t id_number_of_descendant_levels_to_search = 0;
  uint32_t number_of_ancestor_levels_to_search = 0;
  std::optional<std::string> id_validation_pattern;
  base::flat_map<std::string, std::string> value_currency_regexes;
};
using OrderPatternsInfoPtr = std::unique_ptr<OrderPatternsInfo>;
struct ExtractedOrderInfo {
  static auto New() { return std::make_unique<ExtractedOrderInfo>(); }
  std::optional<std::string> id, value, currency;
};
using ExtractedOrderInfoPtr = std::unique_ptr<ExtractedOrderInfo>;
}  // namespace mojom
struct OrderExtractor {
  struct Result {
    mojom::ExtractedOrderInfoPtr& destination;
    void Run(mojom::ExtractedOrderInfoPtr value) { destination = std::move(value); }
  };
  using ExtractOrderCallback = Result;
  OrderExtractor* render_frame() { return this; }
  OrderExtractor* GetWebFrame() { return this; }
  blink::WebDocument GetDocument() { return {0}; }
  void ExtractOrder(mojom::OrderPatternsInfoPtr patterns, ExtractOrderCallback callback);
};
struct DomFixture : ::testing::Test {
  void LoadHTML(std::string html) {
    blink::WebNode::document = blink::request("load", std::move(html));
  }
  mojom::ExtractedOrderInfoPtr ExtractOrder(mojom::OrderPatternsInfoPtr patterns) {
    mojom::ExtractedOrderInfoPtr result;
    OrderExtractor().ExtractOrder(std::move(patterns), {result});
    return result;
  }
};
bool IsAriaHiddenElement(const blink::WebElement&);
std::optional<std::string> MaybeExtractConcatenatedGroups(std::string_view, const re2::RE2&);
std::optional<std::string> MaybeExtractBareNumber(const std::string&);
std::optional<std::string> MaybeMatchCurrency(const std::string&, const base::flat_map<std::string, std::string>&);
}  // namespace brave_ads
