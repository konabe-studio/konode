import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { t, plural, isolate } from "@/lib/utils/i18n";

// The catalogues are data, and nothing type-checks them. `chrome.i18n.getMessage` answers
// an unknown key with an EMPTY STRING, so the native failure is a label that silently
// vanishes — invisible in a screenshot, invisible in review, and it only shows up in the
// one language nobody on the project reads. These tests are the actual safety net; the
// `t()` wrapper falling back to the key name is only the second line of defence.

const LOCALES_DIR = resolve(__dirname, "../../../public/_locales");
const SRC_DIR = resolve(__dirname, "../../");

type Entry = { message: string; placeholders?: Record<string, { content: string }> };
type Catalogue = Record<string, Entry>;

function catalogue(lang: string): Catalogue {
  return JSON.parse(readFileSync(join(LOCALES_DIR, lang, "messages.json"), "utf8")) as Catalogue;
}

const languages = readdirSync(LOCALES_DIR).sort();
const en = catalogue("en");

/**
 * Languages Konode SHIPS as finished, as opposed to languages that merely exist.
 *
 * Completeness is a promise about the release, not about the folder. Translations are open
 * to volunteers through Weblate, which puts a language in the repository the moment
 * somebody starts it — so a half-finished `fr` is the normal, healthy state of work in
 * progress, and failing the build over it would only teach us to reject the contribution.
 *
 * Every OTHER rule below still applies to every language: no invented keys, no dropped
 * placeholders. Those are correctness. Only the "finish it" rule is a policy, and the bar
 * it sets is completeness: 100% of the English keys, translated by someone who speaks the
 * language.
 *
 * It used to also require that the maintainer could read the language and vouch for it,
 * which was a bar only en/hu/de could ever clear and which would have held finished work
 * out of a release for no reason anyone could act on. Weblate's translators are native
 * speakers and their work is reviewable there by other speakers, which is a better check
 * than a maintainer squinting at a language they don't read.
 *
 * Adding a language to that file is the last step of shipping it.
 *
 * The list lives in shipped-languages.json rather than here because the packaging scripts
 * need the same answer: they drop every unshipped locale from the zip, so a language that
 * counts as shipped for this test and a language that reaches users would otherwise be two
 * lists to keep in agreement, and the failure would be silent in both directions.
 */
const SHIPPED = JSON.parse(
  readFileSync(resolve(__dirname, "../../../shipped-languages.json"), "utf8")
) as string[];

/**
 * Every `.ts`/`.tsx` file under src/ that could ASK for a message — tests excluded, and
 * i18n.ts itself excluded because it is the implementation, not a call site: `plural()`
 * builds its key with `t(`${base}_${count === 1 ? "one" : "other"}`)`, and reading that as
 * a call site made the scan believe the source wanted messages named "one" and "other".
 */
function sourceFiles(dir = SRC_DIR): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.") && e.name !== "i18n.ts") out.push(p);
  }
  return out;
}

/**
 * The argument text of every `fn(` call in one file, up to the first `)`.
 *
 * Matching `t("literal")` alone was not enough: a conditional message is written
 * `t(cond ? "a" : "b")`, and the first version of this scan reported all sixteen of those
 * keys as dead. Reading the whole argument span finds both branches. A span that stops
 * early on a nested call — `t(String(n))` — simply contains no key literal, which is the
 * right answer for it anyway.
 */
function callSpans(src: string, fn: string): string[] {
  const spans: string[] = [];
  for (const m of src.matchAll(new RegExp(`\\b${fn}\\(`, "g"))) {
    const from = m.index + m[0].length;
    const end = src.indexOf(")", from);
    if (end > from) spans.push(src.slice(from, end));
  }
  return spans;
}

/** Keys the source ASKS FOR: literals inside a `t()` or `plural()` call. */
function keysUsedInSource(): Map<string, string> {
  const found = new Map<string, string>(); // key → the file that wants it
  const literal = /"([A-Za-z0-9_@]+)"/g;
  for (const file of sourceFiles()) {
    const src = readFileSync(file, "utf8");
    for (const span of callSpans(src, "t"))
      for (const m of span.matchAll(literal)) found.set(m[1], file);
    for (const span of callSpans(src, "plural"))
      for (const m of span.matchAll(literal)) {
        found.set(`${m[1]}_one`, file);
        found.set(`${m[1]}_other`, file);
      }
  }
  return found;
}

/** Whether a key appears anywhere in the source as a bare string literal. */
function appearsInSource(key: string): boolean {
  const needle = `"${key}"`;
  return sourceFiles().some((f) => readFileSync(f, "utf8").includes(needle));
}

