import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Only seed the matching disposable profile, before its first launch.
// The probe neither reads nor copies an existing profile. No history,
// destinations, articles or accounts are needed for these fixtures.
export async function seedDesktopFixture(directory, fixture) {
  let brave;
  if (fixture === "recap-stats") {
    brave = { stats: { ads_blocked: "320", trackers_blocked: "40", bandwidth_saved_bytes: "5242880" } };
  } else if (fixture === "news-settings") {
    brave = { today: { opted_in: true, intro_dismissed: true }, new_tab_page: { show_brave_news: true } };
  } else return;
  const profile = join(directory, "profile");
  await mkdir(profile, { mode: 0o700 });
  const destination = join(profile, "Default");
  await mkdir(destination, { mode: 0o700 });
  await writeFile(join(destination, "Preferences"), JSON.stringify({ brave }), { flag: "wx", mode: 0o600 });
}
