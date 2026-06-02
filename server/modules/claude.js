/**
 * claude.js — Minimax AI 适配器
 * 使用 Minimax HTTP API（兼容 Anthropic 格式）
 */

const MINIMAX_API_URL = 'https://api.minimaxi.com/anthropic/v1/messages';
const MINIMAX_MODEL = 'MiniMax-M2.7';
const MAX_TOKENS = 1024;

// 模拟数据（API Key 不存在时使用）
function mockResponse(prompt) {
  console.log('[claude] MINIMAX_API_KEY not set, returning mock data');
  return {
    say: '晚上好。这里是 Claudio FM。我是 Claudio。今晚……让我们从一首歌开始。',
    play: ['bread_if', 'leonard_cohen_dance'],
    reason: '根据您设置的时间和环境，播放适合夜晚的经典民谣。',
    segue: '这首歌之后是 Leonard Cohen。一首关于——爱的舞蹈。'
  };
}

// 调用 Minimax API
async function callMinimaxAPI(prompt) {
  const apiKey = process.env.MINIMAX_API_KEY;
  if (!apiKey) {
    return mockResponse(prompt);
  }

  const response = await fetch(MINIMAX_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: MINIMAX_MODEL,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: 'user', content: prompt }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Minimax API error: ${response.status} - ${errText}`);
  }

  const data = await response.json();
  const text = data.content?.[0]?.text || '';
  return JSON.parse(text);
}

// 主调用入口
export async function ask(prompt) {
  console.log('[claude] asking Minimax...');

  try {
    const result = await callMinimaxAPI(prompt);
    console.log('[claude] got response');
    return parseResponse(result);
  } catch (err) {
    console.error('[claude] API call failed:', err.message);
    // 出错时返回模拟数据，不崩溃
    return mockResponse(prompt);
  }
}

// 解析响应
function parseResponse(data) {
  const result = {
    say: '',
    play: [],
    reason: '',
    segue: ''
  };

  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch (e) {
      // 尝试提取 JSON
      const match = data.match(/\{[\s\S]+\}/);
      if (match) {
        data = JSON.parse(match[0]);
      } else {
        result.say = data;
        return result;
      }
    }
  }

  if (data && typeof data === 'object') {
    result.say = data.say || data.text || data.message || '';
    result.play = Array.isArray(data.play) ? data.play : [];
    result.reason = data.reason || '';
    result.segue = data.segue || '';
  }

  // 确保 play 是字符串数组（歌曲 ID）
  result.play = result.play.map(p => String(p));

  return result;
}

// 便捷方法：DJ 选歌
export async function selectSongs(context) {
  const prompt = context;
  const result = await ask(prompt);
  return result;
}

export default { ask, selectSongs };
