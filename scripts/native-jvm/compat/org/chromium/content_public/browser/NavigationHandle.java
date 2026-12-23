package org.chromium.content_public.browser;

public interface NavigationHandle { boolean hasCommitted(); boolean isSameDocument(); org.chromium.url.GURL getUrl(); }
