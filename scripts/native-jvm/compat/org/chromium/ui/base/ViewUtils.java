package org.chromium.ui.base;

public final class ViewUtils {
    public static int dpToPx(android.content.Context context, int dp) {
        return Math.round(dp * context.getResources().getDisplayMetrics().density);
    }
}
