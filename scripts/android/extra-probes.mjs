// An ordinary GET search form lets Chromium discover a temporary
// engine without downloading an OpenSearch descriptor or running a server.
export async function recentSearch(page, submit) {
  const connection = page.context().browser();
  if (!connection?.isConnected() || page.isClosed()) return "inconclusive";
  const origin = "https://search-fixture.invalid";
  const seed = origin + "/find?q=synthetic";
  const result = origin + "/find?q=trackercheck";
  await page.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (![origin + "/", seed, result].includes(url)) return route.abort();
    return route.fulfill({ contentType: "text/html", body: url === result
      ? "<!doctype html><title>Offline search complete</title>"
      : '<!doctype html><title>Test Search</title><form method="get" action="/find"><input type="search" name="q"><button>Search</button></form>' });
  });
  await page.goto(origin + "/");
  await page.getByRole("searchbox").fill("synthetic");
  await Promise.all([page.waitForURL(seed), page.getByRole("button", { name: "Search" }).click()]);
  if (page.url() !== seed || !await submit()) return "inconclusive";
  await page.waitForURL(result);
  // No reconnect, replacement tab or fallback navigation. Query the
  // document after the native action over the same live browser connection.
  const title = await page.title();
  return title === "Offline search complete" && page.url() === result && !page.isClosed()
    && page.context().browser() === connection && connection.isConnected() ? "present" : "inconclusive";
}

// Android 15, offline emulator only. One fixed one-page PDF with a
// standard built-in font. ASCII keeps stream length and offsets in bytes.
export function samplePdf() {
  const stream = "BT /F1 14 Tf 24 120 Td (NightlyAttachment42) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  let document = "%PDF-1.4\n";
  let table = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((body, index) => {
    table += String(document.length).padStart(10, "0") + " 00000 n \n";
    document += (index + 1) + " 0 obj\n" + body + "\nendobj\n";
  });
  return document + table + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + document.length + "\n%%EOF\n";
}

// A PDF chip alone can appear when text extraction fails. Inspect only
// this chip's current component props for the browser's processed result.
// Nothing is sent or written back. A UI framework change fails closed.
export function pdfResult(chip, expected) {
  const key = Object.keys(chip).find((name) => name.startsWith("__reactFiber$"));
  if (!key) return "no component";
  let node = chip[key];
  for (let depth = 0; node && depth < 24; depth++, node = node.return) {
    const props = node.memoizedProps;
    if (!props) continue;
    const file = [props.file, props.uploadedFile, ...(props.uploadedFiles || []), ...(props.pendingMessageFiles || [])]
      .find((item) => item?.filename === "tracker-sample.pdf");
    if (!file) continue;
    if (file.data?.length !== expected.length
      || !Array.from(file.data).every((byte, i) => byte === expected.charCodeAt(i))) return "byte mismatch";
    if (!file.extractedText) return "missing text";
    return file.extractedText.trim() === "NightlyAttachment42" ? "present" : "text mismatch";
  }
  return "no file";
}

export async function leoPdf(page, input) {
  const pdf = samplePdf();
  const chip = page.getByText("tracker-sample.pdf", { exact: true });
  if (await chip.count()) throw new Error("Unexpected existing PDF");
  await input.evaluate((editor, content) => {
    const data = new DataTransfer();
    data.items.add(new File([content], "tracker-sample.pdf", { type: "application/pdf" }));
    editor.dispatchEvent(new ClipboardEvent("paste", {
      clipboardData: data, bubbles: true, cancelable: true,
    }));
  }, pdf);
  await chip.waitFor({ state: "visible", timeout: 18000 });
  const result = await chip.evaluate(pdfResult, pdf);
  console.log("Android PDF observation", result);
  return result === "present" && !await input.innerText() ? "present" : "inconclusive";
}

export async function aliasLayout(page) {
  const url = "chrome://email-aliases/";
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (error.message.includes("net::ERR_INVALID_URL at " + url)) return "absent";
    throw error;
  }
  if (page.url() !== url) return "inconclusive";
  await page.locator("#signInRoot h4").waitFor();
  await page.locator("#signInRoot brave-account-compact-row").waitFor();
  const layout = await page.locator("#mountPoint").evaluate((root) => {
    const box = root.getBoundingClientRect();
    const header = root.querySelector("#signInRoot h4").getBoundingClientRect();
    const css = getComputedStyle(root);
    return { width: innerWidth, left: box.left, right: box.right, overflow: document.documentElement.scrollWidth - innerWidth,
      heading: header.left, padding: css.padding, mobile: css.getPropertyValue("--email-aliases-list-margin-inline").trim() };
  });
  console.log("Aliases phone layout", layout);
  return layout.width >= 320 && layout.width < 480 && Math.abs(layout.left) <= 1 && Math.abs(layout.right - layout.width) <= 1
    && layout.overflow <= 1 && layout.padding === "0px" && layout.heading > 0 && layout.mobile ? "present" : "inconclusive";
}
