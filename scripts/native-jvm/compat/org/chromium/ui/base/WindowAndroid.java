package org.chromium.ui.base;

public abstract class WindowAndroid {
    public interface KeyboardShortcutsDelegate { boolean handleKeyboardEvent(android.view.KeyEvent event); }
    public abstract org.chromium.ui.display.DisplayAndroid getDisplay();
    public abstract org.chromium.ui.modaldialog.ModalDialogManager getModalDialogManager();
    public abstract Object getIntentRequestTracker();
    public abstract org.chromium.base.UnownedUserDataHost getUnownedUserDataHost();
}
