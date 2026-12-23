package org.chromium.ui.base;

public class ActivityWindowAndroid extends WindowAndroid {
    public ActivityWindowAndroid(Object... args) {}
    public org.chromium.ui.display.DisplayAndroid getDisplay() { throw new UnsupportedOperationException(); }
    public org.chromium.ui.modaldialog.ModalDialogManager getModalDialogManager() { throw new UnsupportedOperationException(); }
    public Object getIntentRequestTracker() { throw new UnsupportedOperationException(); }
    public org.chromium.base.UnownedUserDataHost getUnownedUserDataHost() { throw new UnsupportedOperationException(); }
    public void destroy() {}
}
