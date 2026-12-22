import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { classifyObservation, validObservation } from "../../src/lib/availability.js";

// Keep the emulator's evidence independent. Missing or mismatched results
// must not contaminate the desktop report or add unplanned observations.
export function androidReport(asset, device, version, specs) {
  if (!specs.length || asset?.version !== version || device?.version !== version || device.sha256 !== asset.sha256
    || typeof asset.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(asset.sha256) || /^0+$/.test(asset.sha256)
    || !Array.isArray(asset.selected) || asset.selected.length !== specs.length
    || !Array.isArray(device.results) || device.results.length !== specs.length) {
    throw new Error("Missing or mismatched Android build or test plan.");
  }
  const results = specs.map((spec, index) => {
    const result = device.results.find((item) => item?.id === spec.id);
    if (spec.platform !== "Android" || asset.selected[index] !== spec.id || !validObservation(spec, result)) {
      throw new Error("Missing, invalid or unexpected Android result.");
    }
    const { id, flag_id, baseline, positive, negative, enabled } = result;
    return { id, flag_id, baseline, positive, negative, enabled };
  });
  const inconclusive = specs.filter((spec, index) => classifyObservation(spec, results[index]) === "inconclusive");
  return { metadata: { version, sha256: asset.sha256, api: 35, arch: "x86_64" }, results, inconclusive };
}

export async function readAndroidReport(directory, version, specs) {
  const get = async (name) => JSON.parse(await readFile(join(directory, name), "utf8"));
  return androidReport(await get("asset.json"), await get("results.json"), version, specs);
}
