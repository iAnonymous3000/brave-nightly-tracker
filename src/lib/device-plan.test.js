import { generatedBatch } from "../../tests/e2e/runtime-feed.js";
import { devicePlan } from "./device-plan.js";

test("only suggests reviewed local cases on included files, never counts them as executed", () => {
  const rows = generatedBatch().prs;
  const row = rows.find((pr) => pr.pr_number === 10);
  expect(devicePlan(rows)).toEqual([{ pr: 10, merge: row.merge_commit_sha, targets: ["android"], cases: ["icon-picker"], status: "not_run" }]);
  row.file_paths = ["ios/brave-ios/Sources/Brave/Frontend/Browser/NewTabPage/Sections/StatsSectionProvider.swift"];
  expect(devicePlan(rows)[0].cases).toEqual(["recap-menu", "recap-hold"]);
  row.build_evidence.status = "after";
  expect(devicePlan(rows)).toEqual([]);
  row.build_evidence.status = "included";
  row.title = "Revert new setup";
  expect(devicePlan(rows)).toEqual([]);
});
