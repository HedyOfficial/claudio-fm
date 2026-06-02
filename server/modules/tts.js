/**
 * tts.js — Fish Audio TTS 集成
 * 发送文本到 Fish Audio API，本地缓存 MP3
 * 如果未配置 FISH_AUDIO_API_KEY，返回占位而不报错
 */

import fetch from 'node-fetch';
import { createHash } from 'crypto';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TTS_DIR = join(__dirname, '..', '..', 'tts');

// Fish Audio API 配置
const FISH_API_URL = 'https://api.fish.audio/v1/tts';
const FISH_MODEL = 'suno'; // 默认模型

// 确保缓存目录存在
function ensureTTSDir() {
  try {
    mkdirSync(TTS_DIR, { recursive: true });
  } catch (e) {
    // 目录可能已存在，忽略
  }
}

// 计算文本 hash 作为缓存 key
function textHash(text) {
  return createHash('md5').update(text).digest('hex');
}

// 获取缓存路径
function cachePath(text) {
  const hash = textHash(text);
  return join(TTS_DIR, `${hash}.mp3`);
}

// 检查缓存是否存在
function hasCache(text) {
  const path = cachePath(text);
  return existsSync(path);
}

// 获取缓存的 URL
function getCacheUrl(text) {
  const hash = textHash(text);
  return `/tts/${hash}.mp3`;
}

// 调用 Fish Audio API
async function callFishAPI(text) {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey) {
    return null; // 交给 speak() 处理降级
  }

  const response = await fetch(FISH_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      text,
      model: FISH_MODEL
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Fish Audio API error: ${response.status} - ${err}`);
  }

  return response.buffer();
}

// 主方法：合成语音
// 如果未配置 API_KEY，返回 null 并打印提示日志，不抛出异常
export async function speak(text) {
  if (!text || text.trim().length === 0) {
    return null;
  }

  console.log('[tts] speaking:', text.substring(0, 50) + '...');

  // 检查缓存
  if (hasCache(text)) {
    console.log('[tts] cache hit');
    return getCacheUrl(text);
  }

  // 检查 API Key
  if (!process.env.FISH_AUDIO_API_KEY) {
    console.log('[tts] FISH_AUDIO_API_KEY not configured — skipping TTS (no audio generated)');
    return null;
  }

  // 调用 API
  try {
    ensureTTSDir();
    const buffer = await callFishAPI(text);
    if (!buffer) {
      console.log('[tts] no audio returned — skipping');
      return null;
    }
    const path = cachePath(text);
    writeFileSync(path, buffer);
    console.log('[tts] saved to', path);
    return getCacheUrl(text);
  } catch (err) {
    console.error('[tts] error:', err.message);
    return null; // 不抛出异常，保持服务运行
  }
}

// 批量合成（用于预加载）
export async function speakBatch(texts) {
  const results = [];
  for (const text of texts) {
    try {
      const url = await speak(text);
      results.push({ text, url, success: !!url });
    } catch (e) {
      results.push({ text, error: e.message, success: false });
    }
  }
  return results;
}

export default { speak, speakBatch };
