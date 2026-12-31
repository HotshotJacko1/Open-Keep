// Copyright (c) 2026. Licensed under AGPLv3.
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { markdownToNoteHtml, noteContentToMarkdown, startsWithHtmlBlock } from "./note-html-markdown";
import { MarkdownImporter } from "./importers/markdown";
import { serializeNoteToMarkdown } from "./note-markdown-format";
import type { Note } from "@/types/note";

const importBody = async (body: string) =>
  (await new MarkdownImporter().parse({ files: [{ name: "a.md", content: `---\ntitle: "T"\n---\n# T\n\n${body}` }] }))[0];

const exportAndImport = async (content: string) => {
  const md = await serializeNoteToMarkdown({
    id: "1", title: "T", content, type: "text", tags: [], isPinned: false, isArchived: false, createdAt: 1, updatedAt: 1,
  } as Note);
  return (await new MarkdownImporter().parse({ files: [{ name: "a.md", content: md }] }))[0];
};

describe("exporting a text note", () => {
  it.each([
    ["bold, italic and strike", "<p><strong>a</strong> <em>b</em> <s>c</s></p>", "**a** *b* ~~c~~"],
    ["underline", "<p><u>a</u></p>", "<u>a</u>"],
    ["line breaks", "<p>a<br>b</p><p>c</p>", "a  \nb  \nc"],
    ["blank lines", "<p>a<br><br>b</p><p></p><p></p><p>c</p>", "a\n\nb\n\n\nc"],
    ["headings", "<h2>A</h2><p>b</p>", "## A\n\nb"],
    ["nested lists", "<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>", "- a\n  - b\n- c"],
    ["numbered lists", '<ol start="3"><li><p>a</p></li><li><p>b</p></li></ol>', "3. a\n4. b"],
    ["quotes", "<blockquote><p>a</p><p>b</p></blockquote>", "> a  \n> b"],
    ["code", "<pre><code>a\n\n  b</code></pre><p><code>x*y</code></p>", "```\na\n\n  b\n```\n\n`x*y`"],
    ["links", '<p><a href="https://a.com/b_c">here</a> <a href="https://a.com">https://a.com</a></p>', "[here](https://a.com/b_c) <https://a.com>"],
    ["ordinary text", "<p>Tom &amp; Jo: 5 * 3 = 15, snake_case, C:\\Users, (ok) - #1!</p>", "Tom & Jo: 5 * 3 = 15, snake_case, C:\\Users, (ok) - #1!"],
    ["a bold space", "<p><strong>a </strong>b</p>", "**a** b"],
    ["plain stored text", "a\nb *c*", "a  \nb \\*c\\*"],
    ["nothing", "<p></p>", ""],
  ])("%s", (_name, html, md) => {
    expect(noteContentToMarkdown(html)).toBe(md);
  });
});

describe("importing Markdown", () => {
  it.each([
    ["formatting", "**a** _b_ ~~c~~ `d`", "<p><strong>a</strong> <em>b</em> <s>c</s> <code>d</code></p>"],
    ["lines and blank lines", "a\nb\n\nc", "<p>a</p><p>b</p><p></p><p>c</p>"],
    ["headings", "# A\n\nb", "<h1>A</h1><p>b</p>"],
    ["lists", "text\n\n- a\n- b\n\n1. c", "<p>text</p><ul><li><p>a</p></li><li><p>b</p></li></ul><ol><li><p>c</p></li></ol>"],
    ["links and bare addresses", "[a](https://a.com) https://b.com", '<p><a href="https://a.com">a</a> <a href="https://b.com">https://b.com</a></p>'],
    ["images as links", "![cat](https://a.com/c.png)", '<p><a href="https://a.com/c.png">cat</a></p>'],
    ["a table as text", "| a | b |\n|---|---|", "<p>| a | b |</p><p>|---|---|</p>"],
    ["typed angle brackets", "dear <name>, hi", "<p>dear &lt;name&gt;, hi</p>"],
    ["a line like a reference", "[todo]: call", "<p>[todo]: call</p>"],
    ["Windows line endings", "a\r\n\r\n**b**\r\n", "<p>a</p><p></p><p><strong>b</strong></p>"],
  ])("%s", (_name, md, html) => {
    expect(markdownToNoteHtml(md)).toBe(html);
  });

  it("keeps a text note exported as HTML by an older version", async () => {
    const html = "<p>1 * 2 <strong>b</strong><br># x</p><ul><li><p>a</p></li></ul>";
    expect((await importBody(html)).content).toBe(html);
  });

  it("removes scripts and unsafe links", async () => {
    const { content } = await importBody("a <script>alert(1)</script> [x](javascript:alert(1)) <a href=\"javascript:alert(1)\" onclick=\"x()\">y</a>\n\n<img src=x onerror=alert(1)>");
    expect(content).not.toMatch(/<script|<img|href|onclick|onerror=[^&]*>/);
  });

  it("still imports a checklist as a checklist", async () => {
    const note = await importBody("- [ ] a *b*\n    - [x] c");
    expect(note.type).toBe("list");
    expect(note.content).toBe("- [ ] a *b*\n    - [x] c");
  });
});

