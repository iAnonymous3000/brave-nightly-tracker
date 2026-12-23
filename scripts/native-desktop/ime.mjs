// Exercise actual Blink composition handling through CDP. DOM-dispatched
// input events or ordinary typing do not cover this path.
const target = "https://ime-composition.invalid/";
const text = "あ";

function capture() {
  const field = document.getElementById("field");
  const editor = document.getElementById("editor");
  editor.editContext = new EditContext();
  const events = [];
  for (const [name, element] of [["field", field], ["editor", editor], ["context", editor.editContext]]) {
    for (const kind of ["compositionstart", "compositionend", "textupdate", "beforeinput", "input"]) {
      element.addEventListener(kind, (event) => {
        events.push({ name, kind, trusted: event.isTrusted, data: event.text ?? event.data,
          composing: event.isComposing, type: event.inputType });
      });
    }
  }
  window.compositionTrace = () => ({
    events, field: field.value, editor: editor.editContext.text, focus: document.activeElement.id,
  });
}

export function compositionOutcome({ events, field, editor, focus }) {
  if (focus !== "editor" || field !== text || editor !== text || !Array.isArray(events)) return "inconclusive";
  const native = events.filter((event) => event.name === "field");
  const edit = events.filter((event) => event.name === "context");
  if (!["beforeinput", "input"].every((kind) => native.some((event) =>
    event.kind === kind && event.trusted && event.type === "insertCompositionText" && event.composing && event.data === text))
    || edit[0]?.kind !== "compositionstart" || edit.at(-1)?.kind !== "compositionend"
    || !edit.some((event) => event.kind === "textupdate" && event.data === text)
    || !edit.every((event) => event.trusted)) return "inconclusive";
  return events.some((event) => event.name !== "field" && event.kind === "beforeinput") ? "unobserved" : "passed";
}

export async function ime({ session }) {
  return session(async (context) => {
    const page = await context.newPage();
    await page.route(target, (route) => route.fulfill({
      contentType: "text/html", body: '<!doctype html><input id="field"><div id="editor" tabindex="0"></div>',
    }));
    await page.goto(target);
    if (page.url() !== target) return "inconclusive";
    await page.evaluate(capture);
    const client = await context.newCDPSession(page);
    try {
      for (const id of ["field", "editor"]) {
        await page.locator("#" + id).focus();
        await client.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
        await client.send("Input.insertText", { text });
      }
      return compositionOutcome(await page.evaluate(() => window.compositionTrace()));
    } finally {
      await client.detach();
    }
  });
}
