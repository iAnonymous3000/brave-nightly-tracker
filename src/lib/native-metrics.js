export const metricsCases = [
  {
    id: "private-metrics", revision: 1,
    match: /^\[p3a\] Collect captcha metrics from (?:incognito|private) windows\.?$/i,
    path: "browser/misc_metrics/captcha_metrics.cc",
    title: "Local counters in an experimental private window",
    description: "With CaptchaMetricsCollection explicitly enabled and P3A reporting off, one in-memory page in a private window produced one Total and one Google histogram sample after a simulated day. No live challenge or upload was involved. This does not establish the default setting.",
  },
];
