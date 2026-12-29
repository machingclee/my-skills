---
name: tool--article-generation
description: >-
  Generate or rewrite long-form markdown content such as tutorials, guides,
  how-to documents, walkthroughs, setup docs, technical writeups, study notes,
  and blog posts. Also trigger when writing or editing markdown files under
  docs/, src/mds/articles/, or any path containing "guide", "tutorial", or
  "article" in the filename.
---

# Article Generation Style

## Mandatory Trigger

This skill must be invoked via the Skill tool whenever the user's request matches any of the following. Do not generate tutorial or article content without first loading this skill.

- The user uses the words "tutorial", "guide", "how-to", "walkthrough", "setup doc", "documentation", "explainer", "writeup", "study notes", "blog post", or "article" to describe what they want.
- The user says "generate a tutorial", "write a tutorial", "create an article", "generate an article", "write a guide", or any similar phrase that combines a creation verb with a long-form content noun.
- The target file path contains `docs/`, `src/mds/articles/`, or a filename with `Guide`, `Tutorial`, `Article`, `Setup`, or `HowTo` in it.
- The user asks for a standalone markdown document longer than a few paragraphs that is intended to teach, explain, or walk through something.

If any of these conditions are met, call `Skill("article-generation-style")` before writing any content. The skill contains formatting rules, file location conventions, and frontmatter requirements that must be applied.

## Rules for Generating or Rewriting

