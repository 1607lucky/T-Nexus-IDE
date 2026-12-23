import React, { useState } from 'react';
import { formatDuration } from '../formatDuration';
import { useT } from '../i18n';
import { TimelineBlock, ToolTrace } from '../types';
import { ToolCards } from './ToolCards';

const EXPLORE_TOOLS = new Set([
  'read_file',
  'list_dir',
  'grep_search',
  'glob_file_search',
  'search_codebase',
  'web_search',
  'web_fetch',
  'fetch_rules',
  'read_skill',
  'read_lints',
  'run_command',
]);

const MIN_GROUP_SIZE = 4;

export type GroupedTimelineItem =
  | { kind: 'block'; block: TimelineBlock; index: number }
  | { kind: 'toolGroup'; tools: ToolTrace[]; key: string };

function isCollapsibleExploreTool(tool: ToolTrace | undefined): tool is ToolTrace {
  return Boolean(tool && tool.success === true && EXPLORE_TOOLS.has(tool.toolName));
}

/**
 * Collapses runs of >= 4 consecutive completed exploration tool blocks into a
 * single expandable summary row so long research phases stay scannable.
 * Running or failed tools are never collapsed.
 */
export function groupTimelineBlocks(
  blocks: TimelineBlock[],
  tools: ToolTrace[] | undefined
): GroupedTimelineItem[] {
  const toolMap = new Map<string, ToolTrace>();
  for (const tool of tools ?? []) {
    if (tool.toolCallId) {
      toolMap.set(tool.toolCallId, tool);
    }
  }
  const out: GroupedTimelineItem[] = [];
  let run: Array<{ block: TimelineBlock; index: number; tool: ToolTrace }> = [];

  const flushRun = () => {
    if (run.length >= MIN_GROUP_SIZE) {
      out.push({
        kind: 'toolGroup',
        tools: run.map((item) => item.tool),
        key: `tg-${run[0].tool.toolCallId || run[0].index}-${run.length}`,
      });
    } else {
      for (const item of run) {
        out.push({ kind: 'block', block: item.block, index: item.index });
      }
    }
    run = [];
  };

  blocks.forEach((block, index) => {
    if (block.kind === 'tool') {
      const tool = toolMap.get(block.toolCallId);
      if (isCollapsibleExploreTool(tool)) {
        run.push({ block, index, tool });
        return;
      }
    }
    flushRun();
    out.push({ kind: 'block', block, index });
  });
  flushRun();
  return out;
}

export const ToolBatchGroup: React.FC<{ tools: ToolTrace[] }> = ({ tools }) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const totalMs = tools.reduce(
    (sum, item) =>
      item.startedAt && item.endedAt ? sum + Math.max(0, item.endedAt - item.startedAt) : sum,
    0
  );
  const duration = totalMs >= 500 ? formatDuration(totalMs) : undefined;
  return (
    <div className={`tnexus-tool-group${open ? ' open' : ''}`}>
      <button
        type="button"
        className="tnexus-tool-group-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="tnexus-think-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span>{t('exploreSummary').replace('{n}', String(tools.length))}</span>
        {duration && <span className="tnexus-tool-duration">{duration}</span>}
      </button>
      {open && <ToolCards tools={tools} />}
    </div>
  );
};
