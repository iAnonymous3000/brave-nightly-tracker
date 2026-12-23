package org.chromium.ui.hierarchicalmenu;

import org.chromium.ui.modelutil.MVCListAdapter.ModelList;
import org.chromium.ui.listmenu.ListItemType;

/** Only the flat list fixture is supported. */
public class HierarchicalMenuController {
    public void setupCallbacks(ModelList header, ModelList items, Runnable dismiss) {
        if (header != null || items.stream().anyMatch(i -> i.type != ListItemType.MENU_ITEM)) {
            throw new UnsupportedOperationException("Submenu navigation requires Chromium UI");
        }
    }
}
