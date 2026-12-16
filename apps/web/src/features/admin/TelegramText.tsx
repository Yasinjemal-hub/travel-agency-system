import { Fragment, type ReactNode } from 'react';

/**
 * A rendered template the way Telegram shows it. The text is parsed into an inert document and rebuilt from a short list
 * of tags, so nothing in it can run and no attribute is kept (links are shown, not followed).
 */
export function TelegramText({ html }: { html: string }) {
  return <>{nodes(new DOMParser().parseFromString(html, 'text/html').body)}</>;
}

const nodes = (parent: Node): ReactNode[] => [...parent.childNodes].map((n, i) => <Fragment key={i}>{show(n)}</Fragment>);

function show(n: Node): ReactNode {
  const inner = n.nodeType === Node.TEXT_NODE ? n.textContent : nodes(n);
  switch (n.nodeName) {
    case 'B':
    case 'STRONG':
      return <strong>{inner}</strong>;
    case 'I':
    case 'EM':
      return <em>{inner}</em>;
    case 'U':
    case 'INS':
      return <u>{inner}</u>;
    case 'S':
    case 'STRIKE':
    case 'DEL':
      return <s>{inner}</s>;
    case 'CODE':
    case 'PRE':
      return <code className="font-mono">{inner}</code>;
    case 'A':
      return (
        <span className="text-primary underline" title={(n as Element).getAttribute('href') ?? undefined}>
          {inner}
        </span>
      );
    default:
      return inner;
  }
}
