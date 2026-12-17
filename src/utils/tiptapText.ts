/**
 * Flattens a TipTap/ProseMirror doc to plain text by walking the node tree:
 * collecting `text` leaves, pulling text out of attr-bearing nodes (mentions,
 * emoji), and separating block-level nodes with newlines.
 *
 * We deliberately do NOT use TipTap's `generateText`/`generateHTML` here, even
 * though the backend does. Those require the full extension set registered and
 * throw on any unknown node type (the backend wraps them in try/catch → ''),
 * which for a token-slimming preview means losing an entire message's text over
 * one exotic node. This walker can't throw and degrades gracefully on schema
 * drift — the right tradeoff for a lossy, already-truncated triage preview. The
 * attr-text cases below mirror the backend's `sanitizeMentionNodes`.
 */
export const tiptapToPlainText = (doc: unknown): string => {
  if (typeof doc === "string") return doc;
  if (!doc || typeof doc !== "object") return "";
  const out: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (typeof node.text === "string") {
      out.push(node.text);
    } else if (node.type === "mention" && node.attrs) {
      // Text lives in attrs, not a child text node — matches backend behavior.
      out.push(
        `@${node.attrs.label ?? node.attrs.name ?? node.attrs.id ?? ""}`,
      );
    } else if (node.type === "emoji" && node.attrs?.name) {
      out.push(`:${node.attrs.name}:`);
    } else if (node.type === "hardBreak" || node.type === "break") {
      out.push("\n");
    }
    let content = node.content;
    // Localized bodies wrap the value per locale: `{ localized: { en, de, … } }`.
    // Prefer English, else the first locale present — mirrors the backend.
    if (
      content &&
      typeof content === "object" &&
      !Array.isArray(content) &&
      content.localized &&
      typeof content.localized === "object"
    ) {
      content =
        content.localized.en ??
        content.localized[Object.keys(content.localized)[0]];
    }
    if (Array.isArray(content)) {
      content.forEach(walk);
      // Block separator after container nodes so paragraphs don't run together.
      if (node.type && node.type !== "text") out.push("\n");
    } else if (typeof content === "string") {
      // Answer-bot answers and chat replies store their body as a bare markdown
      // string under `data.content`, not as a TipTap doc tree. Without this the
      // entire visible text of those messages is dropped (returns null).
      out.push(content);
    } else if (content && typeof content === "object") {
      // Messages wrap the doc one level deep, e.g. `data: { content: <doc> }`.
      walk(content);
    }
  };
  walk(doc);
  return out
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};
