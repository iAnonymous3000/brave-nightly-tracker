package org.chromium.base;

/** Trace instrumentation is disabled in the isolated JUnit process. */
public class TraceEvent implements AutoCloseable {
    public static void begin(String event) {}
    public static void end(String event) {}
    public static TraceEvent scoped(String event) { return new TraceEvent(); }
    public void close() {}
}
