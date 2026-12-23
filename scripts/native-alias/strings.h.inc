#include <algorithm>
#include <span>
#include <string>
#include <string_view>
#include <gtest/gtest.h>

#define FILE_PATH_USES_DRIVE_LETTERS
#define FILE_PATH_USES_WIN_SEPARATORS
#define FILE_PATH_LITERAL(s) L##s
#define LIFETIME_BOUND
#define DCHECK_EQ(x,y) EXPECT_EQ(x,y)
#define UNSAFE_TODO(x) (x)
namespace base {
using std::span;
bool IsAsciiAlpha(wchar_t ch) {
  return (ch >= L'A' && ch <= L'Z') || (ch >= L'a' && ch <= L'z');
}
// The two fixtures have at most one dot per filename. Fail if the
// unsupported double-extension comparison path is ever reached.
bool EqualsCaseInsensitiveASCII(const std::wstring&, const char*) {
  ADD_FAILURE() << "Unexpected double-extension handling";
  return false;
}
