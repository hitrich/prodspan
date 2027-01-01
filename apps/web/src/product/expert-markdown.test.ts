import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type InlineToken, parseMarkdownBlocks, tokenizeInline } from "./expert-markdown-model";

function flattenTokens(tokens: InlineToken[]): InlineToken[] {
  const out: InlineToken[] = [];
  for (const token of tokens) {
    out.push(token);
    if (token.kind === "bold" || token.kind === "italic") {
      out.push(...flattenTokens(token.children));
    }
  }
  return out;
}

describe("ExpertMarkdown safe parser and XSS protection", () => {
  it("never uses dangerouslySetInnerHTML in the React renderer", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(dir, "expert-markdown.tsx"), "utf8");
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("innerHTML");
  });

  it("parses headings, paragraphs, unordered lists, ordered lists, blockquotes, and fenced code", () => {
    const markdown = [
      "## Highest-leverage improvements",
      "",
      "Users drop off before reaching the **first export** step in `EditorCanvas`.",
      "",
      "- Simplify the *onboarding checklist* to 2 steps",
      "- Pre-populate a sample clip in **workspace setup** with `POST /v1/surfaces`",
      "",
      "1. Measure `$exception` spikes on `/editor`",
      "2. Ship a guided empty state",
      "",
      "> Focus on time-to-first-value before paid acquisition.",
      "",
      "```ts",
      "const step = 'activate';",
      "```",
    ].join("\n");

    const blocks = parseMarkdownBlocks(markdown);
    expect(blocks).toEqual([
      { kind: "heading", level: 4, text: "Highest-leverage improvements" },
      {
        kind: "paragraph",
        text: "Users drop off before reaching the **first export** step in `EditorCanvas`.",
      },
      {
        kind: "ul",
        items: [
          "Simplify the *onboarding checklist* to 2 steps",
          "Pre-populate a sample clip in **workspace setup** with `POST /v1/surfaces`",
        ],
      },
      {
        kind: "ol",
        items: ["Measure `$exception` spikes on `/editor`", "Ship a guided empty state"],
      },
      { kind: "blockquote", lines: ["Focus on time-to-first-value before paid acquisition."] },
      { kind: "code", lang: "ts", code: "const step = 'activate';" },
    ]);

    const inline = tokenizeInline(
      "Users drop off before reaching the **first export** step in `EditorCanvas`.",
    );
    expect(inline).toEqual([
      { kind: "text", text: "Users drop off before reaching the " },
      { kind: "bold", children: [{ kind: "text", text: "first export" }] },
      { kind: "text", text: " step in " },
      { kind: "code", text: "EditorCanvas" },
      { kind: "text", text: "." },
    ]);
  });

  it("resolves verified inline [[ev_*]] citations and strips unverified or bare internal IDs", () => {
    const refs = {
      ev_sig_12345678: {
        sourceKind: "product_signal",
        sourceUri: "/signals?drawer=signal:01950001-0000-7000-8000-000000000101",
        excerpt: "Export froze at 92%.",
        verificationStatus: "verified",
      },
      ev_web_87654321: {
        sourceKind: "product_website",
        sourceUri: "/surfaces?drawer=surface:editor",
        excerpt: "Pricing page emphasizes 60-second exports.",
        verificationStatus: "verified",
      },
      ev_sig_stripped: {
        sourceKind: "product_signal",
        excerpt: "Should never appear",
        verificationStatus: "unverified_stripped",
      },
    };
    const tokens = tokenizeInline(
      "Customers hit stalls [[ev_sig_12345678]] while the site promises instant export [[ev_web_87654321]]. Ignore [[ev_sig_phantom99]] [[ev_sig_stripped]] and 01950009-0000-7000-8000-000000000999.",
      refs,
    );
    const cites = tokens.filter((t) => t.kind === "cite");
    expect(cites).toHaveLength(2);
    expect(cites[0]?.citation).toMatchObject({ index: 1, label: "Customer report" });
    expect(cites[1]?.citation).toMatchObject({ index: 2, label: "Product website" });

    const rendered = tokens
      .map((t) => (t.kind === "text" ? t.text : t.kind === "cite" ? `[${t.citation.index}]` : ""))
      .join("");
    expect(rendered).toBe("Customers hit stalls [1] while the site promises instant export [2]. Ignore and.");
    expect(rendered).not.toContain("01950009-0000-7000-8000-000000000999");
    expect(rendered).not.toContain("ev_sig_");

    const serialized = JSON.stringify(tokens);
    expect(serialized).not.toContain("ev_sig_phantom99");
    expect(serialized).not.toContain("ev_sig_stripped");
    expect(serialized).not.toContain("Should never appear");
    expect(serialized).not.toContain("01950009-0000-7000-8000-000000000999");
  });

  it("handles nested bold with inline code and citations without corrupting subsequent text", () => {
    const refs = {
      ev_sig_11112222: {
        sourceKind: "clustered_issue",
        excerpt: "Auth loop on Safari",
        verificationStatus: "verified",
      },
    };
    const tokens = tokenizeInline(
      "Fix **the `oauth_callback` loop [[ev_sig_11112222]]** and then **ship telemetry** right away.",
      refs,
    );
    expect(tokens).toEqual([
      { kind: "text", text: "Fix " },
      {
        kind: "bold",
        children: [
          { kind: "text", text: "the " },
          { kind: "code", text: "oauth_callback" },
          { kind: "text", text: " loop " },
          {
            kind: "cite",
            citation: {
              id: "ev_sig_11112222",
              index: 1,
              label: "Reported issue",
              excerpt: "Auth loop on Safari",
              href: "",
            },
          },
        ],
      },
      { kind: "text", text: " and then " },
      { kind: "bold", children: [{ kind: "text", text: "ship telemetry" }] },
      { kind: "text", text: " right away." },
    ]);
  });

  it("neutralizes XSS payloads, raw HTML tags, and unsafe link protocols into plain text tokens", () => {
    const adversarial = [
      '<script>alert("xss")</script>',
      '<img src=x onerror="alert(1)">',
      '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
      "<svg onload=alert(1)></svg>",
      "[Click me](javascript:alert(1))",
      "[Upper](JAVASCRIPT:alert(1))",
      "[Entity](java&#x09;script:alert(1))",
      "[Data](data:text/html,<script>alert(1)</script>)",
      "[VB](vbscript:msgbox(1))",
      "[Local](http://127.0.0.1:8080/admin)",
      "[Meta](https://169.254.169.254/latest/meta-data)",
      "[Creds](https://user:pass@example.com)",
      "[ProtocolRel](//evil.example/phish)",
      "[Safe Docs](https://docs.example.com/pricing?utm=1#top)",
      "[Signals](/signals?q=severity:high)",
    ].join("\n\n");

    const blocks = parseMarkdownBlocks(adversarial);
    const allTokens = blocks.flatMap((block) =>
      block.kind === "paragraph" ? flattenTokens(tokenizeInline(block.text)) : [],
    );

    const externalLinks = allTokens.filter((t) => t.kind === "external_link");
    const internalLinks = allTokens.filter((t) => t.kind === "internal_link");

    // Only the one verified public HTTPS URL and one safe internal route become links!
    expect(externalLinks).toEqual([
      { kind: "external_link", label: "Safe Docs", href: "https://docs.example.com/pricing" },
    ]);
    expect(internalLinks).toEqual([
      { kind: "internal_link", label: "Signals", href: "/signals?q=severity:high" },
    ]);

    // Unsafe links were neutralized to plain text labels (never link tokens)
    const plainTexts = allTokens.filter((t) => t.kind === "text").map((t) => t.text);
    expect(plainTexts).toContain("Click me");
    expect(plainTexts).toContain("Upper");
    expect(plainTexts).toContain("Data");
    expect(plainTexts).toContain("VB");
    expect(plainTexts).toContain("Meta");
  });
});
