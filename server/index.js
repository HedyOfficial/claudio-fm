/**
 * server/index.js — Claudio FM 服务器入口
 * Express + WebSocket 服务器，端口 3000
 */

import express from 'express';
import { createServer } from 'http';
import { existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = join(ROOT, 'public');
const TTS_DIR = join(ROOT, 'tts');
const DATA_DIR = join(__dirname, 'data');

// 确保目录存在
[PUBLIC_DIR, TTS_DIR, DATA_DIR].forEach(dir => {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
});

// 创建 Express 应用
const app = express();
const server = createServer(app);

// 中间件
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS（开发环境）
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

// 静态文件服务
app.use(express.static(PUBLIC_DIR));
app.use('/tts', express.static(TTS_DIR));

// API 路由
import apiRouter from './routes/api.js';
app.use('/api', apiRouter);

// WebSocket
import { setupWS, broadcastPlayState, broadcastTTS, broadcastChat } from './routes/ws.js';
setupWS(server);

// 全局 io 引用（用于 routes/api.js 广播）
global.io = {
  emit: (event, data) => broadcastChat(data.say, data.play, data.reason, data.segue)
};

// 定时任务
import scheduler from './modules/scheduler.js';
scheduler.start({
  getWeather: () => getWeather(),
  getCalendarEvents: () => getCalendarEvents()
});

// 健康检查
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    clients: global.clients || 0
  });
});

// 天气获取（Placeholder，真实实现需要配置 OpenWeather API）
async function getWeather() {
  const apiKey = process.env.OPENWEATHER_API_KEY;
  const city = process.env.WEATHER_CITY || 'Beijing';
  
  if (!apiKey) {
    return null; // 未配置时返回 null
  }
  
  try {
    const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${apiKey}&units=metric&lang=zh_cn`;
    const res = await fetch(url);
    const data = await res.json();
    
    return {
      city: data.name,
      temp: Math.round(data.main.temp),
      desc: data.weather[0]?.description || '',
      wind: data.wind?.speed || 0,
      humidity: data.main?.humidity || 0
    };
  } catch (e) {
    console.error('[weather] error:', e.message);
    return null;
  }
}

// 日历获取（Placeholder，真实实现需要飞书 API）
async function getCalendarEvents() {
  const token = process.env.FEISHU_ACCESS_TOKEN;
  
  if (!token) {
    return []; // 未配置时返回空数组
  }
  
  try {
    const today = new Date().toISOString().split('T')[0];
    const url = `https://open.feishu.cn/open-apis/calendar/v4/calendars/primary/events?start_time=${today}T00:00:00%2B08:00&end_time=${today}T23:59:59%2B08:00`;
    
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();
    
    return (data.items || []).map(item => ({
      title: item.summary || '（无标题）',
      time: item.start?.time || '',
      end: item.end?.time || ''
    }));
  } catch (e) {
    console.error('[calendar] error:', e.message);
    return [];
  }
}

// 暴露 app 和 getWeather 给 scheduler
app.getWeather = getWeather;
app.getCalendarEvents = getCalendarEvents;

// 播放状态更新（从 routes/api.js 调用）
app.broadcastPlayState = broadcastPlayState;

// 启动服务器
server.listen(PORT, () => {
  console.log('');
  console.log('  🎵 Claudio FM Server');
  console.log('  ─────────────────────');
  console.log(`  📡 HTTP:   http://localhost:${PORT}`);
  console.log(`  🔌 WebSocket: ws://localhost:${PORT}/ws/stream`);
  console.log(`  📁 Public: ${PUBLIC_DIR}`);
  console.log('');
});

export default app;