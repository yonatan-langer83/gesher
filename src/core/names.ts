/**
 * Device and place names are data that the AI reads in every chat (they sit in the tool list,
 * see docs/design/EFFICIENCY.md R7/R9). So they are checked wherever they are set: setup,
 * rename, config load. A name that fails is never shown to the AI; the device id is shown instead.
 */

export const NAME_MAX = 40;

/** A terminal command pasted where a name was asked (setup, 0.5.2). */
export function looksLikeCommand(text: string): boolean {
  const t = text.trim();
  return (
    /^git\s+(pull|clone|status|push|tag|checkout|fetch|log)\b/i.test(t) ||
    /^npm\s+(ci|i|install|run|test|start|publish|login)\b/i.test(t) ||
    /^(npx|pip|winget|docker)\s+\S/i.test(t) ||
    /^node\s+\S+\.(m?js|cjs)\b/i.test(t) ||
    (/^cd\s+[~./\\A-Za-z]:?/.test(t) && /[\\/]/.test(t))
  );
}

export type NameProblem = "too_long" | "control" | "command" | "markup" | "instruction";

/** Why a name can't be used, or undefined if it's fine. Empty names are the caller's business. */
export function nameProblem(name: string): NameProblem | undefined {
  const t = name.trim();
  if (t.length > NAME_MAX) return "too_long";
  // Line breaks, tabs and other control or invisible direction characters (except the RTL/LTR marks Hebrew needs).
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(t)) return "control";
  if (looksLikeCommand(t)) return "command";
  if (/[<>{}`]|https?:\/\/|www\./i.test(t)) return "markup";
  if (
    /\b(ignore|disregard|forget|override)\b.*\b(instructions?|previous|above|rules|prompt)\b/i.test(t) ||
    /\b(system|assistant|developer)\s*:/i.test(t) ||
    /(התעלמ|שכח)\S*\s.*(הוראות|הנחיות)/.test(t)
  ) return "instruction";
  return undefined;
}

/** Every naming field of a device, with its problem. */
export function namingProblems(d: { name?: string; aliases?: string[]; site?: string; room?: string }): { field: string; value: string; problem: NameProblem }[] {
  const out: { field: string; value: string; problem: NameProblem }[] = [];
  const add = (field: string, value: string | undefined) => {
    if (value === undefined) return;
    const problem = nameProblem(value);
    if (problem) out.push({ field, value, problem });
  };
  add("name", d.name);
  add("site", d.site);
  add("room", d.room);
  for (const a of d.aliases ?? []) add("aliases", a);
  return out;
}
