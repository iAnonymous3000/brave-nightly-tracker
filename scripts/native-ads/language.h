// Minimal state supplied to Brave's DetectedLanguage and its upstream tests.
// No navigation, language inference, translation engine or network activity.
#pragma once

namespace language_detection { inline constexpr char kUnknownLanguageCode[] = "und"; }
namespace net {
struct NetworkChangeNotifier { enum class ConnectionType { CONNECTION_WIFI }; };
}
namespace translate {
struct LanguageState {
  std::string source, current;
  void SetSourceLanguage(std::string text) { source = std::move(text); }
  void SetCurrentLanguage(std::string text) { current = std::move(text); }
  const std::string& source_language() const { return source; }
};
struct TranslateManager {
  LanguageState state;
  LanguageState* GetLanguageState() { return &state; }
};
}
struct TranslateService {
  static inline bool initialized = false;
  static void InitializeForTesting(net::NetworkChangeNotifier::ConnectionType) {
    CHECK(!initialized);
    initialized = true;
  }
  static void ShutdownForTesting() {
    CHECK(initialized);
    initialized = false;
  }
};
namespace content { struct WebContents; }
struct ChromeTranslateClient {
  translate::TranslateManager manager;
  static void CreateForWebContents(content::WebContents* contents);
  static ChromeTranslateClient* FromWebContents(content::WebContents* contents);
  translate::TranslateManager* GetTranslateManager() { return &manager; }
  const translate::LanguageState& GetLanguageState() const { return manager.state; }
};
namespace content {
struct WebContents {
  std::unique_ptr<ChromeTranslateClient> client;
  std::optional<GURL> committed;
};
}
void ChromeTranslateClient::CreateForWebContents(content::WebContents* contents) {
  CHECK(TranslateService::initialized && !contents->client);
  contents->client = std::make_unique<ChromeTranslateClient>();
}
ChromeTranslateClient* ChromeTranslateClient::FromWebContents(content::WebContents* contents) {
  CHECK(!contents->client || contents->committed);
  return contents->client.get();
}
class ChromeRenderViewHostTestHarness : public testing::Test {
  content::WebContents contents_;
 protected:
  content::WebContents* web_contents() { return &contents_; }
  auto CreateTestWebContents() { return std::make_unique<content::WebContents>(); }
  void NavigateAndCommit(const GURL& url) { contents_.committed = url; }
};
