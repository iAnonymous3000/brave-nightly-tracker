package org.chromium.base;

/** Values from Chromium base/android/child_process_binding_types.h. */
public @interface ChildBindingState {
    int UNBOUND = 0, WAIVED = 1, NOT_PERCEPTIBLE = 2, VISIBLE = 3, STRONG = 4;
}
