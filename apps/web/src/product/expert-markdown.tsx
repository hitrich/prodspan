"use client";

import { Fragment, type ReactNode } from "react";
import {
  type InlineCitation,
  type InlineToken,
  parseMarkdownBlocks,
  tokenizeInline,
} from "./expert-markdown-model";
import type { Row } from "./ui";

export type { InlineCitation };

function renderTokens(
  tokens: InlineToken[],
  onNavigate?: (path: string) => void,
  onCite?: (citation: InlineCitation) => void,
): ReactNode[] {
  return tokens.map((token, idx) => {
    switch (token.kind) {
      case "text":
        return <Fragment key={idx}>{token.text}</Fragment>;
      case "code":
        return <code key={idx}>{token.text}</code>;
      case "cite": {
        const { citation } = token;
        const tooltip = citation.excerpt ? `${citation.label} · ${citation.excerpt}` : citation.label;
        return (
          <button
            key={idx}
            type="button"
            className="ps-inline-cite"
            title={tooltip}
            aria-label={`Source ${citation.index}: ${citation.label}`}
            onClick={() => {
              if (citation.href && onNavigate) onNavigate(citation.href);
              else onCite?.(citation);
            }}
          >
            {citation.index}
          </button>
        );
      }
      case "internal_link":
        return onNavigate ? (
          <button
            key={idx}
            type="button"
            className="ps-link ps-inline-link"
            onClick={() => onNavigate(token.href)}
          >
            {token.label}
          </button>
        ) : (
          <Fragment key={idx}>{token.label}</Fragment>
        );
      case "external_link":
        return (
          <a
            key={idx}
            className="ps-link ps-inline-link"
            href={token.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            {token.label}
          </a>
        );
      case "bold":
        return <strong key={idx}>{renderTokens(token.children, onNavigate, onCite)}</strong>;
      case "italic":
        return <em key={idx}>{renderTokens(token.children, onNavigate, onCite)}</em>;
    }
  });
}

export function ExpertMarkdown({
  text,
  refs,
  onNavigate,
  onCite,
}: {
  text: string;
  refs?: Row;
  onNavigate?: (path: string) => void;
  onCite?: (citation: InlineCitation) => void;
}) {
  const blocks = parseMarkdownBlocks(text);
  if (!blocks.length) return null;
  const order = new Map<string, number>();
  const line = (value: string) => renderTokens(tokenizeInline(value, refs, order), onNavigate, onCite);

  return (
    <div className="ps-prose">
      {blocks.map((block, idx) => {
        switch (block.kind) {
          case "heading": {
            const Tag = block.level === 4 ? "h4" : "h5";
            return <Tag key={idx}>{line(block.text)}</Tag>;
          }
          case "paragraph":
            return <p key={idx}>{line(block.text)}</p>;
          case "ul":
            return (
              <ul key={idx}>
                {block.items.map((item, j) => (
                  <li key={j}>{line(item)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={idx}>
                {block.items.map((item, j) => (
                  <li key={j}>{line(item)}</li>
                ))}
              </ol>
            );
          case "blockquote":
            return (
              <blockquote key={idx}>
                {block.lines.map((quoted, j) => (
                  <p key={j}>{line(quoted)}</p>
                ))}
              </blockquote>
            );
          case "code":
            return (
              <pre key={idx} className="ps-prose-code" data-lang={block.lang || undefined}>
                <code>{block.code}</code>
              </pre>
            );
        }
      })}
    </div>
  );
}
