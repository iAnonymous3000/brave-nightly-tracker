package org.chromium.components.search_engines;

public interface TemplateUrlService {
    interface TemplateUrlServiceObserver { void onTemplateURLServiceChanged(); }
    void addObserver(TemplateUrlServiceObserver observer);
    void removeObserver(TemplateUrlServiceObserver observer);
    TemplateUrl getDefaultSearchEngineTemplateUrl();
    int getSearchEngineTypeFromTemplateUrl(String keyword);
    boolean doesDefaultSearchEngineHaveLogo();
    boolean isDefaultSearchEngineGoogle();
}
