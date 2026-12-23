package androidx.appcompat.app;

/** Android activity with the compiled release layouts attached to its resource manager. */
public class AppCompatActivity extends android.app.Activity {
    @Override protected void onCreate(android.os.Bundle state) {
        var path = java.nio.file.Path.of("popup.apk").toAbsolutePath().toString();
        if (getAssets().addAssetPath(path) == 0) throw new IllegalStateException("Missing compiled popup layout");
        super.onCreate(state);
    }
}
