import React, { createContext, useContext } from 'react';

export type UiLanguage = 'zh-CN' | 'en';

const MESSAGES = {
  en: {
    newChat: 'New Chat',
    newChatTab: 'New Chat Tab',
    pastChats: 'Past Chats',
    compact: 'Compact Conversation Context',
    exportMd: 'Export Conversation as Markdown',
    copiedMd: 'Copied Markdown!',
    searchChats: 'Search past chats...',
    noPastChats: 'No past chats yet.',
    noMatchingChats: 'No matching chats.',
    deleteChat: 'Delete chat',
    closeTab: 'Close tab',
    emptyHint:
      'Ask T-Nexus IDE anything about your codebase. Select code and press Cmd+L to attach it, type @ to reference files or @diagnostics, or switch between Agent, Plan, Debug, and Chat.',
    modeAgent: 'Agent',
    modePlan: 'Plan',
    modeDebug: 'Debug',
    modeChat: 'Chat',
    autoRun: 'Auto',
    autoRunTitle: 'Auto-run safe shell commands without confirmation',
    codebase: '@Codebase',
    sendTitle: 'Send (Enter)',
    stopTitle: 'Stop',
    queueTitle: 'Queue',
    placeholder: 'Ask anything... (@ for context, / for commands, paste images)',
    you: 'You',
    editTitle: 'Edit & resend',
    retryTitle: 'Regenerate response',
    forkTitle: 'Fork chat from here',
    keepAll: 'Keep All',
    undo: 'Undo',
    reviewSuffix: 'file edit(s) to review',
    highRiskCmd: 'High-risk command',
    runShellCmd: 'Run shell command?',
    run: 'Run',
    reject: 'Reject',
    saveAndSend: 'Save & Send',
    cancel: 'Cancel',
  },
  'zh-CN': {
    newChat: '新对话',
    newChatTab: '新建对话标签',
    pastChats: '历史对话',
    compact: '压缩上下文',
    exportMd: '导出为 Markdown',
    copiedMd: '已复制 Markdown！',
    searchChats: '搜索历史对话...',
    noPastChats: '暂无历史对话',
    noMatchingChats: '没有匹配的对话',
    deleteChat: '删除对话',
    closeTab: '关闭标签',
    emptyHint:
      '向 T-Nexus IDE 提问任何代码库问题。选中代码按 Cmd+L 引用，输入 @ 引用文件/终端/诊断，或随时切换 Agent、规划、调试与对话模式。',
    modeAgent: 'Agent',
    modePlan: '规划',
    modeDebug: '调试',
    modeChat: '对话',
    autoRun: '自动执行',
    autoRunTitle: '自动执行非高危终端命令（无需逐次确认）',
    codebase: '@代码库',
    sendTitle: '发送 (Enter)',
    stopTitle: '停止生成',
    queueTitle: '加入排队',
    placeholder: '输入问题...（@ 引用上下文，/ 调用指令，支持粘贴截图）',
    you: '你',
    editTitle: '编辑并重发',
    retryTitle: '重新生成',
    forkTitle: '从此分叉新对话',
    keepAll: '全部保留',
    undo: '撤销',
    reviewSuffix: '个文件变更待确认',
    highRiskCmd: '高危命令确认',
    runShellCmd: '确认执行终端命令？',
    run: '执行',
    reject: '拒绝',
    saveAndSend: '保存并发送',
    cancel: '取消',
  },
} as const;

export type I18nKey = keyof (typeof MESSAGES)['en'];

const I18nContext = createContext<UiLanguage>('zh-CN');

export const I18nProvider: React.FC<{ language: UiLanguage; children: React.ReactNode }> = ({
  language,
  children,
}) => <I18nContext.Provider value={language}>{children}</I18nContext.Provider>;

export function useT(): (key: I18nKey) => string {
  const lang = useContext(I18nContext);
  return (key: I18nKey) => MESSAGES[lang]?.[key] ?? MESSAGES.en[key];
}
