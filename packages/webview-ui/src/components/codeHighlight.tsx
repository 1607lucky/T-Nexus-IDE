import React from 'react';

type TokenKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'type' | 'fn';

interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'def',
  'default',
  'defer',
  'do',
  'elif',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'fn',
  'for',
  'from',
  'func',
  'function',
  'go',
  'if',
  'impl',
  'import',
  'in',
  'interface',
  'let',
  'loop',
  'match',
  'mod',
  'mut',
  'new',
  'nil',
  'null',
  'package',
  'private',
  'pub',
  'public',
  'range',
  'readonly',
  'ref',
  'return',
  'select',
  'self',
  'Self',
  'static',
  'struct',
  'super',
  'switch',
  'this',
  'throw',
  'trait',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'use',
  'var',
  'void',
  'where',
  'while',
  'with',
  'yield',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'GROUP',
  'ORDER',
  'BY',
  'LIMIT',
  'CREATE',
  'TABLE',
]);

const HASH_COMMENT_LANGS = new Set([
  'py',
  'python',
  'bash',
  'sh',
  'zsh',
  'shell',
  'yaml',
  'yml',
  'toml',
  'rb',
  'ruby',
]);

function classifyWord(word: string, nextChar: string): TokenKind {
  if (KEYWORDS.has(word)) {
    return 'keyword';
  }
  if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
    return 'type';
  }
  if (nextChar === '(') {
    return 'fn';
  }
  return 'plain';
}

function tokenizeLine(line: string, hashComments: boolean): Token[] {
  const tokens: Token[] = [];
  const pattern = hashComments
    ? /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : /(\/\/.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > last) {
      tokens.push({ kind: 'plain', text: line.slice(last, match.index) });
    }
    const text = match[0];
    const nextChar = line[pattern.lastIndex] ?? '';
    const kind = detectTokenKind(text, nextChar, hashComments);
    tokens.push({ kind, text });
    last = pattern.lastIndex;
  }
  if (last < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(last) });
  }
  return tokens;
}

function detectTokenKind(text: string, nextChar: string, hashComments: boolean): TokenKind {
  if (text.startsWith('//') || text.startsWith('/*') || (hashComments && text.startsWith('#'))) {
    return 'comment';
  }
  if (text.startsWith('"') || text.startsWith("'") || text.startsWith('`')) {
    return 'string';
  }
  if (/^\d/.test(text)) {
    return 'number';
  }
  return classifyWord(text, nextChar);
}

export const HighlightedCode: React.FC<{ language: string; code: string }> = ({
  language,
  code,
}) => {
  const lang = language.trim().toLowerCase();
  if (!lang || lang === 'text' || lang === 'txt' || lang === 'plain') {
    return <code>{code}</code>;
  }
  const hashComments = HASH_COMMENT_LANGS.has(lang);
  const lines = code.split('\n');
  return (
    <code>
      {lines.map((line, lineIdx) => (
        <React.Fragment key={lineIdx}>
          {tokenizeLine(line, hashComments).map((tok, tokIdx) =>
            tok.kind === 'plain' ? (
              <React.Fragment key={tokIdx}>{tok.text}</React.Fragment>
            ) : (
              <span key={tokIdx} className={`tnexus-tok-${tok.kind}`}>
                {tok.text}
              </span>
            )
          )}
          {lineIdx < lines.length - 1 ? '\n' : ''}
        </React.Fragment>
      ))}
    </code>
  );
};
