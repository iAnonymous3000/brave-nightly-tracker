package org.chromium.chrome.browser.search_engines;

import org.chromium.components.search_engines.TemplateUrlService;

public class TemplateUrlServiceFactory {
    private static TemplateUrlService instance;
    public static TemplateUrlService getForProfile(Object profile) { return instance; }
    public static void setInstanceForTesting(TemplateUrlService service) { instance = service; }
}
