package org.chromium.components.search_engines;

public interface TemplateUrl {
    String getURL();
    String getKeyword();
    String getShortName();
    int getStarterPackId();
    org.chromium.url.GURL getFaviconURL();
    byte[] getBuiltInSearchEngineIconPngBytes();
}
