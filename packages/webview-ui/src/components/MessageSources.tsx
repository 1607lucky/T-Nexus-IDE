import React from 'react';
import { postToHost } from '../services/host';

export const MessageSources: React.FC<{ sources?: string[] }> = ({ sources }) => {
  if (!sources || sources.length === 0) {
    return null;
  }
  return (
    <div className="tnexus-sources">
      {sources.map((src) => (
        <button
          key={src}
          type="button"
          className="tnexus-file-link"
          onClick={() => {
            const [filePath, line] = src.split(':');
            postToHost('editor/openFile', {
              filePath,
              startLine: Number(line?.split('-')[0] || 1),
            });
          }}
        >
          {src}
        </button>
      ))}
    </div>
  );
};
