package org.chromium.chrome.browser.contextmenu;

import org.chromium.ui.modelutil.PropertyModel;
import org.chromium.ui.modelutil.PropertyModel.Key;
import android.view.View.OnClickListener;

class ContextMenuCoordinator {
    static class ContextMenuItemType {
        static final int HEADER = 2;
        static final int CONTEXT_MENU_ITEM_WITH_ICON_BUTTON = 3;
    }
}
abstract class ContextMenuHeaderCoordinator { abstract PropertyModel getModel(); }
class ContextMenuItemWithIconButtonProperties {
    static final Key<OnClickListener> END_BUTTON_CLICK_LISTENER = new Key<>();
    static final Key<Integer> END_BUTTON_MENU_ID = new Key<>();
}
