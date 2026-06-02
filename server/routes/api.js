/**
 * routes/api.js — Express HTTP 路由
 */

import express from 'express';
import state from '../modules/state.js';
import { route } from '../modules/router.js';
import { buildContext } from '../modules/context.js';
import { ask } from '../modules/claude.js';
import { speak } from '../modules/tts.js';
import { searchSong, getSongUrl, getLyrics, fetchMusicStream, fetchMusicStreamPreview } from '../modules/music.js';

const router = express.Router();

// POST /api/chat — 发送消息给AI DJ
router.post('/chat', async (req, res) => {
  try {
    const { message, weather, calendarEvents } = req.body;
    
    if (!message) {
      return res.status(400).json({ error: 'message required' });
    }
    
    console.log('[api] chat:', message);
    
    // 路由
    const decision = route(message);
    
    if (decision.type === 'command') {
      // 简单命令
      return res.json({
        type: 'command',
        action: decision.action,
        message: 'ok'
      });
    }
    
    // 复杂请求，发给Claude
    const context = buildContext({
      userMessage: message,
      weather: weather || state.get('lastWeather'),
      calendarEvents: calendarEvents || state.get('lastCalendarEvents') || [],
      recentSongs: state.get('songHistory') || []
    });
    
    const result = await ask(context);
    
    // TTS 合成（异步，不阻塞响应）
    if (result.say) {
      speak(result.say).then(ttsUrl => {
        // 广播TTS完成
        if (global.io) {
          global.io.emit('tts', { text: result.say, url: ttsUrl });
        }
      }).catch(e => console.error('[api] tts error:', e.message));
      
      state.addMessage('claudio', result.say);
    }
    
    res.json({
      type: 'chat',
      say: result.say,
      play: result.play,
      reason: result.reason,
      segue: result.segue
    });
  } catch (e) {
    console.error('[api] chat error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/now — 当前播放状态
router.get('/now', (req, res) => {
  res.json({
    currentSong: state.get('currentSong'),
    isPlaying: state.get('isPlaying') || false,
    progress: state.get('progress') || 0,
    volume: state.get('volume') || 0.8
  });
});

// GET /api/next — 下一首歌曲信息
router.get('/next', (req, res) => {
  const queue = state.get('queue') || [];
  res.json({
    nextSong: queue[0] || null,
    queueLength: queue.length
  });
});

// GET /api/taste — 用户品味数据
router.get('/taste', async (req, res) => {
  try {
    const { readFileSync, existsSync } = await import('fs');
    const { join, dirname } = await import('path');
    const { fileURLToPath } = await import('url');
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const tastePath = join(__dirname, '..', 'data', 'taste.md');
    
    if (existsSync(tastePath)) {
      const content = readFileSync(tastePath, 'utf-8');
      res.json({ content, source: 'file' });
    } else {
      res.json({ content: '', source: 'none' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/plan/today — 今日播单计划
router.get('/plan/today', (req, res) => {
  const plan = state.get('plan') || [];
  const today = new Date().toDateString();
  const todayPlan = plan.filter(p => new Date(p.date).toDateString() === today);
  res.json({ plan: todayPlan, date: today });
});

// GET /api/music/search?q=keyword — 搜索歌曲
router.get('/music/search', async (req, res) => {
  const { q } = req.query;
  if (!q) return res.status(400).json({ error: 'q (keyword) required' });

  try {
    const songs = await searchSong(q);
    res.json({ songs });
  } catch (e) {
    console.error('[api] music search error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/music/stream/:songId — 流式获取音频（服务器端代理 QQMusic CDN）
router.get('/music/stream/:songId', async (req, res) => {
  const { songId } = req.params;
  if (!songId) return res.status(400).json({ error: 'songId required' });

  try {
    const stream = await fetchMusicStream(songId);
    if (!stream) {
      // 回退：尝试 preview
      const preview = await fetchMusicStreamPreview(songId);
      if (!preview) return res.status(404).json({ error: 'audio not available' });
      
      if (preview.isDRM) return res.status(403).json({ error: 'DRM protected' });
      
      // 使用流式传输
      if (preview.stream) {
        res.set('Content-Type', preview.contentType);
        res.set('X-Preview', 'true');
        res.set('Transfer-Encoding', 'chunked');
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-cache');
        return preview.stream.pipe(res);
      } else {
        res.set('Content-Type', preview.contentType);
        res.set('X-Preview', 'true');
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Content-Length', preview.buffer.length);
        res.set('Accept-Ranges', 'bytes');
        res.set('Cache-Control', 'no-cache');
        return res.send(preview.buffer);
      }
    }

    if (stream.isDRM) return res.status(403).json({ error: 'DRM protected' });
    
    // 使用流式传输
    if (stream.stream) {
      res.set('Content-Type', stream.contentType);
      res.set('Transfer-Encoding', 'chunked');
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Cache-Control', 'no-cache');
      return stream.stream.pipe(res);
    } else {
      res.set('Content-Type', stream.contentType);
      res.set('Access-Control-Allow-Origin', '*');
      res.set('Content-Length', stream.buffer.length);
      res.set('Accept-Ranges', 'bytes');
      res.set('Cache-Control', 'no-cache');
      return res.send(stream.buffer);
    }
  } catch (e) {
    console.error('[api] music stream error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/music/url/:songId — 获取歌曲音频 URL
router.get('/music/url/:songId', async (req, res) => {
  const { songId } = req.params;
  if (!songId) return res.status(400).json({ error: 'songId required' });

  try {
    const url = await getSongUrl(songId);
    res.json({ songId, url });
  } catch (e) {
    console.error('[api] music url error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/music/lyrics/:songId — 获取歌词
router.get('/music/lyrics/:songId', async (req, res) => {
  const { songId } = req.params;
  if (!songId) return res.status(400).json({ error: 'songId required' });

  try {
    const lyrics = await getLyrics(songId);
    res.json({ songId, lyrics });
  } catch (e) {
    console.error('[api] music lyrics error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/weather — 当前天气
router.get('/weather', (req, res) => {
  res.json(state.get('lastWeather') || { error: 'not available' });
});

// GET /api/scheduler/episode — 手动触发 Episode 播放
import('../modules/scheduler.js').then(({ default: scheduler }) => {
  router.get('/scheduler/episode', (req, res) => {
    const episode = scheduler.selectEpisodeForNow?.();
    if (episode) {
      scheduler.playEpisode?.(episode);
      res.json({ 
        success: true, 
        episode: { 
          id: episode.id, 
          title: episode.title, 
          songs: episode.songs?.map(s => s.id || s),
          songList: scheduler.getEpisodeSongs?.(episode) || []
        } 
      });
    } else {
      res.status(404).json({ error: 'no episode available' });
    }
  });
});

// GET /api/calendar — 今日日历事件
router.get('/calendar', (req, res) => {
  res.json(state.get('lastCalendarEvents') || []);
});

// GET /api/queue — 当前播放队列
router.get('/queue', (req, res) => {
  res.json({
    queue: state.get('queue') || [],
    history: (state.get('songHistory') || []).slice(-20)
  });
});

// POST /api/queue — 添加歌曲到队列
router.post('/queue', (req, res) => {
  const { song } = req.body;
  if (!song) return res.status(400).json({ error: 'song required' });
  
  const queue = state.get('queue') || [];
  queue.push(song);
  state.setQueue(queue);
  
  res.json({ queue });
});

// DELETE /api/queue/:index — 从队列移除
router.delete('/queue/:index', (req, res) => {
  const idx = parseInt(req.params.index);
  const queue = state.get('queue') || [];
  if (idx >= 0 && idx < queue.length) {
    queue.splice(idx, 1);
    state.setQueue(queue);
  }
  res.json({ queue });
});

// POST /api/play — 播放指定歌曲
router.post('/play', (req, res) => {
  const { songId, song } = req.body;
  
  if (song) {
    state.setCurrentSong(song);
    state.addSong(song);
  }
  
  state.set('isPlaying', true);
  
  res.json({ success: true, currentSong: state.get('currentSong') });
});

// POST /api/pause — 暂停
router.post('/pause', (req, res) => {
  state.set('isPlaying', false);
  res.json({ success: true });
});

// POST /api/next-song — 切到下一首
router.post('/next-song', (req, res) => {
  const queue = state.get('queue') || [];
  if (queue.length > 0) {
    const next = queue.shift();
    state.setCurrentSong(next);
    state.setQueue(queue);
    state.addSong(next);
  }
  
  res.json({
    currentSong: state.get('currentSong'),
    queue: state.get('queue')
  });
});

export default router;