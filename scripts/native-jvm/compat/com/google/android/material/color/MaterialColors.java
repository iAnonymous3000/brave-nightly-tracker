package com.google.android.material.color;

public class MaterialColors {
    public static int getColor(android.view.View view, int attr) {
        var color = new android.util.TypedValue();
        if (!view.getContext().getTheme().resolveAttribute(attr, color, true)) {
            throw new IllegalArgumentException("Unknown theme color");
        }
        return color.data;
    }
}
