package org.chromium.url;

import java.util.function.Supplier;
public interface Origin {
    class Holder { private static Supplier<Origin> factory; }
    static void setOpaqueOriginFactoryForTesting(Supplier<Origin> value) { Holder.factory = value; }
    static Origin createOpaqueOrigin() { return Holder.factory.get(); }
}
