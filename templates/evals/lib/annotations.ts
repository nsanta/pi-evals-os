// The annotation stores. Local notes and full labels are gitignored; the committed
// manifest holds only the fields needed to recompute splits, hashes and TPR/TNR.

import { existsSync } from "node:fs";
import { appendJsonl, atomicWrite, readJsonl, writeJsonl } from "./jsonl.ts";
import { paths, sha256 } from "./store.ts";
import type { LabelRecord, ManifestRecord, OpenNote, SuggestionRecord } from "./types.ts";

export function labelId(check: string, traceId: string): string {
  return `${check}:${traceId}`;
}

export function projectManifest(label: LabelRecord): ManifestRecord {
  return {
    id: label.id,
    check: label.check,
    verdict: label.verdict,
    split: label.split,
    annotator: label.annotator,
    at: label.at,
    text_sha256: label.text_sha256,
  };
}

export function readOpenNotes(root: string): OpenNote[] {
  return readJsonl<OpenNote>(paths(root).open);
}

export function addOpenNote(root: string, note: OpenNote): void {
  appendJsonl(paths(root).open, note);
}

export function readLabels(root: string): LabelRecord[] {
  return readJsonl<LabelRecord>(paths(root).labels);
}

export function readManifest(root: string): ManifestRecord[] {
  return readJsonl<ManifestRecord>(paths(root).manifest);
}

export function readSuggestions(root: string): SuggestionRecord[] {
  return readJsonl<SuggestionRecord>(paths(root).suggestions);
}

export function writeSuggestions(root: string, rows: SuggestionRecord[]): void {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  writeJsonl(paths(root).suggestions, sorted);
}

export function upsertSuggestions(root: string, incoming: SuggestionRecord[]): number {
  const rows = readSuggestions(root);
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const row of incoming) byId.set(row.id, row);
  writeSuggestions(root, [...byId.values()]);
  return byId.size;
}

export function writeManifest(root: string, rows: ManifestRecord[]): void {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  writeJsonl(paths(root).manifest, sorted);
}

export function upsertLabel(root: string, label: LabelRecord): void {
  const labels = readLabels(root);
  const index = labels.findIndex((row) => row.id === label.id);
  if (index >= 0) labels[index] = label;
  else labels.push(label);
  writeJsonl(
    paths(root).labels,
    labels.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  );

  const manifest = readManifest(root);
  const projected = projectManifest(label);
  const mIndex = manifest.findIndex((row) => row.id === label.id);
  if (mIndex >= 0) manifest[mIndex] = projected;
  else manifest.push(projected);
  writeManifest(root, manifest);
}

/** Deterministic auto-split: 15% train, 43% dev, 42% test (inside the 10–20 / 40–45 / 40–45 rule). */
export function defaultSplit(id: string): LabelRecord["split"] {
  const bucket = parseInt(sha256(id).slice(0, 8), 16) % 10_000;
  if (bucket < 1_500) return "train";
  if (bucket < 5_800) return "dev";
  return "test";
}

export function manifestSplitHash(rows: ManifestRecord[]): string {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sha256(JSON.stringify(sorted));
}

export function writeManifestAtomic(root: string, rows: ManifestRecord[]): void {
  writeManifest(root, rows);
}

export function manifestExists(root: string): boolean {
  return existsSync(paths(root).manifest);
}

export function ensureManifestFile(root: string): void {
  if (!manifestExists(root)) atomicWrite(paths(root).manifest, "");
}
