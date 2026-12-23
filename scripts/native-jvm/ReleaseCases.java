import java.util.*;
import org.junit.runner.*;
import org.junit.runner.manipulation.Filter;
import org.junit.runner.notification.*;

/** Only complete JUnit start/finish events produce passing method evidence. */
public final class ReleaseCases extends RunListener {
    private final Map<String, String> states = new LinkedHashMap<>();
    private final Set<String> completed = new HashSet<>();

    static String key(Description d) { return d.getClassName() + "#" + d.getMethodName(); }
    public void testStarted(Description d) {
        if (states.putIfAbsent(key(d), "running") != null) states.put(key(d), "failed");
    }
    public void testFailure(Failure f) {
        states.put(key(f.getDescription()), "failed");
        System.err.println(f);
    }
    public void testAssumptionFailure(Failure f) { states.put(key(f.getDescription()), "skipped"); }
    public void testIgnored(Description d) { states.put(key(d), "skipped"); }
    public void testFinished(Description d) {
        if (!completed.add(key(d))) states.put(key(d), "failed");
        states.replace(key(d), "running", "passed");
    }

    public static void main(String[] names) throws Exception {
        var events = new ReleaseCases();
        var junit = new JUnitCore();
        junit.addListener(events);
        Class<?>[] classes = new Class<?>[names.length];
        for (int i = 0; i < names.length; ++i) classes[i] = Class.forName(names[i]);
        Result result = junit.run(Request.classes(classes).filterWith(new Filter() {
            public String describe() { return "Only tests supported without a compiled resource bundle"; }
            public boolean shouldRun(Description d) {
                return !Set.of(
                    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_fullyObscuredTapOnButton_runsOptedInCallback",
                    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_fullyObscuredTapOnButton_doesNotRunPlainCallback",
                    "org.chromium.components.browser_ui.modaldialog.BraveModalDialogTouchFilterTest#testModalDialogView_partiallyObscuredTapOnButton_runsCallbackOnce"
                ).contains(key(d));
            }
        }));
        events.states.forEach((name, status) -> System.out.println("JUNIT " + name + " " + status));
        System.out.println("FINISHED " + result.getRunCount());
        System.exit(result.wasSuccessful() ? 0 : 1);
    }
}
