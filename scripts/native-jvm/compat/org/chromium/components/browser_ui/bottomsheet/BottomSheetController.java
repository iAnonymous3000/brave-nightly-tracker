package org.chromium.components.browser_ui.bottomsheet;

public interface BottomSheetController {
    int getMaxSheetWidth();
    int getMaxSheetHeight();
    BottomSheetContent getCurrentSheetContent();
    boolean requestShowContent(BottomSheetContent content, boolean animate);
    void hideContent(BottomSheetContent content, boolean animate);
}
