import { useRef, useState } from "react";
import { exportAnnotations, recoverArchivedReviews, restoreAnnotations } from "../lib/queue-state.js";
import { fetchPublicArchive } from "../lib/published-feed.js";

export default function ReviewBackup({ sample, onRestore }) {
  const chooser = useRef(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function recover() {
    setBusy(true);
    try {
      const result = await recoverArchivedReviews(fetchPublicArchive);
      if (!result.ok) throw new Error(result.error);
      if (result.count) await onRestore("scan");
      setMessage(`Recovered ${result.count} older PRs. ${result.missing} unavailable in the public history.`);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function transfer(file) {
    setBusy(true);
    try {
      if (file?.size > 5_000_000) throw new Error("Choose a file up to 5 MB.");
      const result = file ? await restoreAnnotations(sample, await file.text()) : await exportAnnotations(sample);
      if (!result.ok) throw new Error(result.error);
      if (file) await onRestore();
      else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([result.text], { type: "application/json" }));
        link.download = `nightly-${sample ? "sample" : "live"}-review-${new Date().toISOString().slice(0, 10)}.json`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
      setMessage(`${file ? "Merged" : "Exported"} review choices for ${result.count} PR${result.count === 1 ? "" : "s"}.`);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setting setting--stacked">
      <div className="setting__label">Review backup · {sample ? "sample" : "live"}</div>
      <p className="setting__desc">
        Save read marks, stars, reviews and overrides to a JSON file. Restoring merges your choices and keeps existing overrides.
        Tokens and PR content stay out of the backup.
      </p>
      <div className="backup-controls">
        <button type="button" className="btn" disabled={busy} onClick={() => transfer()}>Export reviews</button>
        <button type="button" className="btn" disabled={busy} onClick={() => chooser.current?.click()}>Restore reviews</button>
        {!sample && <button type="button" className="btn" disabled={busy} onClick={recover}>Recover older PRs</button>}
        <input ref={chooser} type="file" accept=".json,application/json" hidden aria-label="Review backup file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void transfer(file);
          }} />
      </div>
      {!sample && <p className="field-help">Recover missing starred, reviewed or edited PRs from the public archive. Look for them in All activity.</p>}
      <p className="field-help" role="status">{message}</p>
    </div>
  );
}
