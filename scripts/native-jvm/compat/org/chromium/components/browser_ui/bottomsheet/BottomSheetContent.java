package org.chromium.components.browser_ui.bottomsheet;

public interface BottomSheetContent {
    class HeightMode { public static final float DISABLED = -1, WRAP_CONTENT = -2; }
    android.view.View getContentView();
    android.view.View getToolbarView();
    int getVerticalScrollOffset();
    void destroy();
    default boolean canDragSheet(android.view.MotionEvent event) { throw new UnsupportedOperationException(); }
    BottomSheetType getSheetType();
    boolean swipeToDismissEnabled();
    float getHalfHeightRatio();
    float getFullHeightRatio();
    int getSheetBackgroundColorOverride();
    boolean showHandlebar();
    boolean coversBottomControls();
    int getSheetHalfHeightAccessibilityStringId();
    int getSheetFullHeightAccessibilityStringId();
    int getSheetClosedAccessibilityStringId();
}
