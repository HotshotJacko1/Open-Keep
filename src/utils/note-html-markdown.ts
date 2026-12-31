// Copyright (c) 2026. Licensed under AGPLv3.
import MarkdownIt from "markdown-it";
import { looksLikeHtml } from "@/utils/note-markdown-format";

/**
 * Turns a text note's HTML into Markdown for export, and Markdown back into
 * note HTML on import. Loaded only when one of those runs: it brings a parser.
 *
 * Both directions go through the same small model (Block), read from HTML by
 * readBlocks and from Markdown by parseMarkdown. That is what makes the export
 * safe: noteContentToMarkdown parses what it wrote and compares the models,
 * and a note that would come back different is exported as its HTML instead.
 *
 * One line in a note is one line of Markdown. Notes show no gap between two
 * paragraphs and an empty paragraph as a blank line, so a line ends in a hard
 * break and a blank line is a blank line.
 */

type Mark = "bold" | "italic" | "strike" | "underline" | "mark" | "sub" | "sup" | "code";

interface Run {
  text: string;
  marks: Mark[];
  href?: string;
}

type Block =
  | { type: "line"; runs: Run[] }
  | { type: "blank" }
  | { type: "heading"; level: number; lines: Run[][] }
  | { type: "quote"; blocks: Block[] }
  | { type: "list"; ordered: boolean; start: number; items: Block[][] }
  | { type: "code"; text: string; lang: string }
  | { type: "rule" };

/** Outermost first, the order marks are nested in when written. */
const MARKS: { mark: Mark; tag: string; delimiter?: string }[] = [
  { mark: "bold", tag: "strong", delimiter: "**" },
  { mark: "italic", tag: "em", delimiter: "*" },
  { mark: "strike", tag: "s", delimiter: "~~" },
  // Markdown has no underline, highlight, sub- or superscript; the tags are
  // what other Markdown apps show too.
  { mark: "underline", tag: "u" },
  { mark: "mark", tag: "mark" },
  { mark: "sub", tag: "sub" },
  { mark: "sup", tag: "sup" },
  { mark: "code", tag: "code" },
];

const MARK_FOR_TAG: Record<string, Mark> = {
  strong: "bold", b: "bold",
  em: "italic", i: "italic",
  s: "strike", strike: "strike", del: "strike",
  u: "underline", ins: "underline",
  mark: "mark", sub: "sub", sup: "sup", code: "code",
};

const CONTAINER_TAGS = new Set([
  "div", "section", "article", "li", "table", "thead", "tbody", "tfoot", "tr",
  "details", "summary", "figure", "figcaption", "dl", "dt", "dd", "center",
]);
const DROPPED_TAGS = new Set(["script", "style", "template", "title"]);
const OTHER_TAGS = [
  "p", "br", "hr", "pre", "blockquote", "ul", "ol", "a", "img", "span", "font", "small", "td", "th",
  "h1", "h2", "h3", "h4", "h5", "h6",
];
/** Anything else in angle brackets, such as "<name>", is text someone typed. */
const KNOWN_TAGS = new Set([
  ...Object.keys(MARK_FOR_TAG), ...CONTAINER_TAGS, ...DROPPED_TAGS, ...OTHER_TAGS,
]);

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const isStructural = (block: Block): boolean => block.type !== "line" && block.type !== "blank";

const trimBlanks = (blocks: Block[]): Block[] => {
  let start = 0;
  let end = blocks.length;
  while (start < end && blocks[start].type === "blank") start++;
  while (end > start && blocks[end - 1].type === "blank") end--;
  return blocks.slice(start, end);
};

/** A finished line: spaces at its end can't be seen, and only spaces is blank. */
const toLine = (runs: Run[]): Block => {
  const kept = runs.map((run) => ({ ...run }));
  while (kept.length > 0) {
    const last = kept[kept.length - 1];
    last.text = last.text.trimEnd();
    if (last.text !== "") break;
    kept.pop();
  }
  return kept.length > 0 ? { type: "line", runs: kept } : { type: "blank" };
};

