package androidx.pdf;

import java.util.List;
import androidx.pdf.content.PdfPageTextContent;

public interface PdfDocument extends java.io.Closeable {
    int getPageCount();
    Object getPageContent(int n, kotlin.coroutines.Continuation<? super PdfPageContent> continuation);
    record PdfPageContent(List<PdfPageTextContent> text, List<?> images) {
        public List<PdfPageTextContent> getTextContents() { return text; }
    }
}
