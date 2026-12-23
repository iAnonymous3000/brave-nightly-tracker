import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Only the browser creates the database. Inspect it between launches, never
// while Nightly has it open. No encrypted content, models or accounts needed.
async function database(profile, readOnly, task) {
  const path = join(profile, "AIChat");
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || await realpath(path) !== path) throw new Error("Unexpected Leo database.");
  const db = new DatabaseSync(path, { readOnly });
  try {
    return task(db);
  } finally {
    db.close();
  }
}

function rows(db) {
  return db.prepare("SELECT uuid FROM conversation UNION ALL SELECT uuid FROM conversation_entry ORDER BY uuid")
    .all().map((row) => row.uuid);
}

async function seed(profile) {
  return database(profile, false, (db) => {
    if (rows(db).length) throw new Error("Expected an empty Leo database.");
    const ids = [], conversations = [];
    for (const days of [3, 7]) {
      const conversation = randomUUID(), entry = randomUUID();
      const time = (11644473600000n + BigInt(Date.now() - days * 86400000)) * 1000n;
      db.prepare("INSERT INTO conversation(uuid,total_tokens,trimmed_tokens,modified_time) VALUES (?,0,0,?)")
        .run(conversation, time);
      db.prepare("INSERT INTO conversation_entry(uuid,conversation_uuid,date,character_type,modified_time) VALUES (?,?,?,0,?)")
        .run(entry, conversation, time, time);
      ids.push(conversation, entry);
      conversations.push(conversation);
    }
    return { ids: ids.sort(), conversations };
  });
}

const settings = "chrome://settings/clearBrowserData";

async function clearSyntheticHistory(context, period) {
  if (context.pages().some((page) => page.url().startsWith("chrome://leo-ai/"))) throw new Error("Leo was already open.");
  const page = await context.newPage();
  await page.goto(settings);
  const leo = page.getByRole("checkbox", { name: "Leo AI Chat history", exact: true });
  await leo.waitFor();
  if (period === "All time") {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByText("All time", { exact: true }).click();
  }
  const selected = page.getByRole("button", { name: period, exact: true, pressed: true });
  await selected.waitFor();
  if (!await leo.isChecked()) await leo.click();
  // All selected controls except the one we are testing must be off.
  const controls = page.getByRole("checkbox");
  const target = await leo.elementHandle();
  try {
    for (const item of await controls.all()) {
      if (await item.isChecked() && !await item.evaluate((node, expected) => node === expected, target)) await item.click();
    }
  } finally {
    await target.dispose();
  }
  if (page.url() !== settings || !await selected.isVisible() || !await leo.isChecked()
    || await page.getByRole("checkbox", { checked: true }).count() !== 1) throw new Error("Ambiguous history settings.");
  await page.getByRole("button", { name: "Delete from this device", exact: true }).click();
  await leo.waitFor({ state: "hidden" });
}

async function openHistory(context) {
  const page = await context.newPage();
  await page.goto("chrome://leo-ai/");
  await page.getByTestId("standalone-main").getByTestId("leo-input").waitFor();
  if (page.url() !== "chrome://leo-ai/") throw new Error("Leo unavailable.");
  return page.locator("aside nav");
}

export async function leoHistory({ profile, session }) {
  await session(openHistory);
  const { ids, conversations } = await seed(profile);
  await session(async (context) => {
    const history = await openHistory(context);
    for (const id of conversations) await history.getByTestId("conversation-item-" + id).waitFor();
    if (await history.getByRole("listitem").count() !== 2) throw new Error("Unexpected history rows.");
  });
  // The two rows are older than an hour. After the restart below the Leo UI
  // is never opened, mirroring DeleteConversations_AllTimeDeletesUnloaded.
  await session((context) => clearSyntheticHistory(context, "Last hour"));
  const control = await database(profile, true, rows);
  if (control.length !== ids.length || control.some((id, i) => id !== ids[i])) return "inconclusive";
  await session((context) => clearSyntheticHistory(context, "All time"));
  const after = await database(profile, true, rows);
  if (after.length) return after.every((id) => ids.includes(id)) ? "unobserved" : "inconclusive";
  await session(async (context) => {
    const history = await openHistory(context);
    await history.filter({ hasText: "Your conversation history will appear here once you start a conversation" }).waitFor();
    if (await history.getByRole("listitem").count()) throw new Error("Unexpected history after clearing.");
  });
  return (await database(profile, true, rows)).length === 0 ? "passed" : "inconclusive";
}