- Titles should not start from present continuous tense, "Debugging ..." should be "Debug ...".
- Do not check nearby articles for style reference; apply the rules below directly.
- Use "we" and "our" instead of "you" and "your".
- Avoid bold text `** **`; use only when truly necessary. The expected exceptions are the starting title of a `>>` titled block, described below, and the proof label `***Proof.***`.
- A `<proof>` block starts its content with `***Proof.***`. Put that label at the beginning of the first paragraph, with two spaces before the sentence that follows. When the proof opens with a `>>` block, put `***Proof.***` in its own paragraph above the first block. In a Traditional Chinese article the label is `***證明.***`.
- Do not remove any Chinese comments in code blocks.
- All coding related syntax must be wrapped in backticks `` ` `` — class names, annotations, method names, keywords, field names, access level constants, and code expressions. This applies to body text, section headings, and the frontmatter `title` alike. When the frontmatter `title` contains inline code, wrap each code span in backticks inside the quoted title, for example `title: "Use \`CopyOnWriteArraySet\` as a Set"`. Do not leave a class name, method name, or other code token bare in the title.
- Section headings must not start with numbering (`1.`, `2.`, `3.`, etc.). Use plain text titles instead.
- Do not use emoji anywhere.
- Do not use `---` (horizontal rule) as a section separator.
- Do not use a `—` as a sentence-level conjunction within paragraphs. Use commas or restructure the sentence instead.
- Do not reach for a vague abstraction when naming how a feature, call form, or API behaves. Name the concrete thing:
  - Use `Model` for the rules that govern a call or execution form: `The Subroutine Model`, `The Coroutine Model`, `The ScopedValue Model`.
  - Use `Rules` when the list is a plain set of constraints, and `Semantics` when the point is what a language feature means (`with these semantics`).
  - Use the concrete noun the sentence actually needs: guarantee, invariant, interface, precondition, validation, or the name of the thing being described.
- Never line-break long sentences or paragraphs. Keep each paragraph in a single line. The user will wrap text in their editor.
- Prefer bullet lists over long paragraphs when the content is enumerating things. If a stretch of prose is packing several reasons, cases, fields, steps, constraints, trade-offs, outcomes, or similar items, split it into bullets. Do not flatten a list into one dense paragraph.
- Lead with one short sentence, then bullets. Each bullet is one item and stays to one or two short sentences. Nested bullets are fine when an item has a few sub-points.
- Keep a paragraph only when the point is a single idea, a short narrative, or a setup that then leads into a list. Do not use a bullet list for a one-sentence aside.
- Use numbered lists for ordered steps. Use unordered bullets for unordered sets. That is the default.
- When each item in a set deserves a short starting title, use a `>>` titled block instead of a plain bullet list. Each item is its own block. A blank line is required between blocks, including when a block is only one line. Never place two `>>` blocks back to back. Every line of a block starts with `>> `:

  ```markdown
  > > **The starting title.** The first line of that item.
  > > The content continues on the next line.

  > > **The next starting title.** Its content.
  > > The content continues.
  ```

  A one-line list still keeps the blank line. This is the shape to copy, not a run of `>>` lines with nothing between them:

  ```markdown
  > > **`2`, `CALL`.** The third element is the action name, and the fourth is the payload object.

  > > **`3`, `CALLRESULT`.** The third element is the result object. The id already says which call this answers.

  > > **`4`, `CALLERROR`.** The third element is an error code, the fourth is a description, and the fifth is an error details object.
  ```

  - The starting title is bold, and its period sits inside the bold, as in `**Title.**`.
  - Close that title with the ASCII `.`.
  - An ordered title closes the same way: `>> **2 Field mapping.**`.
  - Leave two spaces between the closing `**` and the content that follows it.
  - When the items are ordered, put the number directly inside the bold title with no brackets and no separator: `>> **1 Some Title.**`, then `>> **2 Another Title.**`, and so on.
  - A blank line inside a single block is written as a bare `> >` with nothing after it. To start a new paragraph inside the same `> >` block, put a bare `> >` blank line directly above a line beginning with `\indent ` (followed by a single space), for example:

    ```markdown
    > > **Title.**  First paragraph.
    > >
    > > \indent Second paragraph inside the same block.
    ```
  - The block ends when the lines stop starting with `>>`. There is no closing marker, and a line of `>>>` is never used.
  - This is the one place bold is expected, so the `** **` restriction above does not apply to a starting title.

- Group closely related topics under a parent section (`###`) with child subsections (`####`). Avoid long flat lists of same-level headings. Use `#####` for deeper nesting when a subsection benefits from further breakdown.
- When an article covers many topics, cluster them into a multi-level hierarchy that uses at least three heading levels (`###`, `####`, and `#####`). Prefer grouping related items under broader sections rather than listing many same-level headings side by side. Example shape: `### Domain Area` → `#### Capability` → `##### Concrete Step Or Detail`. Apply this whenever the outline would otherwise become a long flat list of peer sections.
- Bound the depth you add. Nesting is for grouping distinct topics, not for cutting one explanation into pieces. Before creating a deeper level, check that the level above it already holds two or more distinct topics:
  - Use `#####` only when its parent `####` has two or more `#####` children. A lone `#####` under a `####` forces that `####` into one of two broken shapes: a pure wrapper when it holds no content, or a heading that carries prose before its single child when it does, which the rule below forbids. Promote the lone child to `####` instead.
  - Never emit a `####` or `#####` that is a pure wrapper, meaning a heading whose entire content is one child heading and nothing else.
  - Keep sibling headings at the same level. Do not let one item of a set sit at `#####` while its peers sit at `####`.
  - A short block with no code block, no table, and no distinctly named error, API, flag, or command is usually a list item rather than a topic. Leave it as a bullet under the heading that already exists instead of promoting it to a heading.
  - A thin heading is still correct when it introduces a code block or table, names a distinct error or failure mode under a troubleshooting parent, or names an API a reader would scan for. Judge by whether the reader navigates to it, not by length alone.
- When an article centers on a complete code listing or script, show the full, runnable listing in its own section first, then break it into component subsections that explain each part and reference the listing. The complete code precedes the explanation, not the other way around.
- All titles must use Title Case: capitalize the first letter of each major word. Words such as "as", "to", "and", "or", "but" should be lowercase unless they are the first word of the title.
- Every article must include the following frontmatter block at the top:

  ```markdown
  ---
  title: "Spring Boot Integration Test Setup Guide"
  date: 2026-06-07
  id: blog0511
  uuid: "9f2c5d1e-4a3b-4c2d-9e8f-1a2b3c4d5e6f"
  tag: springboot, java, test
  img: springboot
  toc: true
  intro: "A standalone walkthrough for configuring and running command handler integration tests."
  indent: true
  wip: false
  ---
  ```

