package org.chromium.url;

/** Value semantics for test URLs. No canonicalization or navigation. */
public record GURL(String spec) {
    public GURL getOrigin() {
        var uri = android.net.Uri.parse(spec);
        return new GURL(uri.getScheme() + "://" + uri.getAuthority() + "/");
    }
    public static boolean isEmptyOrInvalid(GURL url) { throw new UnsupportedOperationException(); }
    public boolean isEmpty() { return spec.isEmpty(); }
    public String getSpec() { return spec; }
    public String getHost() { return android.net.Uri.parse(spec).getHost(); }
}
