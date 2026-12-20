interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

const FILE_LINE_SOURCE = '(?:^|[^\\w./-])(([A-Za-z0-9_./-]+\\.[A-Za-z0-9]+):(\\d+))';

export function remarkFileLinks() {
  return (tree: MdNode) => {
    rewriteFileLinks(tree);
  };
}

export function parseFileLineHref(href: string): { filePath: string; startLine: number } | null {
  if (!href.startsWith('fileline:')) {
    return null;
  }
  const rest = href.slice('fileline:'.length);
  const split = rest.lastIndexOf(':');
  if (split <= 0) {
    return null;
  }
  const startLine = Number(rest.slice(split + 1));
  if (!Number.isFinite(startLine) || startLine <= 0) {
    return null;
  }
  return { filePath: rest.slice(0, split), startLine };
}

function rewriteFileLinks(node: MdNode): void {
  if (!node.children) {
    return;
  }
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && child.value) {
      next.push(...splitFileLineText(child.value));
      continue;
    }
    if (child.type !== 'link' && child.type !== 'inlineCode' && child.type !== 'code') {
      rewriteFileLinks(child);
    }
    next.push(child);
  }
  node.children = next;
}

function splitFileLineText(value: string): MdNode[] {
  const nodes: MdNode[] = [];
  let cursor = 0;
  const pattern = new RegExp(FILE_LINE_SOURCE, 'g');
  let match = pattern.exec(value);
  while (match) {
    const token = match[1];
    const at = match.index + match[0].length - token.length;
    if (at > cursor) {
      nodes.push({ type: 'text', value: value.slice(cursor, at) });
    }
    nodes.push({
      type: 'link',
      url: `fileline:${match[2]}:${match[3]}`,
      children: [{ type: 'text', value: token }],
    });
    cursor = at + token.length;
    match = pattern.exec(value);
  }
  if (cursor === 0) {
    return [{ type: 'text', value }];
  }
  if (cursor < value.length) {
    nodes.push({ type: 'text', value: value.slice(cursor) });
  }
  return nodes;
}
