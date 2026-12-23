package org.chromium.chrome.browser.ui.messages.snackbar;

import org.chromium.ui.base.WindowAndroid;

public class SnackbarManagerProvider {
    public static void attach(WindowAndroid window, SnackbarManager manager) {
        window.getUnownedUserDataHost().put(SnackbarManager.class, manager);
    }
    public static SnackbarManager from(WindowAndroid window) {
        return (SnackbarManager) window.getUnownedUserDataHost().get(SnackbarManager.class);
    }
}
