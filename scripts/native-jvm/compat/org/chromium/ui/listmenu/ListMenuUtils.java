package org.chromium.ui.listmenu;

import static org.chromium.ui.listmenu.ListMenuItemProperties.CLICK_LISTENER;
import org.chromium.ui.hierarchicalmenu.HierarchicalMenuController;
import org.chromium.ui.modelutil.MVCListAdapter.ListItem;

public final class ListMenuUtils {
    public static HierarchicalMenuController createHierarchicalMenuController(android.app.Activity activity) {
        return new HierarchicalMenuController();
    }

    public static boolean hasClickListener(ListItem item) {
        return item.model != null && item.model.containsKey(CLICK_LISTENER) && item.model.get(CLICK_LISTENER) != null;
    }
}
