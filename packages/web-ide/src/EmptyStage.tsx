import React from 'react';
import { WorkspaceState } from './api';
import { FolderIcon, PlusIcon, SettingsIcon, SparklesIcon, WorkspaceIcon } from './Icons';

const QUICK_PROMPTS = [
  {
    title: '梳理项目架构',
    desc: '快速了解目录结构、核心模块与数据流向',
    prompt: '请先梳理当前项目的整体架构、核心模块职责以及主要入口文件。',
  },
  {
    title: '排查近期问题',
    desc: '检查近期改动中的潜在缺陷与边界风险',
    prompt: '请检查当前仓库近期代码改动，找出潜在的 Bug、边界问题或并发隐患。',
  },
  {
    title: '制定实现方案',
    desc: '先规划再落地的分步架构与改动计划',
    prompt: '帮我针对接下来的需求先制定一份分步技术方案，列出需要改动的文件与验证策略。',
  },
  {
    title: '补充单元测试',
    desc: '为核心模块编写高覆盖率的边界测试',
    prompt: '请找出当前项目中测试覆盖薄弱的核心模块，并为其补充关键边界单元测试。',
  },
];

export const EmptyStage: React.FC<{
  workspace: WorkspaceState | null;
  onNewSession: () => void;
  onQuickUnbound?: () => void;
  onOpenSettings: () => void;
  onQuickPrompt: (prompt: string) => void;
}> = ({ workspace, onNewSession, onQuickUnbound, onOpenSettings, onQuickPrompt }) => {
  const hasTarget = Boolean(workspace?.primary);
  const isWs = Boolean(workspace?.workspace_file);
  const fullPath = workspace?.workspace_file ?? workspace?.primary ?? '';
  const name =
    fullPath
      .split('/')
      .filter(Boolean)
      .pop()
      ?.replace(/\.code-workspace$/i, '') ?? '';

  if (!hasTarget) {
    return (
      <div className="tn-empty-stage">
        <div className="tn-empty-hero">
          <div className="tn-hero-logo">
            <SparklesIcon size={22} />
          </div>
          <h2>欢迎使用 T-Nexus AI</h2>
          <p>
            专注 AI
            编程协作的本地工作台。选择一个项目或工作空间即可开始会话，也可以不绑定任何项目直接纯对话（本机操作会先请求授权）。
          </p>
          <div className="tn-hero-actions">
            <button type="button" className="tn-btn-primary" onClick={onNewSession}>
              <PlusIcon size={15} />
              <span>创建新会话</span>
            </button>
            {onQuickUnbound && (
              <button type="button" className="tn-btn-subtle" onClick={onQuickUnbound}>
                <SparklesIcon size={14} />
                <span>不绑定项目，纯对话</span>
              </button>
            )}
            <button type="button" className="tn-btn-subtle" onClick={onOpenSettings}>
              <SettingsIcon size={14} />
              <span>配置模型与设置</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="tn-empty-stage">
      <div className="tn-empty-hero">
        <div className="tn-active-target-chip">
          {isWs ? <WorkspaceIcon size={13} /> : <FolderIcon size={13} />}
          <span>{isWs ? `工作空间 · ${name}` : `项目 · ${name}`}</span>
        </div>
        <h2>今天想一起推进什么？</h2>
        <p className="tn-empty-sub">{fullPath}</p>
        <div className="tn-prompt-grid">
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.title}
              type="button"
              className="tn-prompt-card"
              onClick={() => onQuickPrompt(item.prompt)}
            >
              <span className="tn-prompt-title">{item.title}</span>
              <span className="tn-prompt-desc">{item.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
