package org.chromium.brave.browser.extensions;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.graphics.Rect;
import android.view.View;
import android.view.Window;
import android.widget.FrameLayout;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.chromium.content_public.browser.WebContents;

/** Synthetic geometry in pixels. Observe only the dp bounds requested of native code. */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "xhdpi")
public class PanelProbe {
    @Test public void SidePanelSizing() {
        try (var controller = Robolectric.buildActivity(Activity.class).setup()) {
            Activity host = controller.get();
            FrameLayout root = new FrameLayout(host);
            host.setContentView(root);
            Rect frame = new Rect(30, 0, 1230, 1800);
            View decor = new View(host) {
                @Override public void getWindowVisibleDisplayFrame(Rect out) { out.set(frame); }
            };
            // Activity and panel have independent layout observers, as they do for a popup.
            Activity anchor = mock(Activity.class);
            Window window = mock(Window.class);
            when(anchor.getWindow()).thenReturn(window);
            when(window.getDecorView()).thenReturn(decor);
            View content = new View(host) {
                @Override public void getLocationOnScreen(int[] out) { out[0] = 0; out[1] = 200; }
            };
            assertEquals(2f, content.getResources().getDisplayMetrics().density, 0f);
            WebContents page = mock(WebContents.class);
            List<String> sizes = new ArrayList<>();
            BraveExtensionPopupBoundsJni.setInstanceForTesting(new BraveExtensionPopupBounds.Natives() {
                @Override public boolean isSidePanel(WebContents target) { return target == page; }
                @Override public void set(WebContents target, int minW, int maxW, int minH, int maxH) {
                    assertTrue(target == page);
                    assertEquals(minW, maxW);
                    assertEquals(minH, maxH);
                    sizes.add(minW + "x" + minH);
                }
                @Override public void setZoomFactor(WebContents target, double zoom) {
                    throw new AssertionError("Unexpected zoom");
                }
            });
            try {
                // Ordinary popup. No sizing callback, even when the activity lays out.
                View ordinary = new View(host);
                BraveSidePanelPopupFitter.maybeAttach(anchor, mock(WebContents.class), ordinary);
                root.addView(ordinary);
                decor.getViewTreeObserver().dispatchOnGlobalLayout();
                assertTrue(sizes.isEmpty());

                BraveSidePanelPopupFitter.maybeAttach(anchor, page, content);
                root.addView(content);
                assertTrue(content.isAttachedToWindow());
                content.getViewTreeObserver().dispatchOnGlobalLayout();
                assertEquals(List.of("400x600"), sizes);

                frame.set(30, 0, 671, 901);
                decor.getViewTreeObserver().dispatchOnGlobalLayout();
                content.getViewTreeObserver().dispatchOnGlobalLayout();
                assertEquals(List.of("400x600", "320x350"), sizes);

                frame.bottom = 1700;
                decor.getViewTreeObserver().dispatchOnGlobalLayout();
                assertEquals(List.of("400x600", "320x350", "320x600"), sizes);
                when(page.isDestroyed()).thenReturn(true);
                frame.bottom = 800;
                decor.getViewTreeObserver().dispatchOnGlobalLayout();
                assertEquals(3, sizes.size());
                when(page.isDestroyed()).thenReturn(false);
                var observer = content.getViewTreeObserver();
                root.removeView(content);
                decor.getViewTreeObserver().dispatchOnGlobalLayout();
                observer.dispatchOnGlobalLayout();
                assertEquals(3, sizes.size());
            } finally {
                BraveExtensionPopupBoundsJni.setInstanceForTesting(null);
            }
        }
    }
}
