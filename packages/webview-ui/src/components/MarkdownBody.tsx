import React, { useState } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useT } from '../i18n';
import { parseFileLineHref, remarkFileLinks } from '../markdownFileLinks';
import { isVscodeHost, postToExtension } from '../services/vscode';
import { HighlightedCode } from './codeHighlight';

interface MarkdownBodyProps {
  content: string;
}

const SHELL_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'fish', 'powershell', 'cmd', 'console']);

const MarkdownBodyInner: React.FC<MarkdownBodyProps> = ({ content }) => (
  <div className="tnexus-markdown">
    <ReactMarkdown
      skipHtml
      remarkPlugins={[remarkGfm, remarkFileLinks]}
      urlTransform={transformMarkdownUrl}
      components={MARKDOWN_COMPONENTS}
    >
      {typeof content === 'string' ? stripLeakedToolMarkup(content) : ''}
    </ReactMarkdown>
  </div>
);

export const MarkdownBody = React.memo(MarkdownBodyInner);

function stripLeakedToolMarkup(text: string): string {
  return text
    .replace(/<[|｜]{1,2}DSML[|｜]{1,2}[\s\S]*?<\/[|｜]{1,2}DSML[|｜]{1,2}[^>]*>/g, '')
    .replace(/<[|｜]{1,2}DSML[|｜]{1,2}[\s\S]*$/g, '')
    .trim();
}

function transformMarkdownUrl(url: string): string {
  if (url.startsWith('fileline:')) {
    return url;
  }
  return defaultUrlTransform(url);
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => <h1 className="tnexus-md-h tnexus-md-h1">{children}</h1>,
  h2: ({ children }) => <h2 className="tnexus-md-h tnexus-md-h2">{children}</h2>,
  h3: ({ children }) => <h3 className="tnexus-md-h tnexus-md-h3">{children}</h3>,
  h4: ({ children }) => <h4 className="tnexus-md-h tnexus-md-h4">{children}</h4>,
  h5: ({ children }) => <h5 className="tnexus-md-h tnexus-md-h5">{children}</h5>,
  h6: ({ children }) => <h6 className="tnexus-md-h tnexus-md-h6">{children}</h6>,
  p: ({ children }) => <p className="tnexus-md-p">{children}</p>,
  ul: ({ children }) => <ul className="tnexus-md-list">{children}</ul>,
  ol: ({ children, start }) => (
    <ol className="tnexus-md-list" start={start}>
      {children}
    </ol>
  ),
  li: ({ className, children }) => (
    <li className={hasClass(className, 'task-list-item') ? 'tnexus-md-task' : undefined}>
      {children}
    </li>
  ),
  blockquote: ({ children }) => <blockquote className="tnexus-md-quote">{children}</blockquote>,
  hr: () => <hr className="tnexus-md-hr" />,
  table: ({ children }) => (
    <div className="tnexus-table-wrap">
      <table className="tnexus-md-table">{children}</table>
    </div>
  ),
  img: ({ src, alt }) => <img className="tnexus-md-img" src={src} alt={alt ?? ''} />,
  a: ({ href, children }) => <MarkdownAnchor href={href}>{children}</MarkdownAnchor>,
  input: ({ type, checked }) =>
    type === 'checkbox' ? (
      <input type="checkbox" checked={Boolean(checked)} readOnly disabled />
    ) : (
      <input type={type} />
    ),
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => <MarkdownCode className={className}>{children}</MarkdownCode>,
};

function hasClass(className: unknown, name: string): boolean {
  if (Array.isArray(className)) {
    return className.includes(name);
  }
  return typeof className === 'string' && className.includes(name);
}

const MarkdownAnchor: React.FC<{ href?: string; children?: React.ReactNode }> = ({
  href,
  children,
}) => {
  const fileLine = href ? parseFileLineHref(href) : null;
  if (fileLine) {
    return (
      <button
        type="button"
        className="tnexus-file-link"
        onClick={() =>
          postToExtension('editor/openFile', {
            filePath: fileLine.filePath,
            startLine: fileLine.startLine,
          })
        }
      >
        {children}
      </button>
    );
  }
  if (!href || /^javascript:/i.test(href)) {
    return <span>{children}</span>;
  }
  return (
    <button
      type="button"
      className="tnexus-md-link"
      onClick={() => {
        if (/^https?:\/\//.test(href)) {
          postToExtension('editor/openExternal', { filePath: href });
          return;
        }
        postToExtension('editor/openFile', { filePath: href });
      }}
    >
      {children}
    </button>
  );
};

const MarkdownCode: React.FC<{ className?: string; children?: React.ReactNode }> = ({
  className,
  children,
}) => {
  const text = stringifyNode(children).replace(/\n$/, '');
  const language = /language-([^\s]+)/.exec(className ?? '')?.[1] ?? '';
  if (language || text.includes('\n')) {
    return <CodeBlock language={language} code={text} />;
  }
  return <code className="tnexus-inline-code">{children}</code>;
};

function stringifyNode(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(stringifyNode).join('');
  }
  return '';
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const isShell = SHELL_LANGS.has(language.trim().toLowerCase());

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="tnexus-code-card">
      <div className="tnexus-code-header">
        <span className="tnexus-code-lang">{language || 'text'}</span>
        <div className="tnexus-code-actions">
          <button type="button" className="tnexus-code-btn" onClick={handleCopy}>
            {copied ? t('copied') : t('copy')}
          </button>
          {isVscodeHost() && isShell && (
            <button
              type="button"
              className="tnexus-code-btn"
              onClick={() => postToExtension('terminal/runCode', { code })}
            >
              {t('run')}
            </button>
          )}
          {isVscodeHost() && (
            <button
              type="button"
              className="tnexus-code-btn tnexus-code-apply"
              onClick={() =>
                postToExtension('editor/applyCode', { code, language, fastApply: true })
              }
            >
              {t('apply')}
            </button>
          )}
        </div>
      </div>
      <pre className="tnexus-code-pre">
        <HighlightedCode language={language} code={code} />
      </pre>
    </div>
  );
};
