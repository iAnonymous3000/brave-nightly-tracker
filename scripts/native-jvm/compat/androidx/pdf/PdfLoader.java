package androidx.pdf;

public interface PdfLoader {
    Object openDocument(android.net.Uri uri, String password, kotlin.coroutines.Continuation<? super PdfDocument> continuation);
}
