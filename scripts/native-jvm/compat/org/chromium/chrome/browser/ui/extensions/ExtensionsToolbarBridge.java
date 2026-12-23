package org.chromium.chrome.browser.ui.extensions;

import org.chromium.content_public.browser.WebContents;

/** Compile-time boundary. Only the upstream test's Mockito bridge is supported. */
public class ExtensionsToolbarBridge {
    public interface ActionListDelegate {
        void triggerPopup(String action, ExtensionActionPopupContents contents, boolean inspect);
        void showContextMenu(String action);
        boolean hasPoppedOutAction();
        void hideActivePopup();
        boolean hasActivePopup();
    }
    public interface MenuDelegate { void closeExtensionsMenuIfOpen(); }
    public interface Observer {
        void onActionsInitialized();
        void onActionAdded(String action);
        void onActionRemoved(String action);
        void onActionUpdated(String action);
    }
    public ExtensionsToolbarBridge(Object... args) { throw new UnsupportedOperationException(); }
    public void addObserver(Observer observer) { throw new UnsupportedOperationException(); }
    public void removeObserver(Observer observer) { throw new UnsupportedOperationException(); }
    public void setActionListDelegate(ActionListDelegate delegate) { throw new UnsupportedOperationException(); }
    public void setMenuDelegate(MenuDelegate delegate) { throw new UnsupportedOperationException(); }
    public String[] getAllActionIds() { throw new UnsupportedOperationException(); }
    public String[] getPinnedActionIds() { throw new UnsupportedOperationException(); }
    public ExtensionAction getAction(String id, WebContents contents) { throw new UnsupportedOperationException(); }
    public android.graphics.Bitmap getIcon(String id, WebContents contents, int w, int h, float scale) {
        throw new UnsupportedOperationException();
    }
    public void executeUserAction(String id, int source) { throw new UnsupportedOperationException(); }
    public void destroy() { throw new UnsupportedOperationException(); }
}
