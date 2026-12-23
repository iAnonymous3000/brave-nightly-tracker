package org.chromium.ui.display;

public class DisplayUtil {
    public static int dpToPx(DisplayAndroid display, int n) { return Math.round(display.getDipScale() * n); }
    public static int pxToDp(DisplayAndroid display, int n) { return Math.round(n / display.getDipScale()); }
}
