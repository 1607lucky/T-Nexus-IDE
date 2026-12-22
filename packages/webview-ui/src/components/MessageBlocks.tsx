import React from 'react';
import { ChatMessage } from '../types';
import { ApprovalCards } from './ApprovalCards';
import { MarkdownBody } from './MarkdownBody';
import { DebugCard } from './DebugCard';
import { FileChangeCards } from './FileChangeCards';
import { PlanCard, QuestionCards, TodoList } from './MessageCards';
import { ThinkingBlock } from './ThinkingBlock';
import { ToolCards } from './ToolCards';
import { groupTimelineBlocks, ToolBatchGroup } from './ToolGroup';

const MessageBlocksInner: React.FC<{
  message: ChatMessage;
  debugMode?: boolean;
  onApprove: (
    approvalId: string,
    approved: boolean,
    reason?: string,
    managedRetry?: boolean
  ) => void;
  onAnswer: (questionId: string, answer: string) => void;
  onBuildPlan: (markdown: string) => void;
}> = ({ message, debugMode, onApprove, onAnswer, onBuildPlan }) => {
  const blocks = message.blocks;
  if (!blocks || blocks.length === 0) {
    return (
      <LegacyBlocks
        message={message}
        debugMode={debugMode}
        onApprove={onApprove}
        onAnswer={onAnswer}
        onBuildPlan={onBuildPlan}
      />
    );
  }
  const hidePlanText = Boolean(message.planMarkdown);
  const pendingCheckpoints = (message.checkpoints || []).filter(
    (cp) => !blocks.some((b) => b.kind === 'checkpoint' && b.checkpointId === cp.checkpointId)
  );
  const grouped = groupTimelineBlocks(blocks, message.tools);
  return (
    <>
      {grouped.map((entry) => {
        if (entry.kind === 'toolGroup') {
          return <ToolBatchGroup key={entry.key} tools={entry.tools} />;
        }
        const { block, index: idx } = entry;
        if (block.kind === 'thinking') {
          return (
            <ThinkingBlock
              key={`think-${idx}`}
              reasoning={block.text}
              streaming={message.streaming}
              live={Boolean(message.streaming && !block.endedAt)}
              startedAt={block.startedAt}
              endedAt={block.endedAt}
            />
          );
        }
        if (block.kind === 'text') {
          if (hidePlanText || !block.text) {
            return null;
          }
          if (debugMode) {
            return <DebugCard key={`text-${idx}`} content={block.text} />;
          }
          return <MarkdownBody key={`text-${idx}`} content={block.text} />;
        }
        if (block.kind === 'tool') {
          const tool = message.tools?.find((t) => t.toolCallId === block.toolCallId);
          return tool ? <ToolCards key={block.toolCallId} tools={[tool]} /> : null;
        }
        if (block.kind === 'approval') {
          const apr = message.approvals?.find((a) => a.approvalId === block.approvalId);
          return apr ? (
            <ApprovalCards key={block.approvalId} approvals={[apr]} onApprove={onApprove} />
          ) : null;
        }
        if (block.kind === 'subagent') {
          return (
            <details key={`sub-${idx}`} className="tnexus-subagent" open>
              <summary>
                <span className="tnexus-subagent-name">{block.name}</span>
              </summary>
              <ol className="tnexus-subagent-steps">
                {block.detail
                  .split('\n')
                  .filter(Boolean)
                  .map((step, stepIdx) => (
                    <li key={`${block.name}-${stepIdx}`}>{step}</li>
                  ))}
              </ol>
            </details>
          );
        }
        if (block.kind === 'question') {
          const q = message.questions?.find((item) => item.questionId === block.questionId);
          return q ? (
            <QuestionCards key={block.questionId} questions={[q]} onAnswer={onAnswer} />
          ) : null;
        }
        if (block.kind === 'todos' && message.todos && message.todos.length > 0) {
          return <TodoList key={`todos-${idx}`} todos={message.todos} />;
        }
        if (block.kind === 'plan' && message.planMarkdown) {
          return (
            <PlanCard key={`plan-${idx}`} markdown={message.planMarkdown} onBuild={onBuildPlan} />
          );
        }
        if (block.kind === 'checkpoint') {
          const cp = message.checkpoints?.find((c) => c.checkpointId === block.checkpointId);
          return cp ? <FileChangeCards key={block.checkpointId} checkpoints={[cp]} /> : null;
        }
        return null;
      })}
      {pendingCheckpoints.length > 0 && <FileChangeCards checkpoints={pendingCheckpoints} />}
    </>
  );
};

export const MessageBlocks = React.memo(MessageBlocksInner);

const LegacyBlocks: React.FC<{
  message: ChatMessage;
  debugMode?: boolean;
  onApprove: (
    approvalId: string,
    approved: boolean,
    reason?: string,
    managedRetry?: boolean
  ) => void;
  onAnswer: (questionId: string, answer: string) => void;
  onBuildPlan: (markdown: string) => void;
}> = ({ message, debugMode, onApprove, onAnswer, onBuildPlan }) => (
  <>
    {message.reasoning && (
      <ThinkingBlock
        reasoning={message.reasoning}
        streaming={message.streaming}
        startedAt={message.reasoningStartedAt}
        endedAt={message.reasoningEndedAt}
      />
    )}
    {message.tools && message.tools.length > 0 && <ToolCards tools={message.tools} />}
    {message.approvals && message.approvals.length > 0 && (
      <ApprovalCards approvals={message.approvals} onApprove={onApprove} />
    )}
    {message.todos && message.todos.length > 0 && <TodoList todos={message.todos} />}
    {message.questions && message.questions.length > 0 && (
      <QuestionCards questions={message.questions} onAnswer={onAnswer} />
    )}
    {message.planMarkdown && <PlanCard markdown={message.planMarkdown} onBuild={onBuildPlan} />}
    {message.checkpoints && message.checkpoints.length > 0 && (
      <FileChangeCards checkpoints={message.checkpoints} />
    )}
    {debugMode && message.content && <DebugCard content={message.content} />}
  </>
);

export const AssistantText: React.FC<{
  message: ChatMessage;
  hideIfTimeline: boolean;
  debugMode?: boolean;
}> = ({ message, hideIfTimeline, debugMode }) => {
  if (message.planMarkdown) {
    return null;
  }
  if (hideIfTimeline) {
    return null;
  }
  if (message.content) {
    if (debugMode) {
      return <DebugCard content={message.content} />;
    }
    return <MarkdownBody content={message.content} />;
  }
  return null;
};
