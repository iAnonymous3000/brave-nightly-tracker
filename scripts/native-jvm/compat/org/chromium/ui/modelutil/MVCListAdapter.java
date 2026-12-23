package org.chromium.ui.modelutil;

public final class MVCListAdapter {
    public static class ListItem {
        public final int type;
        public final PropertyModel model;
        public ListItem(int type, PropertyModel model) { this.type = type; this.model = model; }
    }
    public static class ModelList extends java.util.ArrayList<ListItem> {}
}
