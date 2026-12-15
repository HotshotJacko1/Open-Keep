/**
 * Finds user-visible English in TypeScript/TSX and wraps it for translation.
 *
 *   node scripts/i18n/wrap.mjs <files or folders>           list what it would wrap, and what needs a person
 *   node scripts/i18n/wrap.mjs --write <files or folders>   wrap it
 *
 * It wraps what is certainly text: JSX text, text attributes and properties,
 * and the arguments of toast calls. Sentences broken up by {values} or tags,
 * template strings and any other string that reads like prose are listed under
 * MANUAL. It can be run again: text already inside t() or msg() is left alone.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ATTRS = new Set(["title", "summary", "label", "placeholder", "aria-label", "alt", "description", "subtitle", "hint", "confirmLabel", "cancelLabel", "body", "text", "heading", "message", "actionLabel", "emptyText", "ariaLabel", "primaryLabel", "secondaryLabel"]);
const PROPS = new Set([...ATTRS, "note", "detail", "blurb"]);
const CALLS = new Set(["showError", "showSuccess", "showLoading", "toast", "toast.success", "toast.error", "toast.loading", "toast.info", "toast.warning", "toast.message", "window.confirm"]);
const IMPORT_FROM = "@/i18n";

const args = process.argv.slice(2);
const write = args.includes("--write");
const files = args.filter((a) => a !== "--write").flatMap(function walk(p) {
  if (fs.statSync(p).isDirectory()) return fs.readdirSync(p).flatMap((f) => walk(path.join(p, f)));
  return /\.tsx?$/.test(p) && !/\.(test|d)\.tsx?$/.test(p) && !/[\\/](ui|i18n)[\\/]/.test(p) ? [p] : [];
});

const hasWord = (s) => /\p{L}{2,}/u.test(s);
const isProse = (s) => hasWord(s) && (/^[A-Z“"'…]/.test(s.trim()) || /\p{L}\s+\p{L}/u.test(s));
// What JSX renders for a run of text: lines trimmed and joined with one space.
const jsxText = (raw) => {
  const lines = raw.split(/\r?\n/);
  return lines.map((l, i) => (i ? l.replace(/^[ \t]+/, "") : l)).map((l, i) => (i < lines.length - 1 ? l.replace(/[ \t]+$/, "") : l)).filter(Boolean).join(" ");
};
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", mdash: "—", ndash: "–", hellip: "…", middot: "·" };
const decode = (s) => s.replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));

let wrapped = 0;
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const manual = [];
  const used = new Set();
  const at = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const inFunction = (n) => { for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) return true; return false; };
  const nameOf = (n) => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : "");
  const wrap = (n, text = n.text) => {
    const fn = inFunction(n) ? "t" : "msg";
    used.add(fn);
    edits.push([n.getStart(sf), n.getEnd(), `${fn}(${JSON.stringify(text)})`, at(n)]);
  };
  // Strings an expression can evaluate to: a ? "x" : "y", a ?? "x", a || "x".
  const leaves = (n, fn) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (hasWord(n.text)) fn(n); }
    else if (ts.isConditionalExpression(n)) { leaves(n.whenTrue, fn); leaves(n.whenFalse, fn); }
    else if (ts.isParenthesizedExpression(n)) leaves(n.expression, fn);
    else if (ts.isBinaryExpression(n) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(n.operatorToken.kind)) {
      if (n.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) leaves(n.left, fn);
      leaves(n.right, fn);
    } else if (ts.isTemplateExpression(n) && (hasWord(n.head.text) || n.templateSpans.some((s) => hasWord(s.literal.text)))) manual.push([at(n), n.getText(sf)]);
    else visit(n);
  };
  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return;
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText(sf);
      if (callee === "t" || callee === "msg" || callee.startsWith("console.")) return;
      if (CALLS.has(callee) && n.arguments[0]) { leaves(n.arguments[0], wrap); n.arguments.slice(1).forEach(visit); return; }
    }
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const kids = n.children.filter((c) => !(ts.isJsxText(c) && !jsxText(c.text).trim()));
      const texts = kids.filter((c) => ts.isJsxText(c) && hasWord(decode(c.text)));
      const iconOnly = (c) => ts.isJsxSelfClosingElement(c);
      if (texts.length && kids.every((c) => texts.includes(c) || iconOnly(c)) && texts.length === 1) {
        const text = decode(jsxText(texts[0].text));
        const core = text.trim();
        used.add("t");
        edits.push([texts[0].getFullStart(), texts[0].getEnd(), texts[0].text.replace(/^(\s*)[\s\S]*?(\s*)$/, (_, a, b) => `${/\n/.test(a) ? a : a && '{" "}'}{t(${JSON.stringify(core)})}${/\n/.test(b) ? b : b && '{" "}'}`), at(texts[0])]);
      } else if (texts.length) manual.push([at(n), n.getText(sf).replace(/\s+/g, " ")]);
      if (ts.isJsxElement(n)) visit(n.openingElement);
      n.children.forEach((c) => { if (!ts.isJsxText(c)) visit(c); });
      return;
    }
    if (ts.isJsxExpression(n) && n.expression && !ts.isJsxAttribute(n.parent)) { leaves(n.expression, (s) => wrap(s)); return; }
    if (ts.isJsxAttribute(n)) {
      if (!n.initializer) return;
      if (ATTRS.has(n.name.getText(sf))) {
        if (ts.isStringLiteral(n.initializer)) {
          if (!hasWord(n.initializer.text)) return;
          used.add("t");
          edits.push([n.initializer.getStart(sf), n.initializer.getEnd(), `{t(${JSON.stringify(decode(n.initializer.text))})}`, at(n)]);
        } else if (n.initializer.expression) leaves(n.initializer.expression, wrap);
      } else if (!ts.isStringLiteral(n.initializer) && n.name.getText(sf) !== "className") visit(n.initializer);
      return;
    }
    if (ts.isPropertyAssignment(n)) {
      if (PROPS.has(nameOf(n.name))) { leaves(n.initializer, wrap); return; }
      visit(n.initializer);
      return;
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && isProse(n.text)) { manual.push([at(n), n.getText(sf)]); return; }
    if (ts.isTemplateExpression(n)) {
      if (isProse([n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join("X"))) manual.push([at(n), n.getText(sf)]);
      n.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!edits.length && !manual.length) continue;
  console.log(`\n== ${file}  (${edits.length} wrapped, ${manual.length} manual)`);
  if (!write) edits.forEach(([, , text, line]) => console.log(`  ${line}: ${text.trim()}`));
  manual.forEach(([line, text]) => console.log(`  MANUAL ${line}: ${text.slice(0, 400)}`));
  wrapped += edits.length;
  if (!write || !edits.length) continue;
  let out = src;
  for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, from) + text + out.slice(to);
  const existing = out.match(/^import \{([^}]*)\} from "@\/i18n";$/m);
  const names = [...new Set([...(existing?.[1].split(",").map((s) => s.trim()).filter(Boolean) ?? []), ...used])].sort();
  const line = `import { ${names.join(", ")} } from "${IMPORT_FROM}";`;
  if (existing) out = out.replace(existing[0], line);
  else {
    const imports = sf.statements.filter(ts.isImportDeclaration);
    const first = imports.find((i) => i.moduleSpecifier.text.startsWith("@/") || i.moduleSpecifier.text.startsWith(".")) ?? imports.at(-1);
    const pos = first ? first.getStart(sf) : 0;
    out = `${out.slice(0, pos)}${line}\n${out.slice(pos)}`;
  }
  fs.writeFileSync(file, out);
}
console.log(`\n${wrapped} strings ${write ? "wrapped" : "to wrap"}.`);