describe("the English catalogue is the contract", () => {
  it("has a message for every key the source asks for by name", () => {
    const missing = [...keysUsedInSource()]
      .filter(([key]) => !en[key])
      .map(([key, file]) => `${key} (wanted by ${file.replace(SRC_DIR, "src")})`);

    expect(missing).toEqual([]);
  });

  it("has no message the source never asks for", () => {
    // Keys built at runtime (`status_${status}`, `datatype_${type}`) can't be seen by the
    // scan above, so they are listed here on purpose: naming them is what makes a genuinely
    // dead string stand out instead of hiding behind a template literal.
    const builtAtRuntime = [
      "extension_name",        // used by the manifest (and IS the store listing title)
      "extension_description", // used by the manifest, not by any .ts file
      "status_idle", "status_syncing", "status_success", "status_error", "status_conflict",
      "datatype_bookmarks", "datatype_history", "datatype_sessions", "datatype_extensions",
      "stream_off", "stream_syncing", "stream_pending", "stream_never", "stream_stale", "stream_synced",
      // `t(p.descKey)` / `t(p.noteKey)` — the key comes from the provider table, so the
      // scan sees a variable. storage-providers.test.ts is what proves each one resolves.
      "provider_gdrive_desc", "provider_nextcloud_desc", "provider_nextcloud_note",
      "provider_pcloud_desc", "provider_pcloud_note", "provider_koofr_desc", "provider_koofr_note",
      "provider_fastmail_desc", "provider_fastmail_note", "provider_github_desc", "provider_webdav_desc",
      // `t(`datatype_${key}_desc`)` — the setup wizard and Settings share these.
      "datatype_bookmarks_desc", "datatype_sessions_desc", "datatype_history_desc", "datatype_extensions_desc",
      // Read through tParts(), which takes the key as an argument rather than a literal.
      "provider_syncing_to", "onb_plaintext_note", "onb_done_subtitle",
      // Asked for by applyDocumentLanguage(), which lives in i18n.ts, the one file
      // sourceFiles() skips, so no scan can ever see this call.
      "locale_bcp47",
    ];
    // Looser than the check above on purpose: this one hunts DEAD strings, so a key counts
    // as alive if it is named in a t()/plural() call (which expands `_one`/`_other`, since
    // neither ever appears as a whole literal), OR written as a bare literal anywhere at
    // all, OR listed above. Being strict here would only teach us to pad that list.
    const known = new Set([...builtAtRuntime, ...keysUsedInSource().keys()]);
    expect(Object.keys(en).filter((k) => !known.has(k) && !appearsInSource(k))).toEqual([]);
  });

  it("declares a placeholder for every $NAME$ it interpolates", () => {
    const broken: string[] = [];
    for (const [key, entry] of Object.entries(en)) {
      const named = [...entry.message.matchAll(/\$([A-Z_]+)\$/g)].map((m) => m[1].toLowerCase());
      const declared = Object.keys(entry.placeholders ?? {}).map((n) => n.toLowerCase());
      for (const n of named) if (!declared.includes(n)) broken.push(`${key}: $${n.toUpperCase()}$`);
    }
    expect(broken).toEqual([]);
  });
});

describe("the locale directory names", () => {
  it("uses Chrome's locale codes, not BCP 47", () => {
    // A directory whose name Chrome doesn't recognise is not an error anywhere. Chrome
    // ignores it and serves `default_locale` instead, so the language simply never appears
    // and nothing says why. Simplified Chinese arrived from Weblate as `zh_Hans`, which is
    // correct BCP 47 and which Chrome has never accepted: 308 translated strings reached
    // nobody, and the Web Store offered no Chinese listing language because as far as it
    // could tell the extension had no Chinese. It wants `zh_CN`.
    //
    // Checking the SHAPE rather than listing every locale Chrome supports: the list is
    // long and would rot, while the shape is what BCP 47 actually breaks. Chrome takes a
    // 2-3 letter language, optionally an underscore and a 2-letter uppercase region, plus
    // `es_419` (Latin American Spanish). BCP 47 adds a script subtag — `Hans`, `Hant`,
    // `Latn`, `Cyrl` — and that is exactly what Chrome drops on the floor.
    const chromeShaped = /^[a-z]{2,3}(_([A-Z]{2}|419))?$/;
    expect(languages.filter((l) => !chromeShaped.test(l))).toEqual([]);
  });
});

