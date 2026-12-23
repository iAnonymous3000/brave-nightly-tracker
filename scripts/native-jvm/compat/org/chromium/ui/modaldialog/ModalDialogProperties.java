package org.chromium.ui.modaldialog;

import org.chromium.ui.modelutil.PropertyModel;
import org.chromium.ui.modelutil.PropertyModel.Key;

public final class ModalDialogProperties {
    public interface Controller {
        void onClick(PropertyModel model, int type);
        void onDismiss(PropertyModel model, int cause);
    }
    public static final Key<Controller> CONTROLLER = new Key<>();
    public static final Key<String> POSITIVE_BUTTON_TEXT = new Key<>();
    public static final Key<Boolean> FILTER_TOUCH_FOR_SECURITY = new Key<>();
    public static final Key<Runnable> TOUCH_FILTERED_CALLBACK = new Key<>();
    public static final Key<?>[] ALL_KEYS = {CONTROLLER, POSITIVE_BUTTON_TEXT, FILTER_TOUCH_FOR_SECURITY, TOUCH_FILTERED_CALLBACK};
}
