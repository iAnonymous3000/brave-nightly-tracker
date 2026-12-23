#pragma once
namespace ai_chat {
struct PdfTextExtractorListenerlessPdfHostTest : testing::Test {
  struct Future {
    std::optional<std::optional<std::string>> value;
    bool IsReady() const { return value.has_value(); }
    bool Wait() {
      auto* runner = base::SequencedTaskRunner::GetCurrentDefault();
      while (!IsReady() && !runner->pending.empty()) runner->Next();
      return IsReady();
    }
    auto Get() { return value.value(); }
  } future_;
  pdf::PDFDocumentHelper pdf_host_;
  content::MockRenderProcessHost frame;
  std::unique_ptr<FileTextExtractorBase> extractor_ = std::make_unique<PdfTextExtractor>();
  auto* main_frame() { return &frame; }
  void SetUp() override {
    auto& pending = base::SequencedTaskRunner::GetCurrentDefault()->pending;
    ASSERT_TRUE(pending.empty());
    extractor_->web_contents_ = std::make_unique<content::WebContents>(content::WebContents{&pdf_host_});
    extractor_->callback_ = [this](std::optional<std::string> result) {
      CHECK(!pdf_host_.notifying && !future_.IsReady());
      future_.value.emplace(std::move(result));
    };
    frame.on_exit = [this] { extractor_->PrimaryMainFrameRenderProcessGone(1); };
  }
  void SimulateDidFinishLoad() { extractor_->DidFinishLoad(nullptr, GURL()); }
  void TearDown() override {
    auto& pending = base::SequencedTaskRunner::GetCurrentDefault()->pending;
    EXPECT_EQ(pdf_host_.notifications, 1u);
    EXPECT_EQ(pdf_host_.reads, frame.exited ? 0u : 1u);
    EXPECT_TRUE(pending.empty());
    pending.clear();
  }
};
}
