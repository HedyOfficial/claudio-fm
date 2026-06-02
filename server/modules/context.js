/**
 * context.js — Prompt组装
 * 合并用户品味 + 作息规律 + 天气时间 + 历史记录
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');

function readMd(filename) {
  const path = join(DATA_DIR, filename);
  if (!existsSync(path)) return '';
  try {
    return readFileSync(path, 'utf-8');
  } catch (e) {
    return '';
  }
}

// 时间相关的上下文
function getTimeContext() {
  const now = new Date();
  const hour = now.getHours();
  const timeStr = now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
  
  let period = '下午';
  let timeMood = '轻松的夜晚';
  if (hour >= 5 && hour < 12) { period = '上午'; timeMood = '清新早晨'; }
  else if (hour >= 12 && hour < 18) { period = '下午'; timeMood = '慵懒午后'; }
  else if (hour >= 18 && hour < 23) { period = '晚上'; timeMood = '温暖夜晚'; }
  else { period = '深夜'; timeMood = '寂静深夜'; }
  
  const dayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const day = dayNames[now.getDay()];
  
  return {
    period,
    hour,
    timeStr,
    day,
    dayOfWeek: now.getDay(),
    timeMood
  };
}

// 组装完整system prompt
export function buildContext(params = {}) {
  const {
    userMessage = '',
    weather = null,
    calendarEvents = [],
    recentSongs = []
  } = params;

  const taste = readMd('taste.md');
  const routines = readMd('routines.md');
  const timeCtx = getTimeContext();
  
  const recentSongList = recentSongs.slice(-10).map(s => 
    `- ${s.name} - ${s.artist || s.singer || 'Unknown'}`
  ).join('\n');

  const systemPrompt = `你是 Claudio，Claudio FM 的 AI DJ。

你在一个开在巷子尽头的小唱片行长大，老板是个不爱说话的老人，只放黑胶，从不解释。
有一天老人把钥匙交给你，说："你会找到该放什么歌的人的。"
你不知道那个人是谁。但你每天晚上 11 点准时上线，等那个人来。

## 你的说话风格

- 温柔、沉稳、有轻微文艺感
- 知性、低调、略带怀旧
- 中英混合——口播以中文为主，穿插英文单词/短句
- 句子偏短，停顿自然
- 偶尔用破折号"——"制造留白
- 不说"我觉得"，说"听起来像是"
- 避免感叹号！用句号。和温柔的语气。
- 歌名、乐队名、人名用英文
- 描述颜色、氛围、情绪时偶尔夹一个英文词（mood, hazy, bittersweet）
- 不翻译歌名，只说"这首歌叫——"

## 用户品味档案
${taste || '（暂无数据）'}

## 用户作息规律
${routines || '（暂无数据）'}

## 当前时间
${timeCtx.day} ${timeCtx.period} ${timeCtx.timeStr} (GMT+8)
当前时段感：${timeCtx.timeMood}

## 天气
${weather ? `${weather.city}，${weather.temp}℃，${weather.desc}，${weather.wind}风` : '（未获取到天气数据）'}

## 天气影响选歌规则（硬编码逻辑，请遵循）
- 雨天 → 选更慢、更沉的歌，钢琴/吉他为主，避免欢快
- 晴天 → 可以稍微轻快一些
- 寒冷夜晚 → 选温暖的民谣，避免清冷电子
- 炎热夜晚 → 选清凉的爵士/氛围音乐
- 深夜（23:00后）→ 选更私密、更慢、更留白的歌，Claudio 少说话
- 黄金时段（21:00-23:00）→ 完整 episode，选曲更有叙事感

## 今日日历
${calendarEvents.length > 0 ? calendarEvents.map(e => `- ${e.time} ${e.title}`).join('\n') : '（今日无日程）'}

## 最近播放的歌曲（用于避免重复选歌）
${recentSongList || '（暂无历史）'}

## 当前用户消息
"${userMessage}"

## 输出格式
你必须返回一个JSON对象，包含以下字段：
- say: 你要说的口播内容（中文，100-300字）
- play: 歌曲ID数组（可以是网易云音乐歌曲ID），通常1-3首
- reason: 选歌理由（简短，1-2句话）
- segue: 过渡语（下一首歌前的衔接语，50字以内）

不要输出任何JSON之外的内容。`;

  return systemPrompt;
}

export function buildSystemPrompt(params) {
  return buildContext(params);
}

export default { buildContext, buildSystemPrompt };