package org.chromium.ui.listmenu;

import org.chromium.ui.modelutil.PropertyModel.Key;
import android.view.View.OnClickListener;

public final class ListMenuItemProperties {
    public static final Key<OnClickListener> CLICK_LISTENER = new Key<>();
    public static final Key<Integer> MENU_ITEM_ID = new Key<>();
    public static final Key<Boolean> ENABLED = new Key<>();
    public static final Key<String> TITLE = new Key<>();
    public static final Key<?>[] ALL_KEYS = {CLICK_LISTENER, MENU_ITEM_ID, ENABLED, TITLE};
}
