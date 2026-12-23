package org.chromium.base.task;

public final class PostTask {
    public static void postTask(TaskTraits traits, Runnable r) { org.chromium.base.ThreadUtils.postOnUiThread(r); }
}
