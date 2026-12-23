package org.chromium.components.embedder_support.view;

public class ContentView extends android.widget.FrameLayout {
    ContentView(android.content.Context context) { super(context); }
    public static ContentView createContentView(android.app.Activity activity,
            org.chromium.content_public.browser.WebContents contents) {
        if (!contents.isDestroyed()) throw new IllegalStateException("Live renderer unsupported");
        return new ContentView(activity);
    }
}
