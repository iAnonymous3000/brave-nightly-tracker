package androidx.annotation;

public @interface VisibleForTesting { int PRIVATE = 2; int otherwise() default 2; int value() default 1; }
