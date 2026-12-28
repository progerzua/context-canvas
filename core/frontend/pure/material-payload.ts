// Turn one block of the page into the material view's payload. The comparison is
// compareProvenance from the shared reading module: the stamp is never consulted,
// and a mismatch does not offer another block or another project.
import { compareProvenance } from "../../state/dist/reading.js";
import type { BlockAddress } from "../../state/dist/reading.js";
import type { MaterialPayload, MaterialUnavailableReason } from "./material.js";
import type { BlockData } from "./types.js";

function unavailable(reason: MaterialUnavailableReason, message: string): MaterialPayload {
  return { status: "unavailable", reason, message };
}

export function materialPayload(block: BlockData | null, address: BlockAddress): MaterialPayload {
  if (!block || block.id !== address.block) {
    return unavailable("unavailable-address", `блока ${address.block} немає`);
  }
  // Block View restores addresses from browser storage, outside TypeScript's guarantees.
  const { expected, range } = address;
  if (!expected || (expected.sha === null && block.provenance?.sha != null)) {
    return unavailable("unavailable-address", "Збережена адреса не містить походження блока");
  }
  if (range !== null && (!range || block.kind !== "code" || !Number.isSafeInteger(range.a)
    || !Number.isSafeInteger(range.b) || range.a < 1 || range.b < range.a)) {
    return unavailable("incomplete-range", "Некоректний діапазон рядків");
  }
  if (block.unavailable) return unavailable(block.unavailable.reason, block.unavailable.message);
  const actual = block.provenance;
  if (!actual) {
    return unavailable(address.expected.sha ? "no-git" : "unavailable-address", `походження ${address.block} не визначено`);
  }
  const compared = compareProvenance(address.expected, actual);
  if (!compared.ok) {
    if (compared.reason === "revision" || (address.expected.sha !== null && actual.sha === null)) {
      const reason = address.expected.sha !== null && actual.sha === null ? "no-git" : "revision-changed";
      return unavailable(reason, `ревізія інша: очікувано ${address.expected.sha ?? "немає"}, показано ${actual.sha ?? "немає"}`);
    }
    return unavailable("unavailable-address", `походження не збігається (${compared.reason})`);
  }
  if (block.kind === "diff") {
    return unavailable("unavailable-address", "Diff-блоки у Workspace ще не підтримуються");
  }
  if (block.kind !== "code") {
    const title = block.kind === "explain" ? block.title ?? null : block.label ?? null;
    return { status: "ready", kind: "html", html: block.html, title };
  }
  if (range) {
    const shown = new Set(block.segments.flatMap((seg) => seg.lines.map((line) => line.n)));
    for (let n = range.a; n <= range.b; n += 1) {
      if (!shown.has(n)) {
        return unavailable("incomplete-range", `рядки ${range.a}–${range.b} показані не повністю`);
      }
    }
  }
  return {
    status: "ready",
    kind: "lines",
    path: block.path,
    revision: actual.sha,
    range,
    segments: block.segments.map((seg) => ({
      start: seg.start,
      lines: seg.lines.map((line) => ({ n: line.n, text: line.text })),
    })),
  };
}
