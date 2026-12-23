package org.chromium.content_public.browser;

import org.chromium.url.Origin;
public class LoadUrlParams {
    private final String url;
    private Origin initiator;
    private boolean renderer;
    public LoadUrlParams(String value) { url = value; }
    public String getUrl() { return url; }
    public Origin getInitiatorOrigin() { return initiator; }
    public void setInitiatorOrigin(Origin value) { initiator = value; }
    public boolean getIsRendererInitiated() { return renderer; }
    public void setIsRendererInitiated(boolean value) { renderer = value; }
}
