import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { AppConfig } from "./config.js";
import { nameProblem } from "./names.js";
import { findDevice, normalizeName, UserError, type DirectoryEntry, type ToolDef } from "./types.js";

/**
 * Renaming devices and places, by voice or from the panel.
 * The change is checked (unique names per place) before anything is written, saved to
 * config.json (a backup of the previous file is kept as config.json.bak; "${ENV}" values stay
 * as they are), and applied to the running Gesher at once.
 */

export interface NameChange {
  name?: string;
  aliases?: string[];
  /** "" removes the place. */
  site?: string;
  /** "" removes the room. */
  room?: string;
}

type Naming = { id: string; name?: string; aliases?: string[]; site?: string; room?: string };

function apply(target: Naming, change: NameChange): void {
  if (change.name !== undefined) target.name = change.name.trim();
  if (change.aliases !== undefined) target.aliases = change.aliases.map((a) => a.trim()).filter(Boolean);
  for (const key of ["site", "room"] as const) {
    const v = change[key];
    if (v === undefined) continue;
    if (v.trim() === "") delete target[key];
    else target[key] = v.trim();
  }
}

export function renameTools(
  cfg: AppConfig,
  directory: DirectoryEntry[],
  check: (proposed: DirectoryEntry[]) => void,
  configPath: string | undefined,
  onChange: () => void = () => {},
): ToolDef[] {
  const configDevice = (section: unknown, id: string): Naming | undefined =>
    ((section as { devices?: Naming[] } | undefined)?.devices ?? []).find((d) => d.id === id);

  /** Validate, write the file, then change the running copy. All or nothing. */
  const commit = (changes: { entry: DirectoryEntry; change: NameChange }[]) => {
    // Names are read by the AI in every chat: refuse commands, markup and instructions (names.ts).
    for (const { change } of changes) {
      for (const value of [change.name, change.site, change.room, ...(change.aliases ?? [])]) {
        const problem = value === undefined || value.trim() === "" ? undefined : nameProblem(value);
        if (problem) throw new UserError(`name.problem.${problem}`, { name: value!.trim() });
      }
    }
    const proposed = directory.map((d) => {
      const hit = changes.find((c) => c.entry === d);
      if (!hit) return d;
      const copy = { ...d, aliases: [...(d.aliases ?? [])] };
      apply(copy, hit.change);
      return copy;
    });
    try {
      check(proposed);
    } catch (e) {
      throw new UserError("error.rename_conflict", { details: e instanceof Error ? e.message.replace(/^.*?config\.json: /, "") : String(e) });
    }
    if (configPath) {
      const text = readFileSync(configPath, "utf8").replace(/^﻿/, "");
      const raw = JSON.parse(text) as AppConfig; // "${ENV}" placeholders untouched
      for (const { entry, change } of changes) {
        const target = configDevice(raw.connectors?.[entry.connector], entry.id);
        if (!target) throw new UserError("error.rename_not_in_config", { device: entry.id });
        apply(target, change);
      }
      writeFileSync(`${configPath}.bak`, text);
      writeFileSync(`${configPath}.tmp`, JSON.stringify(raw, null, 2) + "\n");
      renameSync(`${configPath}.tmp`, configPath);
    }
    for (const { entry, change } of changes) {
      const live = configDevice(cfg.connectors[entry.connector], entry.id);
      if (live) apply(live, change); // the connector's own lookup
      apply(entry, change); // the shared directory
    }
    onChange();
  };

  const view = (d: DirectoryEntry) => ({ device: d.id, name: d.name, aliases: d.aliases ?? [], site: d.site ?? null, room: d.room ?? null });

  return [
    {
      name: "gesher_rename",
      description:
        "Rename a device (`target` + any of name, aliases, site, room; empty site/room removes it) " +
        "or a place (`place` + `new_name`). Saved to Gesher's configuration.",
      risk: "write",
      input: {
        target: z.string().optional().describe("Device to rename or move"),
        name: z.string().min(1).optional(),
        aliases: z.array(z.string()).optional(),
        site: z.string().optional().describe("Move the device to this place"),
        room: z.string().optional(),
        place: z.string().optional().describe("Place to rename"),
        new_name: z.string().min(1).optional().describe("New name for `place`"),
      },
      run: async (a) => {
        if ((a.target === undefined) === (a.place === undefined)) throw new UserError("error.rename_target");
        if (a.place !== undefined) {
          if (a.new_name === undefined) throw new UserError("error.nothing_to_change");
          const from = normalizeName(a.place as string);
          const hits = directory.filter((d) => d.site !== undefined && normalizeName(d.site) === from);
          if (hits.length === 0) {
            const known = [...new Set(directory.map((d) => d.site).filter(Boolean))].join(", ");
            throw new UserError("error.unknown_site", { site: a.place as string, known });
          }
          commit(hits.map((entry) => ({ entry, change: { site: a.new_name as string } })));
          return { place: (a.new_name as string).trim(), devices: hits.map((d) => d.id) };
        }
        const entry = findDevice(directory, a.target as string, { action: true });
        const change: NameChange = {
          ...(a.name !== undefined && { name: a.name as string }),
          ...(a.aliases !== undefined && { aliases: a.aliases as string[] }),
          ...(a.site !== undefined && { site: a.site as string }),
          ...(a.room !== undefined && { room: a.room as string }),
        };
        if (Object.keys(change).length === 0) throw new UserError("error.nothing_to_change");
        commit([{ entry, change }]);
        return view(entry);
      },
    },
  ];
}