// ── HTML → model ────────────────────────────────────────────────────────

/** `inline`: the nodes are the inside of one paragraph, so spaces count. */
const readBlocks = (nodes: Iterable<Node>, inline = false): Block[] => {
  const out: Block[] = [];
  let runs: Run[] = [];
  let endedInBreak = false;

  const endLine = () => {
    out.push(toLine(runs));
    runs = [];
  };
  const flush = () => {
    if (runs.length > 0) endLine();
    endedInBreak = false;
  };
  const addText = (text: string, marks: Mark[], href?: string) => {
    if (text === "") return;
    endedInBreak = false;
    runs.push({ text, marks, href });
  };

  const walk = (node: Node, marks: Mark[], href: string | undefined, inParagraph: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      if (inParagraph) {
        addText(text.replace(/\s*[\r\n]+\s*/g, " "), marks, href);
        return;
      }
      // Between blocks: the whitespace of the file's own layout.
      if (runs.length === 0 && /^[ \t\r\n]*$/.test(text)) return;
      text.split(/\r\n|\r|\n/).forEach((part, index) => {
        if (index > 0) endLine();
        addText(part, marks, href);
      });
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toLowerCase();
    const children = Array.from(node.childNodes);

    if (DROPPED_TAGS.has(tag)) return;
    if (tag === "br") {
      endLine();
      endedInBreak = true;
      return;
    }
    if (tag === "p" || CONTAINER_TAGS.has(tag)) {
      flush();
      const before = out.length;
      children.forEach((child) => walk(child, marks, href, tag === "p"));
      const added = out.length - before;
      if (runs.length > 0) flush();
      else if (tag === "p" && added === 0) out.push({ type: "blank" });
      else if (endedInBreak && !(added === 1 && out[before].type === "blank")) out.push({ type: "blank" });
      endedInBreak = false;
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      flush();
      const inner = readBlocks(children, true);
      if (inner.some(isStructural)) {
        out.push(...inner);
      } else {
        out.push({
          type: "heading",
          level: Number(tag[1]),
          lines: trimBlanks(inner).map((block) => (block.type === "line" ? block.runs : [])),
        });
      }
      return;
    }
    if (tag === "blockquote") {
      flush();
      out.push({ type: "quote", blocks: trimBlanks(readBlocks(children)) });
      return;
    }
    if (tag === "ul" || tag === "ol") {
      flush();
      const items: Block[][] = [];
      for (const child of children) {
        const isItem = child instanceof Element && child.tagName === "LI";
        const blocks = trimBlanks(readBlocks(isItem ? child.childNodes : [child]));
        if (isItem || (blocks.length > 0 && items.length === 0)) items.push(blocks);
        // A list placed straight inside a list belongs to the item above it.
        else items[items.length - 1]?.push(...blocks);
      }
      const start = tag === "ol" ? Number.parseInt(node.getAttribute("start") ?? "1", 10) : 1;
      if (items.length > 0) {
        out.push({ type: "list", ordered: tag === "ol", start: start >= 0 ? start : 1, items });
      }
      return;
    }
    if (tag === "pre") {
      flush();
      const copy = node.cloneNode(true) as Element;
      copy.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
      const lang = /(?:^|\s)language-([\w+#.-]+)/.exec(node.querySelector("code")?.className ?? "");
      out.push({
        type: "code",
        text: (copy.textContent ?? "").replace(/\r\n?/g, "\n").replace(/\n$/, ""),
        lang: lang?.[1] ?? "",
      });
      return;
    }
    if (tag === "hr") {
      flush();
      out.push({ type: "rule" });
      return;
    }
    if (tag === "img") {
      // Notes keep images as attachments, so one in the text becomes a link.
      const src = node.getAttribute("src") ?? "";
      const link = /^https?:/i.test(src) ? src : undefined;
      addText(node.getAttribute("alt") || link || "", marks, href ?? link);
      return;
    }

    const mark = MARK_FOR_TAG[tag];
    const innerMarks = mark && !marks.includes(mark) ? [...marks, mark] : marks;
    const innerHref = tag === "a" ? node.getAttribute("href") || href : href;
    children.forEach((child) => walk(child, innerMarks, innerHref, inParagraph));
    if (tag === "td" || tag === "th") addText(" ", marks, href);
  };

  for (const node of nodes) walk(node, [], undefined, inline);
  flush();
  return out;
};

/** Parsed in a <template>, which is inert: nothing loads and nothing runs. */
const parseHtml = (html: string): DocumentFragment => {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
};

// ── Markdown → model ────────────────────────────────────────────────────

const keepTypedTags = (html: string): string =>
  html.replace(/<\/?([a-z][a-z0-9-]*)[^>]*>/gi, (match, tag: string) =>
    KNOWN_TAGS.has(tag.toLowerCase()) ? match : escapeHtml(match));

const createParser = () => {
  const md = new MarkdownIt({ html: true, breaks: true, linkify: true });
  // Notes have no tables, so a table stays as its lines of text. A reference
  // definition ("[todo]: call Bob") would vanish from the note.
  md.disable(["table", "reference"]);
  // Only full web addresses; not "example.com" or "//comment".
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  for (const schema of ["//", "ftp:", "mailto:"]) md.linkify.add(schema, null);
  // Addresses stay as written instead of being percent-encoded.
  md.normalizeLink = (url) => url;
  md.normalizeLinkText = (url) => url;
  md.renderer.rules.softbreak = () => "<br>";
  md.renderer.rules.hardbreak = () => "<br>";
  md.renderer.rules.html_inline = (tokens, index) => keepTypedTags(tokens[index].content);
  return md;
};

type Parser = ReturnType<typeof createParser>;
let sharedParser: Parser | undefined;
const parser = (): Parser => (sharedParser ??= createParser());

type Token = ReturnType<Parser["parse"]>[number];

const readInline = (token: Token): Block[] => {
  const md = parser();
  const html = md.renderer.render(token.children ?? [], md.options, {});
  return readBlocks(parseHtml(html).childNodes, true);
};

const parseMarkdown = (markdown: string): Block[] => {
  const source = markdown.replace(/\r\n?/g, "\n");
  const sourceLines = source.split("\n");
  const tokens = parser().parse(source, {});
  let index = 0;

  const readUntil = (closeType: string | null): Block[] => {
    const out: Block[] = [];
    let previousStart = -1;

    /** Adds what one token made, with the blank lines the file has above it. */
    const add = (blocks: Block[], startLine: number) => {
      if (blocks.length === 0) return;
      if (out.length > 0) {
        let blanks = 0;
        for (let l = startLine - 1; l > previousStart && /^[\s>]*$/.test(sourceLines[l]); l--) blanks++;
        // The one next to a heading, list and so on only separates them.
        if (isStructural(out[out.length - 1]) || isStructural(blocks[0])) blanks = Math.max(0, blanks - 1);
        for (let n = 0; n < blanks; n++) out.push({ type: "blank" });
      }
      out.push(...blocks);
      previousStart = startLine;
    };

    while (index < tokens.length) {
      const token = tokens[index++];
      if (token.type === closeType) break;
      const line = token.map?.[0] ?? 0;
      switch (token.type) {
        case "paragraph_open":
          add(readInline(tokens[index]), line);
          index += 2;
          break;
        case "heading_open": {
          const lines = trimBlanks(readInline(tokens[index])).map((b) => (b.type === "line" ? b.runs : []));
          add([{ type: "heading", level: Number(token.tag[1]), lines }], line);
          index += 2;
          break;
        }
        case "blockquote_open":
          add([{ type: "quote", blocks: trimBlanks(readUntil("blockquote_close")) }], line);
          break;
        case "bullet_list_open":
        case "ordered_list_open": {
          const ordered = token.type === "ordered_list_open";
          const items: Block[][] = [];
          while (tokens[index].type === "list_item_open") {
            index++;
            items.push(trimBlanks(readUntil("list_item_close")));
          }
          index++; // the list's own closing token
          add([{ type: "list", ordered, start: Number(token.attrGet("start") ?? 1), items }], line);
          break;
        }
        case "fence":
        case "code_block":
          add([{
            type: "code",
            text: token.content.replace(/\n$/, ""),
            lang: /^[\w+#.-]+/.exec(token.info.trim())?.[0] ?? "",
          }], line);
          break;
        case "hr":
          add([{ type: "rule" }], line);
          break;
        case "html_block":
          add(trimBlanks(readBlocks(parseHtml(keepTypedTags(token.content)).childNodes)), line);
          break;
      }
    }
    return out;
  };

  return trimBlanks(readUntil(null));
};

// ── Model → HTML ────────────────────────────────────────────────────────

const runsToHtml = (runs: Run[]): string =>
  runs.map((run) => {
    let html = escapeHtml(run.text);
    for (let i = MARKS.length - 1; i >= 0; i--) {
      if (run.marks.includes(MARKS[i].mark)) html = `<${MARKS[i].tag}>${html}</${MARKS[i].tag}>`;
    }
    return run.href ? `<a href="${escapeHtml(run.href)}">${html}</a>` : html;
  }).join("");

const blocksToHtml = (blocks: Block[]): string =>
  blocks.map((block) => {
    switch (block.type) {
      case "line": return `<p>${runsToHtml(block.runs)}</p>`;
      case "blank": return "<p></p>";
      case "heading": return `<h${block.level}>${block.lines.map(runsToHtml).join("<br>")}</h${block.level}>`;
      case "quote": return `<blockquote>${blocksToHtml(block.blocks) || "<p></p>"}</blockquote>`;
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : "";
        const items = block.items.map((item) => `<li>${blocksToHtml(item) || "<p></p>"}</li>`).join("");
        return `<${tag}${start}>${items}</${tag}>`;
      }
      case "code": {
        const lang = block.lang ? ` class="language-${escapeHtml(block.lang)}"` : "";
        return `<pre><code${lang}>${escapeHtml(block.text)}</code></pre>`;
      }
      case "rule": return "<hr>";
    }
  }).join("");

// ── Model → Markdown ────────────────────────────────────────────────────

const WEB_ADDRESS = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'"()[\]{}*_~`\\]/gi;
const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Escapes only what Markdown would act on, so ordinary text stays readable. */
const escapeWords = (text: string): string => {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const before = text[i - 1] ?? "";
    const after = text[i + 1] ?? "";
    let special = false;
    switch (char) {
      case "`":
      case "[": special = true; break;
      case "\\": special = after === "" || /[!-/:-@[-`{-~]/.test(after); break;
      case "*": special = !(before === " " && after === " "); break;
      case "_": special = !(WORD_CHAR.test(before) && WORD_CHAR.test(after)); break;
      case "~": special = before === "~" || after === "~" || before === "" || after === ""; break;
      case "<": special = after === "" || /[a-z/!?]/i.test(after); break;
      case "&": special = /^&(#|[a-z0-9]+;)/i.test(text.slice(i, i + 40)); break;
    }
    out += special ? `\\${char}` : char;
  }
  return out;
};

const escapeText = (text: string): string => {
  let out = "";
  let last = 0;
  for (const match of text.matchAll(WEB_ADDRESS)) {
    // <address> keeps an address whole: a "_" or "*" in it needs no escaping.
    out += `${escapeWords(text.slice(last, match.index))}<${match[0]}>`;
    last = match.index + match[0].length;
  }
  return out + escapeWords(text.slice(last));
};

const codeSpan = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim() !== "") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
};

const linkTo = (href: string, text: string, label: string): string => {
  if (text === href && /^https?:\/\/[^\s<>]+$/i.test(href)) return `<${href}>`;
  const target = href.replace(/[\\<>&]/g, "\\$&");
  return /[\s()\\<>]/.test(href) ? `[${label}](<${target}>)` : `[${label}](${target})`;
};

/** `tagsOnly` writes <strong> for ** and so on, for places ** doesn't work. */
const writeRuns = (runs: Run[], tagsOnly: boolean, depth = -1): string => {
  if (depth === MARKS.length) return runs.map((run) => escapeText(run.text)).join("");

  const valueAt = (run: Run) => (depth === -1 ? run.href : run.marks.includes(MARKS[depth].mark));
  let out = "";
  for (let i = 0; i < runs.length;) {
    let end = i + 1;
    while (end < runs.length && valueAt(runs[end]) === valueAt(runs[i])) end++;
    const group = runs.slice(i, end);
    const value = valueAt(runs[i]);
    const text = group.map((run) => run.text).join("");
    i = end;

    if (value && depth === -1) {
      // A link's text can hold neither another link nor a bare "]".
      const label = group.map((run) => ({ ...run, text: run.text }));
      const written = writeRuns(label, tagsOnly, 0).replace(/<(https?:\/\/[^\s<>]+)>/gi, (_, url) => escapeWords(url));
      if (out.endsWith("!")) out = `${out.slice(0, -1)}\\!`;
      out += linkTo(value as string, text, written.replace(/\\?\]/g, "\\]"));
    } else if (value && MARKS[depth].mark === "code") {
      out += codeSpan(text);
    } else if (value) {
      const { tag, delimiter } = MARKS[depth];
      const inner = writeRuns(group, tagsOnly, depth + 1);
      if (tagsOnly || !delimiter) {
        out += `<${tag}>${inner}</${tag}>`;
      } else {
        // "** bold **" isn't bold, so spaces at the ends go outside.
        const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
        out += body ? `${lead}${delimiter}${body}${delimiter}${trail}` : inner;
      }
    } else {
      out += writeRuns(group, tagsOnly, depth + 1);
    }
  }
  return out;
};

const lineKey = (runs: Run[]): string => {
  // Per character, so how text is split into runs doesn't matter. Bold spaces
  // look like plain ones, and an address links whether or not it's marked.
  const chars: [string, string][] = [];
  for (const run of runs) {
    const href = run.href && run.href !== run.text ? run.href : "";
    for (const char of run.text) {
      const marks = /\s/.test(char)
        ? run.marks.filter((m) => m !== "bold" && m !== "italic" && m !== "strike")
        : run.marks;
      chars.push([char, `${[...marks].sort().join()}|${href}`]);
    }
  }
  let key = "";
  chars.forEach(([char, style], i) => {
    if (style !== chars[i - 1]?.[1]) key += `\u0001${style}\u0002`;
    key += char;
  });
  return key;
};

const blocksKey = (blocks: Block[]): string =>
  JSON.stringify(blocks, (name, value) => {
    if (name === "runs") return lineKey(value);
    if (name === "lines") return (value as Run[][]).map(lineKey);
    return value;
  });

const lineToMarkdown = (runs: Run[]): string => {
  const wanted = lineKey(runs);
  const plain = writeRuns(runs, false);
  const [inline] = parser().parseInline(plain, {});
  const [read] = readInline(inline);
  return read?.type === "line" && lineKey(read.runs) === wanted ? plain : writeRuns(runs, true);
};

/** Markdown drops spaces at the start of a line unless the first is written as an entity. */
const keepIndent = (line: string): string => {
  if (!/^\s/.test(line)) return line;
  const code = line.charCodeAt(0);
  return `${code === 0xa0 ? "&nbsp;" : `&#${code};`}${line.slice(1)}`;
};

/** Stops a line being read as a heading, list, quote or rule, and keeps its indent. */
const escapeLineStart = (line: string): string =>
  keepIndent(line)
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(/^([-+])(?=\s|$)/, "\\$1")
    .replace(/^(=+|-+)$/, "\\$1")
    .replace(/^>/, "\\>")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");

const indent = (text: string, by: string): string => text.replace(/\n(?!\n|$)/g, `\n${by}`);

const blocksToMarkdown = (blocks: Block[], inItem = false): string => {
  let out = "";
  let previous: Block | undefined;
  let blanks = 0;
  let otherMarker = false;

  for (const block of blocks) {
    if (block.type === "blank") {
      blanks++;
      continue;
    }

    let text = "";
    let tight = false;
    switch (block.type) {
      case "line":
        text = escapeLineStart(lineToMarkdown(block.runs));
        break;
      case "heading":
        // A "#" at the end would be read as the heading's closing marks.
        text = `${"#".repeat(block.level)} ${block.lines.map((runs) => keepIndent(lineToMarkdown(runs))).join("<br>").replace(/(^|\s)(#+)$/, "$1\\$2")}`.trimEnd();
        break;
      case "quote":
        text = blocksToMarkdown(block.blocks).split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n");
        break;
      case "list": {
        // Two lists in a row would run together, so the second uses the other marker.
        otherMarker = previous?.type === "list" && previous.ordered === block.ordered && !otherMarker;
        text = block.items.map((item, i) => {
          const marker = block.ordered
            ? `${block.start + i}${otherMarker ? ")" : "."} `
            : (otherMarker ? "* " : "- ");
          return (marker + indent(blocksToMarkdown(item, true), " ".repeat(marker.length))).trimEnd();
        }).join("\n");
        // A list inside an item sits right under its text, where that works.
        tight = inItem && previous?.type === "line" && blanks === 0
          && block.items[0].length > 0 && (!block.ordered || block.start === 1);
        break;
      }
      case "code": {
        const longest = Math.max(2, ...(block.text.match(/`+/g) ?? []).map((ticks) => ticks.length));
        const fence = "`".repeat(longest + 1);
        text = `${fence}${block.lang}\n${block.text ? `${block.text}\n` : ""}${fence}`;
        break;
      }
      case "rule":
        text = "***";
        break;
    }

    if (previous) {
      if (tight) out += "\n";
      else if (isStructural(previous) || isStructural(block)) out += "\n".repeat(blanks + 2);
      else out += blanks === 0 ? "  \n" : "\n".repeat(blanks + 1);
    }
    out += text;
    previous = block;
    blanks = 0;
  }
  return out;
};

// ── What the export and import use ──────────────────────────────────────

const blocksText = (blocks: Block[]): string => {
  const runsText = (runs: Run[]) => runs.map((run) => run.text).join("");
  return blocks.map((block) => {
    switch (block.type) {
      case "line": return runsText(block.runs);
      case "heading": return block.lines.map(runsText).join("");
      case "quote": return blocksText(block.blocks);
      case "list": return block.items.map(blocksText).join("");
      case "code": return block.text;
      default: return "";
    }
  }).join("");
};

const withoutSpaces = (text: string): string => text.replace(/\s+/g, "");

/** A text note's content as Markdown. Not for checklists, which are Markdown already. */
export const noteContentToMarkdown = (content: string): string => {
  if (content.trim() === "") return "";
  const isHtml = looksLikeHtml(content);
  const fragment = isHtml ? parseHtml(content) : null;
  const blocks = trimBlanks(
    fragment
      ? readBlocks(fragment.childNodes)
      : content.split(/\r\n|\r|\n/).map((line) => toLine([{ text: line, marks: [] }])),
  );

  const markdown = blocksToMarkdown(blocks);
  const keepsText = !fragment || withoutSpaces(blocksText(blocks)) === withoutSpaces(fragment.textContent ?? "");
  if (keepsText && blocksKey(parseMarkdown(markdown)) === blocksKey(blocks)) return markdown;

  // Exported as it is stored. startsWithHtmlBlock is how the import knows.
  if (!isHtml || startsWithHtmlBlock(content)) return content;
  return `<div>${content}</div>`;
};

/** Text notes exported before 6.9.0, or that Markdown couldn't hold, are HTML. */
export const startsWithHtmlBlock = (content: string): boolean =>
  /^\s*<(p|div|h[1-6]|ul|ol|blockquote|pre|hr)\b[^>]*>/i.test(content);

/** Markdown as note HTML. The caller still sanitises it, as with any import. */
export const markdownToNoteHtml = (markdown: string): string => blocksToHtml(parseMarkdown(markdown));
