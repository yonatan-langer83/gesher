import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * All user-facing text lives in ONE place: locales/<lang>/messages.tsv.
 * Code never contains English or Hebrew sentences, only message keys.
 * See docs/I18N.md.
 */

export type Lang = string;
export type Params = Record<string, string | number>;
export type Translate = (key: string, params?: Params) => string;

export const SOURCE_LANG = "en";

/** Project root, found from this file's location (works from src/ and dist/src/). */
function findLocalesDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    try {
      readdirSync(join(dir, "locales"));
      return join(dir, "locales");
    } catch {
      dir = dirname(dir);
    }
  }
  throw new Error("locales/ directory not found");
}

export const LOCALES_DIR = findLocalesDir();

/** Parses `key<TAB>text` lines. `#` starts a comment line. `\n` in text becomes a newline. */
export function parseCatalog(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trimEnd();
    if (!line || line.startsWith("#")) continue;
    const tab = line.indexOf("\t");
    if (tab < 1) throw new Error(`Line ${i + 1}: expected "key<TAB>text"`);
    const key = line.slice(0, tab);
    if (out.has(key)) throw new Error(`Line ${i + 1}: duplicate key "${key}"`);
    out.set(key, line.slice(tab + 1).replace(/\\n/g, "\n"));
  }
  return out;
}

export function availableLanguages(dir = LOCALES_DIR): Lang[] {
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

export function loadCatalog(lang: Lang, dir = LOCALES_DIR): Map<string, string> {
  return parseCatalog(readFileSync(join(dir, lang, "messages.tsv"), "utf8").replace(/^\uFEFF/, ""));
}

export function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

/**
 * Returns a translate function for `lang`. Missing keys fall back to English,
 * so a partly translated language still works.
 */
export function createTranslator(lang: Lang = SOURCE_LANG): Translate {
  const source = loadCatalog(SOURCE_LANG);
  const target = lang === SOURCE_LANG ? source : loadCatalog(lang);
  return (key, params = {}) => {
    const text = target.get(key) ?? source.get(key);
    if (text === undefined) return key;
    return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
  };
}

/**
 * locales/<lang>/language.json: the language's passport. Adding a language = a folder with
 * messages.tsv + language.json (see docs/ONBOARDING.md, "Onboard a language").
 */
export interface LanguageInfo {
  code: string;
  name: string;
  native_name: string;
  dir: "ltr" | "rtl";
  /** First day of the week in day pickers. */
  week_starts: "monday" | "sunday" | "saturday";
  /** source = English; draft = not yet reviewed by a native speaker; reviewed. */
  status: "source" | "draft" | "reviewed";
  reviewed_by: string[];
  style_guide: string | null;
}

export function languageInfo(lang: Lang, dir = LOCALES_DIR): LanguageInfo {
  try {
    return JSON.parse(readFileSync(join(dir, lang, "language.json"), "utf8").replace(/^\uFEFF/, "")) as LanguageInfo;
  } catch (e) {
    if (lang === SOURCE_LANG) throw e;
    return languageInfo(SOURCE_LANG, dir);
  }
}