describe("locale_bcp47", () => {
  it("is the BCP 47 form of the directory it sits in", () => {
    // This key is not a sentence, it is the value written into <html lang>, and it is the
    // only string in the catalogue whose CONTENT has to match the folder around it.
    //
    // It exists because the browser's own answer is the wrong one. i18n.getUILanguage()
    // reports the BROWSER's language, not the catalogue that answered: set to French, it
    // says "fr" while chrome.i18n serves English per message and the user reads English.
    // Labelling that page "fr" is how you invite Chrome to machine-translate it, which is
    // the failure this whole mechanism exists to prevent (#36). Reading the tag from the
    // catalogue means it can only ever name the language actually on screen.
    //
    // Which puts the weight on the translator, and it is the one string where a faithful
    // translation is a bug: "en" copied along with the file, "zh-Hans" for the script
    // rather than the region, or the word itself rendered into the language. Every one of
    // those mislabels the page and none of them looks wrong in Weblate. The directory name
    // already holds the right answer, in Chrome's underscore spelling. This is the same
    // identity in BCP 47's hyphenated one, so the folder is what it gets checked against.
    //
    // A language that hasn't reached the key yet is skipped, like everywhere else: the
    // English fallback is "en", which is exactly what a mostly-English page should say.
    const wrong: string[] = [];
    for (const lang of languages) {
      const declared = catalogue(lang).locale_bcp47?.message;
      if (declared === undefined) continue;
      const want = lang.replace("_", "-");
      if (declared !== want) wrong.push(`${lang}: says "${declared}", should be "${want}"`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("extension_description", () => {
  it("stays within Chrome's 132-character limit in every language", () => {
    // The manifest's description is the store summary: the Web Store shows it, and Edge
    // Add-ons takes its short description from the package with no field to override it.
    // Chrome documents 132 characters as the most it may be, the strictest of the three
    // stores (AMO allows 250), and naming the storage backends keeps this string close to
    // that edge in every language. Counted in code points, so a Chinese character is one.
    const tooLong: string[] = [];
    for (const lang of languages) {
      const message = catalogue(lang).extension_description?.message;
      if (message === undefined) continue;
      const length = [...message].length;
      if (length > 132) tooLong.push(`${lang}: ${length} characters`);
    }
    expect(tooLong).toEqual([]);
  });
});

describe.each(languages.filter((l) => l !== "en"))("the %s catalogue", (lang) => {
  const other = catalogue(lang);

  it.runIf(SHIPPED.includes(lang))("translates every English key", () => {
    // chrome.i18n falls back to English per message, so a gap is not a crash. This is the
    // one rule that only binds SHIPPED languages: for those it is how a translator learns
    // that a release added strings, and how the maintainer knows the screen is not half
    // English. For a language still being worked on, a gap is just work in progress.
    expect(Object.keys(en).filter((k) => !other[k])).toEqual([]);
  });

  it("invents no key English doesn't have", () => {
    // A key here that English lacks is unreachable: the source only ever asks by name.
    expect(Object.keys(other).filter((k) => !en[k])).toEqual([]);
  });

  it("keeps every placeholder, so no interpolated value goes missing", () => {
    // The classic translation loss: the sentence survives, `$COUNT$` doesn't, and the
    // count silently disappears from the screen. The mirror case is just as bad and reads
    // worse: a `$NAME$` English never had is declared nowhere, so nothing substitutes it
    // and the raw `$NAME$` ships to the screen. Both are what this hunts.
    //
    // Two things deliberately DON'T count as broken, because neither loses a value and
    // failing over them cost us more than it ever caught:
    //
    // A key this language hasn't translated yet. chrome.i18n falls back per message, so an
    // absent key renders the whole English string, `$COUNT$` included — nothing is lost.
    // Counting those failed the build over every unfinished language, which is the state
    // the SHIPPED note above calls normal and healthy, and buried any real break under a
    // wall of them: of 22 reported on the first Weblate contribution, 21 were this.
    //
    // The same placeholder used more than once. getMessage substitutes EVERY occurrence,
    // so repeating one is a normal thing to need — zh_CN names the region twice because
    // that is how the sentence works in Chinese — and it interpolates correctly both
    // times. What matters is WHICH placeholders appear, not how often, so compare sets.
    const names = (s: string) => new Set([...s.matchAll(/\$([A-Z_]+)\$/g)].map((m) => m[1]));
    const broken: string[] = [];
    for (const [key, entry] of Object.entries(en)) {
      const translated = other[key]?.message;
      if (translated === undefined) continue;
      const want = names(entry.message);
      const got = names(translated);
      const lost = [...want].filter((n) => !got.has(n));
      const invented = [...got].filter((n) => !want.has(n));
      if (lost.length) broken.push(`${key}: dropped $${lost.join("$, $")}$`);
      if (invented.length) broken.push(`${key}: invented $${invented.join("$, $")}$`);
    }
    expect(broken).toEqual([]);
  });
});

describe("t() and plural()", () => {
  it("returns the message, with substitutions applied", () => {
    expect(t("popup_sync_now")).toBe("Sync now");
    expect(t("popup_recovery_notice", "412")).toContain("(412 bookmarks)");
  });

  it("shows the key rather than nothing when a message is missing", () => {
    // A blank label is the failure that reaches users; an ugly key is the one that gets
    // reported. This is deliberately not an empty string.
    expect(t("no_such_key_anywhere")).toBe("no_such_key_anywhere");
  });

  it("picks the singular form only for exactly one", () => {
    expect(plural("popup_tabs", 1)).toBe("1 tab");
    expect(plural("popup_tabs", 2)).toBe("2 tabs");
    expect(plural("popup_tabs", 0)).toBe("0 tabs");
  });

  it("isolate() wraps a substituted name in invisible bidi isolation marks", () => {
    // A right-to-left name must not drag the sentence's punctuation into its own run.
    expect(isolate("מחשב 2")).toBe("⁨מחשב 2⁩");
    expect(t("opt_blocked_from", isolate("מחשב 2"))).toBe("Asked for by ⁨מחשב 2⁩.");
  });
});
