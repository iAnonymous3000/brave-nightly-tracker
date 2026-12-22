// Adapted from the assertions in BraveWebStoreUserAgentBrowserTest in
// browser/extensions/android/brave_extension_management_browsertest.cc.
// Interception supplies a fixed document. Only Nightly changes its labels.
// Neither the live store nor the user's browser is involved.
const store = "https://chromewebstore.google.com/buttons";
const other = "https://tracker.invalid/buttons";
const fixture = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Local fixture</title><button><span jsname="add">Add to Chrome</span></button>' +
  '<button><span jsname="remove">Remove from Chrome</span></button>';
const chrome = "Add to Chrome|Remove from Chrome";
const brave = "Add to Brave|Remove from Brave";

async function load(page, url) {
  let ua;
  const serve = (route) => {
    const request = route.request();
    if (!request.isNavigationRequest() || request.url() !== url || ua) return route.abort();
    ua = request.headers()["user-agent"];
    return route.fulfill({ contentType: "text/html", body: fixture });
  };
  await page.route(url, serve);
  try {
    await page.goto(url, { waitUntil: "load" });
    if (!ua || page.url() !== url || await page.title() !== "Local fixture") throw new Error("Unexpected fixture");
    const state = await page.evaluate(() => ({
      ua: navigator.userAgent, width: innerWidth, device: screen.width,
      labels: [...document.querySelectorAll("button span")].map((el) => el.innerText).join("|"),
    }));
    if (ua !== state.ua) throw new Error("Header and JS user agent disagree");
    return state;
  } finally {
    await page.unroute(url, serve);
  }
}

export function storeOutcomes(control, candidate) {
  const mobile = (ua) => /Android/.test(ua) && /Mobile/.test(ua);
  const viewport = (state) => state.width >= 320 && state.width < 480 && Math.abs(state.device - state.width) <= 1;
  if (control.labels !== chrome) return {};
  const labels = candidate.labels === brave ? "present" : candidate.labels === chrome ? "absent" : "inconclusive";
  let ua = "inconclusive";
  if (mobile(control.ua) && viewport(control) && viewport(candidate)) {
    if (/X11; Linux x86_64/.test(candidate.ua) && !/Mobile|Android/.test(candidate.ua)) ua = "present";
    if (candidate.ua === control.ua) ua = "absent";
  }
  return { labels, ua };
}

export async function webStore(page) {
  // User-initiated CDP navigations can retain the previous tab UA.
  // Establish the phone control before the store has changed it.
  const control = await load(page, other);
  const candidate = await load(page, store);
  const verdict = storeOutcomes(control, candidate);
  console.log("Offline store controls", control.labels, candidate.labels, verdict);
  for (const state of [control, candidate]) {
    console.log("Emulated UA", state.width, state.device, state.ua.slice(0, 150));
  }
  return verdict;
}

export async function drawerLogo(page) {
  const menu = page.locator("extensions-toolbar #menuButton");
  await menu.click();
  const logo = page.locator("cr-drawer#drawer picture[slot=header-icon] img");
  await logo.waitFor();
  return logo.evaluate(async (image) => {
    await image.decode();
    const rect = image.getBoundingClientRect();
    const visible = image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    return image.currentSrc === "chrome://extensions/images/product_logo.png"
      && matchMedia("(prefers-color-scheme: light)").matches && visible
      && image.naturalWidth > 0 && image.naturalWidth === image.naturalHeight
      && rect.width > 0 && rect.height > 0 && innerWidth < 480;
  });
}
