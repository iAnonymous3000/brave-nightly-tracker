package org.chromium.components.image_fetcher;

public interface ImageFetcher {
    String OMNIBOX_UMA_CLIENT_NAME = "Omnibox";
    class Params {
        public static Params create(Object... args) { throw new UnsupportedOperationException(); }
    }
    void fetchImage(Params params, org.chromium.base.Callback<android.graphics.Bitmap> callback);
    void destroy();
}
