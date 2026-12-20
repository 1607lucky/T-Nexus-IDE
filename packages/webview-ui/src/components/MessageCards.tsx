import React, { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { PendingQuestion, TodoView } from '../types';
import { MarkdownBody } from './MarkdownBody';

export const QuestionCards: React.FC<{
  questions: PendingQuestion[];
  onAnswer: (id: string, answer: string) => void;
}> = ({ questions, onAnswer }) => (
  <div className="tnexus-approvals">
    {questions.map((q) => (
      <QuestionCard key={q.questionId} question={q} onAnswer={onAnswer} />
    ))}
  </div>
);

const QuestionCard: React.FC<{
  question: PendingQuestion;
  onAnswer: (id: string, answer: string) => void;
}> = ({ question, onAnswer }) => {
  const t = useT();
  const [draft, setDraft] = useState('');
  if (question.answer) {
    return (
      <div className="tnexus-question-card">
        <div className="tnexus-question-prompt">{question.prompt}</div>
        <div className="tnexus-tool-state">{question.answer}</div>
      </div>
    );
  }
  return (
    <div className="tnexus-question-card">
      <div className="tnexus-question-prompt">{question.prompt}</div>
      <div className="tnexus-question-options">
        {question.options.map((opt) => (
          <button
            key={opt}
            type="button"
            className="tnexus-question-opt"
            onClick={() => onAnswer(question.questionId, opt)}
          >
            {opt}
          </button>
        ))}
      </div>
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
          className="tnexus-ghost-btn"
          disabled={!draft.trim()}
          onClick={() => onAnswer(question.questionId, draft.trim())}
        >
          提交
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
