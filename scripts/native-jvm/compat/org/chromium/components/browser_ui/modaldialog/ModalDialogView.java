package org.chromium.components.browser_ui.modaldialog;

// Compile-only declarations for the three explicitly excluded inflation tests.
abstract class ModalDialogView extends android.widget.FrameLayout {
    ModalDialogView(android.content.Context context) {
        super(context);
        throw new UnsupportedOperationException("No Chromium layout");
    }
}
class ModalDialogViewBinder {}
class R {
    static class style { static final int ThemeOverlay_BrowserUI_ModalDialog_TextPrimaryButton = 0; }
    static class layout { static final int modal_dialog_view = 0; }
    static class id { static final int positive_button = 0; }
}
