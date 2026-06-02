/**
 * router.js — 意图路由
 * 解析用户输入，简单命令直接执行，复杂请求发给Claude
 */

import state from './state.js';

const SIMPLE_COMMANDS = ['播放', '暂停', '下一首', '切歌', '停止', '继续', '静音', '调高', '调低'];
const PLAY_COMMANDS = ['播放', 'play', '放'];
const PAUSE_COMMANDS = ['暂停', 'pause', '停'];
const NEXT_COMMANDS = ['下一首', 'next', '切歌', 'skip'];
const STOP_COMMANDS = ['停止', 'stop', '结束'];
const RESUME_COMMANDS = ['继续', 'resume', '继续播放'];

// 简单命令匹配
function isSimpleCommand(input) {
  const lower = input.toLowerCase().trim();
  for (const cmd of [...PLAY_COMMANDS, ...PAUSE_COMMANDS, ...NEXT_COMMANDS, ...STOP_COMMANDS, ...RESUME_COMMANDS]) {
    if (lower === cmd || lower.startsWith(cmd + ' ')) return true;
  }
  return false;
}

function parseSimpleCommand(input) {
  const lower = input.toLowerCase().trim();
  if (PLAY_COMMANDS.some(c => lower === c || lower.startsWith(c + ' '))) return 'play';
  if (PAUSE_COMMANDS.some(c => lower === c || lower.startsWith(c + ' '))) return 'pause';
  if (NEXT_COMMANDS.some(c => lower === c || lower.startsWith(c + ' '))) return 'next';
  if (STOP_COMMANDS.some(c => lower === c || lower.startsWith(c + ' '))) return 'stop';
  if (RESUME_COMMANDS.some(c => lower === c || lower.startsWith(c + ' '))) return 'resume';
  return null;
}

// 判断是否需要Claude处理
function needsClaude(input) {
  // 纯命令不需要Claude
  if (isSimpleCommand(input)) return false;
  
  // 包含问号、关键词的对话需要Claude
  const indicators = ['什么', '怎么', '为什么', '谁', '是不是', '可以', '帮我', '我想', '推荐', '？', '?', '播放'];
  return indicators.some(k => input.includes(k));
}

// 路由入口
export function route(input, context = {}) {
  // 记录用户消息
  state.addMessage('user', input);
  
  // 简单命令直接返回
  const simple = parseSimpleCommand(input);
  if (simple) {
    return { type: 'command', action: simple, context };
  }
  
  // 复杂请求发给Claude
  return { type: 'chat', message: input, context };
}

export default { route };