/** What the note shows: text with its formatting, a line at a time. */
const shown = (html: string): string => {
  const root = document.createElement("div");
  // A paragraph with only a break in it shows one blank line, like an empty one.
  root.innerHTML = html.replace(/<p>\s*<br>\s*<\/p>/g, "<p></p>");
  const styles: Record<string, string> = { STRONG: "b", EM: "i", S: "s", U: "u", CODE: "c", A: "a" };
  let out = "";
  const walk = (node: Node, style: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      for (const char of node.nodeValue ?? "") out += /\s/.test(char) ? char : `${char}${style}`;
      return;
    }
    const el = node as Element;
    if (el.tagName === "BR") { out += "\n"; return; }
    if (styles[el.tagName] && !(el.tagName === "A" && el.getAttribute("href") === el.textContent)) {
      style = [...new Set([...style, styles[el.tagName]])].sort().join("");
    }
    if (/^(UL|OL|BLOCKQUOTE|PRE|H\d|HR)$/.test(el.tagName)) out += `\uE000<${el.tagName}${el.getAttribute("start") ?? ""}>`;
    if (el.tagName === "LI") out += "\uE000<LI>";
    el.childNodes.forEach((child) => walk(child, style));
    if (/^(UL|OL|BLOCKQUOTE|PRE|H\d)$/.test(el.tagName)) out += `\uE000</${el.tagName}>`;
    if (el.tagName === "P") out += "\n";
  };
  root.childNodes.forEach((child) => walk(child, ""));
  return out.replace(/[^\S\n]+\n/g, "\n").trim();
};

/** Without the spaces and blank lines at the edges of a heading, item or quote, which can't be seen. */
const loosely = (html: string): string =>
  shown(html).replace(/\s*(\uE000<[^>]*>)\s*/g, "$1");

describe("export then import", () => {
  it.each([
    "<p># not a heading</p><p>- not a list</p><p>1. nor this</p><p>&gt; nor this</p><p>---</p><p>===</p><p>+ x</p><p>* y</p>",
    "<p>**stars** _under_ `tick` ~~tilde~~ [x](y) ![x](y) &lt;b&gt;tag&lt;/b&gt; &amp;amp; \\* back\\</p>",
    "<p>a<strong>\"b\"</strong>c<em>d</em><strong>e</strong><strong><em>f</em></strong></p>",
    "<p>    indented</p><p>\u00a0nbsp</p><p>\ttab</p>",
    "<ul><li><p>a</p></li></ul><ul><li><p>b</p></li></ul><p></p><ul><li><p>c</p></li></ul>",
    "<ul><li><p></p></li><li><p>[ ] a</p><p></p><p>b</p><pre><code>x\n\n```\ny</code></pre></li></ul>",
    "<blockquote><ul><li><p>a</p><ol start=\"4\"><li><p>b</p></li></ol></li></ul></blockquote><blockquote><p>c</p></blockquote>",
    "<h1>One<br>two #</h1><hr><h3></h3><h2>  x</h2><p>x</p>",
    "<p>see https://a.com/_x_*y* and!<a href=\"https://a.com/a b(c)\">li[n]k</a></p>",
    "<p>\u0000odd</p>",
    "<p>شراء <strong>خبز</strong> 日本<strong>「語」</strong>です 😀</p>",
  ])("shows the same: %s", async (html) => {
    expect(shown((await exportAndImport(html)).content)).toBe(shown(html));
  });

  it("shows the same for random notes, nearly always as Markdown", () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const pick = <T,>(from: readonly T[]): T => from[random(from.length)];
    const pieces = ["word", " ", "a", "1", "*", "**", "_", "`", "``", "~", "~~", "#", "- ", "+ ", "1. ", "&gt; ", "&lt;", "&gt;", "&lt;b&gt;",
      "[", "]", "(", ")", "!", "\\", "&amp;", "&amp;lt;", "=", "---", "|", ":", ".", "\"", "é", "日", "😀", "https://a.com/b_c", "  "];
    const text = () => Array.from({ length: 1 + random(5) }, () => pick(pieces)).join("");
    const inline = () => Array.from({ length: 1 + random(4) }, () => {
      const tag = pick(["", "", "strong", "em", "s", "u", "code", "a", "strong em", "br"]);
      if (tag === "") return text();
      if (tag === "br") return "<br>";
      if (tag === "a") return `<a href="${pick(["https://a.com", "https://a.com/x_(y)?b=1&amp;c=*", "mailto:a@b.c"])}">${text()}</a>`;
      if (tag === "strong em") return `<strong>${text()}<em>${text()}</em></strong>`;
      return `<${tag}>${text()}</${tag}>`;
    }).join("");
    const block = (depth: number): string => {
      const kind = random(depth > 2 ? 4 : 10);
      if (kind < 4) return `<p>${random(6) === 0 ? "" : inline()}</p>`;
      if (kind === 4) return `<h${1 + random(6)}>${text()}</h${1}>`.replace(/^<h(\d)>(.*)<\/h1>$/, "<h$1>$2</h$1>");
      if (kind === 5) return `<pre><code>${text()}\n${text()}</code></pre>`;
      if (kind === 6) return "<hr>";
      if (kind === 7) return `<blockquote><p>${text()}</p>${block(depth + 1)}<p>${text()}</p></blockquote>`;
      const tag = kind === 8 ? "ul" : "ol";
      return `<${tag}>${Array.from({ length: 1 + random(3) }, () =>
        `<li><p>${text()}</p>${random(3) === 0 ? block(depth + 1) : ""}</li>`).join("")}</${tag}>`;
    };

    let asHtml = 0;
    const total = 500;
    for (let n = 0; n < total; n++) {
      const html = Array.from({ length: 1 + random(5) }, () => block(0)).join("");
      const md = noteContentToMarkdown(html);
      if (startsWithHtmlBlock(md)) {
        asHtml++;
        expect(md).toBe(html);
      } else {
        expect(loosely(markdownToNoteHtml(md)), `${html}\n---\n${md}`).toBe(loosely(html));
      }
    }
    expect(asHtml).toBeLessThan(total * 0.05);
  }, 60_000);
});
