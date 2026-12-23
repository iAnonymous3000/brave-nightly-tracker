package org.chromium.chrome.browser.ui.extensions;

public record ExtensionAction(String id, String name, String title, String text, HoverCardState state) {
    public String getName() { return name; }
    public record HoverCardState(int access, String title, String text, int policy, String label) {}
}
