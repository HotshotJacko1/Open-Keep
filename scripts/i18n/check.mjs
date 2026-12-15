/**
 * Checks every translation against the text the code asks for.
 *
 *   node scripts/i18n/check.mjs             report, and fail if anything is wrong
 *   node scripts/i18n/check.mjs --missing de   print the missing entries for one language as JSON, to fill in
 *
 * Wrong means: text with no translation, a translation nothing uses any more,
 * a missing plural form, or {{values}} / <tags> that differ from the English.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const FUNCTIONS = new Set(["t", "msg", "translate", "inEnglish"]);

/** Every text the code translates: Map of English → { count, contexts }. */
export function collectTexts(srcDir) {
  const texts = new Map();
  const dynamic = [];
  const walk = (p) => {
    if (fs.statSync(p).isDirectory()) return fs.readdirSync(p).forEach((f) => walk(path.join(p, f)));
    if (!/\.tsx?$/.test(p) || /\.(test|d)\.tsx?$/.test(p) || /^i18n[\\/]/.test(path.relative(srcDir, p))) return;
    const sf = ts.createSourceFile(p, fs.readFileSync(p, "utf8"), ts.ScriptTarget.Latest, true);
    const literals = (n) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [n.text];
      if (ts.isConditionalExpression(n)) return [...literals(n.whenTrue), ...literals(n.whenFalse)];
      if (ts.isParenthesizedExpression(n)) return literals(n.expression);
      return [];
    };
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && FUNCTIONS.has(n.expression.text) && n.arguments[0]) {
        const found = literals(n.arguments[0]);
        const values = n.arguments[1] && ts.isObjectLiteralExpression(n.arguments[1]) ? n.arguments[1].properties : [];
        const value = (name) => values.find((v) => v.name?.getText(sf) === name);
        const context = value("context")?.initializer;
        for (const text of found) {
          const entry = texts.get(text) ?? { count: false, contexts: new Set() };
          if (value("count")) entry.count = true;
          if (context && ts.isStringLiteral(context)) entry.contexts.add(context.text);
          texts.set(text, entry);
        }
        if (!found.length && context) dynamic.push(context.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  };
  walk(srcDir);
  return { texts, dynamicContexts: new Set(dynamic) };
}

const placeholders = (s) => [...s.matchAll(/\{\{\s*(\w+)[^}]*\}\}|<\/?\w+>/g)].map((m) => (m[1] ? `{{${m[1]}}}` : m[0])).sort();

/** Problems with one language file, as sentences, and the entries it lacks. */
export function checkLanguage(code, translations, { texts, dynamicContexts }) {
  const problems = [];
  const missing = {};
  const known = new Set();
  const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
  for (const [text, { count, contexts }] of texts) {
    const keys = count ? forms.map((f) => `${text}_${f}`) : code === "en" ? [] : [text];
    for (const key of keys) {
      known.add(key);
      if (!(key in translations)) missing[key] = "";
    }
    // A context is optional: without its own entry the plain text is used.
    for (const c of [...contexts, ...dynamicContexts]) known.add(`${text}_${c}`);
  }
  for (const key of Object.keys(missing)) problems.push(`${code}: not translated: ${JSON.stringify(key)}`);
  for (const [key, value] of Object.entries(translations)) {
    if (!known.has(key)) { problems.push(`${code}: not used any more: ${JSON.stringify(key)}`); continue; }
    if (!value) { problems.push(`${code}: empty: ${JSON.stringify(key)}`); continue; }
    const want = placeholders(key);
    const have = placeholders(value);
    // "One habit" may leave the number out.
    const optional = /_(zero|one|two)$/.test(key) ? ["{{count}}"] : [];
    if (want.filter((p) => !optional.includes(p)).join() !== have.filter((p) => !optional.includes(p)).join()) {
      problems.push(`${code}: values or tags differ from the English: ${JSON.stringify(key)}`);
    }
  }
  return { problems, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const locales = path.join(root, "src/i18n/locales");
  const found = collectTexts(path.join(root, "src"));
  const load = (code) => JSON.parse(fs.readFileSync(path.join(locales, `${code}.json`), "utf8"));
  const only = process.argv.indexOf("--missing");
  if (only > 0) {
    const code = process.argv[only + 1];
    console.log(JSON.stringify(checkLanguage(code, load(code), found).missing, null, 2));
  } else {
    const codes = fs.readdirSync(locales).map((f) => f.replace(/\.json$/, ""));
    const problems = codes.flatMap((code) => checkLanguage(code, load(code), found).problems);
    problems.forEach((p) => console.log(p));
    console.log(`${found.texts.size} texts, ${codes.length} languages, ${problems.length} problems.`);
    process.exitCode = problems.length ? 1 : 0;
  }
}