- Every article must include a `uuid` field in the frontmatter (see the example above), placed right after `id`. Generate a fresh UUID v4 (e.g. `9f2c5d1e-4a3b-4c2d-9e8f-1a2b3c4d5e6f`) for each new article — never reuse a uuid from an existing article.
- Always create articles in an English and Traditional Chinese pair. After finishing the English article (`NNN-name.md`), immediately create its Traditional Chinese companion (`NNN-name-tc.md`) beside it using the `translate-article-traditional-chinese` skill (`/Users/chingcheonglee/Repos/Javascript/machingclee.github.io.source/app/.claude/skills/translate-article-traditional-chinese/SKILL.md`). Only skip the Traditional Chinese version if the user explicitly asks for English only in that request.

- Immediately after the frontmatter block, every article must include the following `<style>` block:

  ```html
  <style>
    img {
      max-width: 660px !important;
    }
  </style>
  ```

- When an article includes a preface paragraph between the `<style>` block and the first section heading (`### ...`), start that preface paragraph with `\noindent ` (followed by a single space) to prevent unintended first-line indentation when `indent: true` is set:

  ```markdown
  \noindent The default AWS CloudTrail Event History only keeps 90 days of management events...

  ### Why Event History Alone Is Not Enough {#why-event-history-is-not-enough}
  ```

  Apply this `\noindent ` prefix to both the English article and its Traditional Chinese companion (`NNN-name-tc.md`).

- Every section heading (`###`, `####`, etc.) must carry an anchor:

  ```
  ### Some Title {#some-title}
  ```

- Whenever the article refers to another section, whether that section is in the same article or in another one, write `[#some-title]` and nothing else. The site fills in the section number and heading text and links to it, so never type the title yourself and never write a `[Some Title](#some-title)` link. Use `[$some-title]` when the number and the title are wanted without the angle brackets. The id must match a `{#...}` anchor in the same article, or one in the site-wide section map; an id that resolves nowhere is left on the page as literal text, so a typo is visible to the reader. Never put a literal `[#some-title]` inside a fenced code block, because the renderer expands the syntax before it parses the markdown and would rewrite the sample text.

- When creating a new article, write it in the blog, not in the project the conversation is working in. The directory is `/Users/chingcheonglee/Repos/Javascript/machingclee.github.io.source/app/src/mds/articles/tech/`. Prefix the filename with the next sequential number (the highest existing `NNN-*.md` plus one) and set `id` to `blog0NNN`. After writing the English article, always create its Traditional Chinese companion (`NNN-name-tc.md`) in the same directory using the `translate-article-traditional-chinese` skill (`/Users/chingcheonglee/Repos/Javascript/machingclee.github.io.source/app/.claude/skills/translate-article-traditional-chinese/SKILL.md`). Do not also write a copy under the current project's `markdowns/` or `docs/` unless the user explicitly asks for one.

## Traditional Chinese Companion

We always create articles in pairs (English `NNN-name.md` + Traditional Chinese `NNN-name-tc.md`). Once the English article is complete:

1. Load and follow `/Users/chingcheonglee/Repos/Javascript/machingclee.github.io.source/app/.claude/skills/translate-article-traditional-chinese/SKILL.md` (via `Skill("translate-article-traditional-chinese")` if available in the session, or by reading the file directly).
2. Write the Traditional Chinese companion `NNN-name-tc.md` beside the English article, preserving frontmatter (including the exact same `uuid`), anchors, code blocks, and all translation rules and verification checks defined in that skill.
3. Only skip this step if the user explicitly asks for an English-only article.

### Banned Traditional Chinese Terms

- Never use `稽核` or `稽查` (or compounds such as `稽核日誌`, `安全稽核`, `稽查紀錄`) in Traditional Chinese articles. Prefer natural phrasing or the English term depending on context, such as `審查`, `安全檢查`, `檢視`, `審計`, `記錄`, or `Audit` / `Audit Log`.
- Never use `什麼`; always use `甚麼`.

## Structure of the article

Make sure to reorganize the article into ###, ####, ##### and ###### to better structure the content, don't simply use 2 levels ###, #### as it is hard to read.

Headings group topics. Bullets unpack a topic. When a section would otherwise become a long paragraph that is secretly a list, use bullets inside that section instead of more prose or another heading.
