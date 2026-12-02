import { test } from "node:test";
import assert from "node:assert/strict";
import { availableLanguages, loadCatalog, placeholders, SOURCE_LANG } from "../src/core/i18n.js";
import { buildTools } from "../src/server.js";
import { tmpdir } from "node:os";

/**
 * Translation checks, run by `npm test` and CI on every pull request.
 * They catch the mechanical problems so reviewers can focus on wording.
 */

const langs = availableLanguages();
const source = loadCatalog(SOURCE_LANG);

test("English and Hebrew are both present", () => {
  assert.ok(langs.includes("en") && langs.includes("he"), `found: ${langs.join(", ")}`);
});

for (const lang of langs) {
  const cat = loadCatalog(lang);

  test(`[${lang}] has exactly the same keys as English`, () => {
    const missing = [...source.keys()].filter((k) => !cat.has(k));
    const extra = [...cat.keys()].filter((k) => !source.has(k));
    assert.deepEqual({ missing, extra }, { missing: [], extra: [] });
  });

  test(`[${lang}] keeps every {placeholder}`, () => {
    const bad = [...source].filter(([k, v]) => cat.has(k) && placeholders(cat.get(k)!).join() !== placeholders(v).join());
    assert.deepEqual(bad.map(([k]) => k), []);
  });

  test(`[${lang}] has no empty texts`, () => {
    assert.deepEqual([...cat].filter(([, v]) => !v.trim()).map(([k]) => k), []);
  });
}

test("every tool of every connector has a title in the catalog", () => {
  const cfg = {
    connectors: {
      shelly: { devices: [] },
      sensibo: { apiKey: "x" },
      solaredge: { apiKey: "x", siteId: "1" },
      switcher: { bridgeUrl: "http://x", devices: [] },
    },
  };
  const missing = buildTools(cfg, { dataDir: tmpdir() }).map((t) => `tool.${t.name}.title`).filter((k) => !source.has(k));
  assert.deepEqual(missing, []);
});

/**
 * Hebrew style: gender-neutral (docs/STYLE-he.md). Masculine-singular commands
 * like לחץ / בחר are not allowed. The list holds only unambiguous forms:
 * words like שמור or אשר also mean "stored" / "that", so they are not checked.
 */
const MASCULINE_COMMANDS = ["לחץ", "בחר", "הזן", "התקן", "הגדר", "הקלד", "היכנס", "בדוק", "שלח", "הוסף", "מחק"];

test("[he] no masculine-singular commands", () => {
  const he = loadCatalog("he");
  const hits = [...he].flatMap(([k, v]) =>
    v.split(/[^֐-׿]+/).filter((w) => MASCULINE_COMMANDS.includes(w)).map((w) => `${k}: ${w}`),
  );
  assert.deepEqual(hits, []);
});
