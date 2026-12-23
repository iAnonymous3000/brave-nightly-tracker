package androidx.pdf.content;

public record PdfPageTextContent(java.util.List<?> bounds, String text) {
    public String getText() { return text; }
}
