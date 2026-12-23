package org.chromium.chrome.browser.notifications;

import org.chromium.components.url_formatter.UrlFormatterJni;

// Only the data flow exercised by the release tests. No notification is posted.
public class NotificationPlatformBridge {
    public static class NotificationIdentifyingAttributes {
        final String origin, profileId;
        final int notificationType;
        public NotificationIdentifyingAttributes(String id, int type, String origin, String scope,
                                                String profile, boolean incognito, String webApk, String channel) {
            this.origin = origin;
            notificationType = type;
            profileId = profile;
        }
    }
    static NotificationBuilderBase prepareNotificationBuilder(NotificationIdentifyingAttributes attrs, Object... rest) {
        BraveNotificationBuilder result = new BraveNotificationBuilder();
        result.setOrigin(UrlFormatterJni.get().formatStringUrlForSecurityDisplay(attrs.origin, 0));
        return result;
    }
    static boolean dispatchNotificationEvent(android.content.Intent intent) {
        throw new UnsupportedOperationException();
    }
}
class NotificationBuilderBase {
    CharSequence mOrigin;
    void setOrigin(String label) { mOrigin = label; }
}
class BraveNotificationBuilder extends NotificationBuilderBase {
    void setIsBraveNotification(boolean value) {}
}
class ActionInfo {}
@interface NotificationType { int WEB_PERSISTENT = 1, BRAVE_ADS = 2; }
class NotificationConstants {
    static final String EXTRA_NOTIFICATION_TYPE = "type", ACTION_CLICK_NOTIFICATION = "click";
}
