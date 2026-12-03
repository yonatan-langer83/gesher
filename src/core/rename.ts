import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { AppConfig } from "./config.js";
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
): ToolDef[] {
  const configDevice = (section: unknown, id: string): Naming | undefined =>
    ((section as { devices?: Naming[] } | undefined)?.devices ?? []).find((d) => d.id === id);

  /** Validate, write the file, then change the running copy. All or nothing. */
  const commit = (changes: { entry: DirectoryEntry; change: NameChange }[]) => {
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
  };

  const view = (d: DirectoryEntry) => ({ device: d.id, name: d.name, aliases: d.aliases ?? [], site: d.site ?? null, room: d.room ?? null });

  return [
    {
      name: "gesher_rename_device",
      description:
        "Rename a device or move it to another place / room, or set its aliases (other names people use for it). " +
        "Only the fields given change; an empty site or room removes it. Names must stay unique within a place. " +
        "Saved to Gesher's configuration.",
      risk: "write",
      input: {
        device: z.string().describe("Device id, name or alias (see gesher_list_devices)"),
        name: z.string().min(1).optional(),
        aliases: z.array(z.string()).optional().describe("Replaces the current aliases"),
        site: z.string().optional().describe("Place, e.g. 'Home' or 'Haifa office'"),
        room: z.string().optional(),
      },
      run: async (a) => {
        const entry = findDevice(directory, a.device as string);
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
    {
      name: "gesher_rename_place",
      description: "Rename a place (site) for every device in it, for example 'Office' to 'Haifa office'. Saved to Gesher's configuration.",
      risk: "write",
      input: {
        site: z.string().describe("Current place name"),
        new_name: z.string().min(1),
      },
      run: async (a) => {
        const from = normalizeName(a.site as string);
        const hits = directory.filter((d) => d.site !== undefined && normalizeName(d.site) === from);
        if (hits.length === 0) {
          const known = [...new Set(directory.map((d) => d.site).filter(Boolean))].join(", ");
          throw new UserError("error.unknown_site", { site: a.site as string, known });
        }
        commit(hits.map((entry) => ({ entry, change: { site: a.new_name as string } })));
        return { site: (a.new_name as string).trim(), devices: hits.map((d) => d.id) };
      },
    },
  ];
}
