import React, { useEffect, useState } from 'react';
import { useLang, useT } from '../i18n';
import { PendingQuestion, TodoView } from '../types';
import { MarkdownBody } from './MarkdownBody';

export const QuestionCards: React.FC<{
  questions: PendingQuestion[];
  onAnswer: (id: string, answer: string) => void;
}> = ({ questions, onAnswer }) => {
  const activeIdx = questions.findIndex((q) => !q.answer);
  return (
    <div className="tnexus-approvals">
      {questions.map((q, idx) => (
        <QuestionCard
          key={q.questionId}
          question={q}
          shortcutsActive={idx === activeIdx}
          onAnswer={onAnswer}
        />
      ))}
    </div>
  );
};

const QuestionCard: React.FC<{
  question: PendingQuestion;
  shortcutsActive: boolean;
  onAnswer: (id: string, answer: string) => void;
}> = ({ question, shortcutsActive, onAnswer }) => {
  const t = useT();
  const lang = useLang();
  const en = lang === 'en';
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!shortcutsActive || question.answer || question.options.length === 0) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }
      const num = Number(e.key);
      if (Number.isInteger(num) && num >= 1 && num <= question.options.length) {
        e.preventDefault();
        onAnswer(question.questionId, question.options[num - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsActive, question, onAnswer]);

  if (question.answer) {
    return (
      <div className="tnexus-question-card answered">
        <div className="tnexus-question-head">
          <span className="tnexus-question-status done">✓ {en ? 'Selected' : '已选择'}</span>
        </div>
        <div className="tnexus-question-prompt">
          <MarkdownBody content={question.prompt} />
        </div>
        <div className="tnexus-question-answer">{question.answer}</div>
      </div>
    );
  }
  return (
    <div
      className="tnexus-question-card pending"
      role="region"
      aria-label={en ? 'Question' : '待选择'}
    >
      <div className="tnexus-question-head">
        <span className="tnexus-question-status live">
          <span className="tnexus-dock-dot" aria-hidden="true" />
          {en ? 'Needs your input' : '需要你的选择'}
        </span>
        {question.options.length > 0 && (
          <span className="tnexus-question-hint">
            {en ? `Press 1-${question.options.length}` : `按 1-${question.options.length} 快速选择`}
          </span>
        )}
      </div>
      <div className="tnexus-question-prompt">
        <MarkdownBody content={question.prompt} />
      </div>
      {question.options.length > 0 && (
        <div className="tnexus-question-options">
          {question.options.map((opt, idx) => (
            <button
              key={opt}
              type="button"
              className="tnexus-question-opt"
              onClick={() => onAnswer(question.questionId, opt)}
            >
              <span className="tnexus-question-num" aria-hidden="true">
                {idx + 1}
              </span>
              <span className="tnexus-question-opt-text">{opt}</span>
            </button>
          ))}
        </div>
      )}
      <div className="tnexus-question-other">
        <input
          className="tnexus-history-search"
          placeholder={t('questionOther')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            if (e.key === 'Enter' && draft.trim()) {
              onAnswer(question.questionId, draft.trim());
            }
          }}
        />
        <button
          type="button"
          className="tnexus-question-submit"
          disabled={!draft.trim()}
          onClick={() => onAnswer(question.questionId, draft.trim())}
        >
          {t('sendTitle')}
        </button>
      </div>
    </div>
  );
};

export const TodoList: React.FC<{ todos: TodoView[] }> = ({ todos }) => (
  <ul className="tnexus-todos">
    {todos.map((todo) => (
      <li key={todo.id} className={`tnexus-todo tnexus-todo-${todo.status}`}>
        <span className="tnexus-todo-mark">
          {todo.status === 'completed' ? '✓' : todo.status === 'in_progress' ? '◐' : '○'}
        </span>
        <span>{todo.content}</span>
      </li>
    ))}
  </ul>
);

export const PlanCard: React.FC<{
  markdown: string;
  onBuild: (markdown: string) => void;
}> = ({ markdown, onBuild }) => {
  const t = useT();
  const [draft, setDraft] = useState(markdown);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setDraft(markdown);
  }, [markdown]);
  return (
    <div className="tnexus-plan-card">
      <div className="tnexus-plan-head">
        <span>{t('planTitle')}</span>
        <button type="button" className="tnexus-ghost-btn" onClick={() => setEditing((v) => !v)}>
          {editing ? t('planPreview') : t('planEdit')}
        </button>
      </div>
      {editing ? (
        <textarea
          className="tnexus-input"
          rows={8}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      ) : (
        <MarkdownBody content={draft} />
      )}
      <button
        type="button"
        className="tnexus-code-btn tnexus-code-apply"
        disabled={!draft.trim()}
        onClick={() => onBuild(draft)}
      >
        {t('build')}
      </button>
    </div>
  );
};
