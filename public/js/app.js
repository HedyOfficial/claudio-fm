/**
 * app.js — 主应用逻辑
 * 整合 WebSocket、Player、UI 交互
 */

import wsClient from './ws-client.js';
import player from './player.js';

class App {
  constructor() {
    this.queue = [];
    this.currentIndex = 0;
    this.isLoading = false;
    this.currentLyrics = null;
    this._preloadedIds = null;
    this._queueOpen = false;
    this._playMode = 'normal'; // normal, repeat, repeat_one, shuffle
    // Claudio Mode definitions
    this._modes = [
      { label: '深夜Mode', icon: '🌙', start: 23, end: 6 },
      { label: '早安Mode',  icon: '☀',  start: 7,  end: 12 },
      { label: '黄金时段', icon: '🎵', start: 17, end: 23 },
      { label: '下午Mode', icon: '☁',  start: 12, end: 17 },
    ];
  }

  async init() {
    console.log('[App] Claudio FM initializing...');

    // 注册 Service Worker
    if ('serviceWorker' in navigator) {
      try {
        await navigator.serviceWorker.register('/sw.js');
        console.log('[App] Service Worker registered');
      } catch (e) {
        console.warn('[App] SW registration failed:', e.message);
      }
    }

    // 初始化播放器
    player.init(
      this.onProgress.bind(this),
      this.onSongEnded.bind(this)
    );

    // 绑定所有事件
    this.bindEvents();

    // 连接 WebSocket
    wsClient.connect();
    wsClient.on('play_state', this.onPlayState.bind(this));
    wsClient.on('tts',      this.onTTS.bind(this));
    wsClient.on('chat_response', this.onChatResponse.bind(this));
    wsClient.on('mode',     this.onMode.bind(this));
    wsClient.on('episode',  this.onEpisode.bind(this));

    // 监听播放器错误事件
    window.addEventListener('player:playerror', (e) => {
      console.warn('[App] playerror:', e.detail);
      this.toast('此曲目无法播放，自动跳到下一首');
      this.playNext();
    });

    // 加载初始状态
    try {
      await this.loadInitialState();
    } catch(e) {
      console.error('[App] loadInitialState error:', e);
    }

    // 更新时间显示
    this.updateTime();
    setInterval(() => this.updateTime(), 1000);

    // 深夜模式自动切换
    this._applyNightMode();
    this._applyClaudioMode();
    setInterval(() => {
      this._applyNightMode();
      this._applyClaudioMode();
    }, 60 * 1000);

    // 监听网络状态
    window.addEventListener('online',  () => this._setOfflineBanner(false));
    window.addEventListener('offline', () => this._setOfflineBanner(true));

    console.log('[App] Claudio FM ready');
  }

  // ─── 更新时间显示 ─────────────────────────────────────────────
  updateTime() {
    const now = new Date();
    // 使用北京时间（UTC+8）
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const beijingTime = new Date(utc + 8 * 3600000);
    
    const hours = beijingTime.getHours().toString().padStart(2, '0');
    const minutes = beijingTime.getMinutes().toString().padStart(2, '0');
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    
    const timeHoursEl = document.getElementById('time-hours');
    const timeMinutesEl = document.getElementById('time-minutes');
    const dayNameEl = document.getElementById('day-name');
    const dateEl = document.getElementById('date');
    
    if (timeHoursEl) timeHoursEl.textContent = hours;
    if (timeMinutesEl) timeMinutesEl.textContent = minutes;
    if (dayNameEl) dayNameEl.textContent = dayNames[beijingTime.getDay()];
    if (dateEl) dateEl.textContent = `${beijingTime.getDate()} ${monthNames[beijingTime.getMonth()]} ${beijingTime.getFullYear()}`;
  }

  // ─── 事件绑定 ───────────────────────────────────────────────
  bindEvents() {
    // 播放/暂停
    document.getElementById('btn-play')?.addEventListener('click', () => {
      console.log('[App] Play button clicked');
      console.log('[App] Queue length:', this.queue.length);
      console.log('[App] Current index:', this.currentIndex);
      console.log('[App] Audio src:', player.mainAudio?.src);
      
      // 如果队列为空，尝试加载初始队列
      if (this.queue.length === 0) {
        this.loadInitialState().then(() => {
          if (this.queue.length > 0) {
            this.playCurrent();
          }
        });
        return;
      }
      
      if (!player.mainAudio.src || player.mainAudio.src === '') {
        this.playCurrent();
      } else {
        player.toggle();
        wsClient.reportStatus({ isPlaying: player.isPlaying, currentSong: player.currentSong });
      }
      this.updatePlayButton();
    });

    // 上一首/下一首
    document.getElementById('btn-skip-back')?.addEventListener('click', () => this.playPrev());
    document.getElementById('btn-skip-forward')?.addEventListener('click', () => this.playNext());

    // 快进/快退
    document.getElementById('btn-backward')?.addEventListener('click', () => {
      player.seek(Math.max(0, player.getCurrentTime() - 10));
    });
    document.getElementById('btn-forward')?.addEventListener('click', () => {
      player.seek(Math.min(player.getDuration(), player.getCurrentTime() + 10));
    });

    // 进度条点击
    document.getElementById('progress-bar')?.addEventListener('click', (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const percent = (e.clientX - rect.left) / rect.width;
      player.seekPercent(Math.max(0, Math.min(1, percent)));
    });

    // 音量控制
    document.getElementById('vol-slider')?.addEventListener('click', (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const percent = (e.clientX - rect.left) / rect.width;
      player.setVolume(Math.max(0, Math.min(1, percent)));
      this.updateVolumeUI(percent);
    });

    // 播放模式切换
    document.getElementById('btn-repeat')?.addEventListener('click', () => {
      this._cyclePlayMode();
    });

    // 收藏按钮
    document.getElementById('btn-fav')?.addEventListener('click', () => {
      const btn = document.getElementById('btn-fav');
      btn.classList.toggle('active');
      this.toast(btn.classList.contains('active') ? '已添加到收藏' : '已取消收藏');
    });

    // 隐藏按钮
    document.getElementById('btn-hide')?.addEventListener('click', () => {
      this.toast('隐藏功能开发中');
    });

    // 聊天输入
    document.getElementById('btn-send')?.addEventListener('click', () => this.sendMessage());
    document.getElementById('chat-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.sendMessage();
      }
    });
  }

  // ─── 播放模式切换 ───────────────────────────────────────────
  _cyclePlayMode() {
    const modes = ['normal', 'repeat', 'repeat_one', 'shuffle'];
    const currentIndex = modes.indexOf(this._playMode);
    this._playMode = modes[(currentIndex + 1) % modes.length];
    this._updatePlayModeUI();
  }

  _updatePlayModeUI() {
    const btn = document.getElementById('btn-repeat');
    const titles = {
      normal: '播放模式: 顺序播放',
      repeat: '播放模式: 列表循环',
      repeat_one: '播放模式: 单曲循环',
      shuffle: '播放模式: 随机播放'
    };
    
    // 隐藏所有图标
    document.getElementById('icon-repeat-normal')?.style.setProperty('display', 'none');
    document.getElementById('icon-repeat')?.style.setProperty('display', 'none');
    document.getElementById('icon-repeat-one')?.style.setProperty('display', 'none');
    document.getElementById('icon-shuffle')?.style.setProperty('display', 'none');
    
    // 显示当前模式的图标
    const iconIds = {
      normal: 'icon-repeat-normal',
      repeat: 'icon-repeat',
      repeat_one: 'icon-repeat-one',
      shuffle: 'icon-shuffle'
    };
    document.getElementById(iconIds[this._playMode])?.style.setProperty('display', 'block');
    
    if (btn) {
      btn.title = titles[this._playMode];
      btn.classList.toggle('active', this._playMode !== 'normal');
    }
  }

  // ─── 更新播放按钮 ───────────────────────────────────────────
  updatePlayButton() {
    const playIcon = document.getElementById('icon-play');
    const pauseIcon = document.getElementById('icon-pause');
    if (playIcon && pauseIcon) {
      playIcon.style.display = player.isPlaying ? 'none' : 'block';
      pauseIcon.style.display = player.isPlaying ? 'block' : 'none';
    }
  }

  // ─── 更新音量UI ────────────────────────────────────────────
  updateVolumeUI(percent) {
    const volFill = document.getElementById('vol-fill');
    const volThumb = document.getElementById('vol-thumb');
    if (volFill) volFill.style.width = `${percent * 100}%`;
    if (volThumb) volThumb.style.left = `${percent * 100}%`;
  }

  // ─── Claudio Mode ───────────────────────────────────────────
  _applyNightMode() {
    const hour = new Date().getHours();
    const isNight = hour >= 23 || hour < 6;
    document.documentElement.classList.toggle('night-mode', isNight);
  }

  _applyClaudioMode() {
    const hour   = new Date().getHours();
    const minute = new Date().getMinutes();
    const total  = hour * 60 + minute;

    let matched = null;
    for (const mode of this._modes) {
      const { start, end } = mode;
      let active;
      if (start < end) {
        active = total >= start * 60 && total < end * 60;
      } else {
        active = total >= start * 60 || total < end * 60;
      }
      if (active) { matched = mode; break; }
    }

    const badge = document.getElementById('claudio-mode');
    if (badge && matched) {
      badge.classList.add('visible');
    }
  }

  // ─── 离线 Banner ────────────────────────────────────────────
  _setOfflineBanner(show) {
    const banner = document.getElementById('offline-banner');
    if (!banner) return;
    banner.classList.toggle('visible', show);
  }

  // ─── 聊天发送 ────────────────────────────────────────────────
  async sendMessage() {
    const input   = document.getElementById('chat-input');
    const message = input?.value.trim();
    if (!message || this.isLoading) return;

    input.value = '';
    this.addChatMessage('user', message);
    this.showLoading(true);

    try {
      const res  = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      const data = await res.json();
      this.showLoading(false);

      if (data.type === 'command') {
        this.handleCommand(data.action);
      } else {
        if (data.say) {
          this.addChatMessage('bot', data.say);
        }
        if (data.play?.length > 0) await this.playSongs(data.play);
      }
    } catch (e) {
      console.error('[App] chat error:', e);
      this.showLoading(false);
      this.addChatMessage('bot', '抱歉，网络出现问题，请稍后再试。');
      this.toast('发送失败，请检查网络');
    }
  }

  // ─── 添加聊天消息 ────────────────────────────────────────────
  addChatMessage(sender, text) {
    const chatMessages = document.getElementById('chat-messages');
    if (!chatMessages) return;

    if (sender === 'user') {
      const bubble = document.createElement('div');
      bubble.className = 'chat-bubble user';
      bubble.textContent = text;
      chatMessages.appendChild(bubble);
    } else {
      const bubble = document.createElement('div');
      bubble.className = 'chat-bubble bot';
      bubble.innerHTML = `
        <div class="chat-avatar">
          <div class="avatar">C</div>
          <span class="avatar-name">CLAUDIO</span>
          <span class="live-badge">LIVE</span>
        </div>
        ${text}
      `;
      chatMessages.appendChild(bubble);
    }

    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  handleCommand(action) {
    switch (action) {
      case 'play':   player.play();   break;
      case 'pause':  player.pause();  break;
      case 'next':   this.playNext(); break;
      case 'stop':   player.pause();  break;
      case 'resume': player.play();   break;
    }
    wsClient.reportStatus({ isPlaying: player.isPlaying, currentSong: player.currentSong });
  }

  // ─── 播放队列 ───────────────────────────────────────────────
  async playSongs(songIds) {
    console.log('[App] playSongs:', JSON.stringify(songIds));
    this.queue = songIds.map(item => typeof item === 'string' ? { id: item } : item);
    this.currentIndex = 0;
    this.updateQueueCount();
    await this.playCurrent();
  }

  async playCurrent() {
    if (this.currentIndex >= this.queue.length) {
      console.warn('[App] queue empty'); return;
    }
    const song = this.queue[this.currentIndex];
    console.log('[App] playCurrent:', song.id);

    const url = song._preloadedUrl || await this.getSongUrl(song.id);
    if (!url) {
      console.warn('[App] no URL for:', song.id);
      this.toast('暂无可播放的歌曲');
      this.playNext();
      return;
    }
    delete song._preloadedUrl;

    player.setSource(url);
    player.play();
    this.updateSongUI(song);
    this.updatePlayButton();
    this.updateQueueCount();
    this.loadLyrics(song.id);
    wsClient.reportStatus({ isPlaying: true, currentSong: song });
  }

  async getSongUrl(songId) {
    if (!songId) return null;
    try {
      const res  = await fetch(`/api/music/url/${encodeURIComponent(songId)}`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data.url?.url) {
        return `/api/music/stream/${encodeURIComponent(songId)}`;
      }
      return null;
    } catch (e) {
      console.error('[App] getSongUrl error:', e);
      return null;
    }
  }

  playNext() {
    if (this.queue.length === 0) return;
    
    switch (this._playMode) {
      case 'repeat_one':
        player.seek(0);
        player.play();
        break;
      case 'repeat':
        this.currentIndex = (this.currentIndex + 1) % this.queue.length;
        this.playCurrent();
        break;
      case 'shuffle':
        if (this.queue.length > 1) {
          let newIndex = this.currentIndex;
          while (newIndex === this.currentIndex) {
            newIndex = Math.floor(Math.random() * this.queue.length);
          }
          this.currentIndex = newIndex;
        }
        this.playCurrent();
        break;
      default:
        if (this.currentIndex < this.queue.length - 1) {
          this.currentIndex++;
          this.playCurrent();
        } else {
          this.toast('播放列表已结束');
        }
    }
  }

  playPrev() {
    if (player.getCurrentTime() > 3) {
      player.seek(0);
    } else if (this.currentIndex > 0) {
      this.currentIndex--;
      this.playCurrent();
    }
  }

  // ─── 更新队列计数 ──────────────────────────────────────────
  updateQueueCount() {
    const count = document.getElementById('queue-count');
    if (count) {
      count.textContent = `${this.queue.length} TRACKS`;
    }
  }

  // ─── 歌词 ───────────────────────────────────────────────────
  async loadLyrics(songId) {
    try {
      const res  = await fetch(`/api/music/lyrics/${encodeURIComponent(songId)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.lyrics) {
        this.currentLyrics = this.parseLRC(data.lyrics);
        this.displayLyrics();
      }
    } catch (e) {
      console.warn('[App] loadLyrics error:', e.message);
    }
  }

  parseLRC(lrc) {
    const lines = [];
    const regex = /\[(\d{2}):(\d{2})(?:\.(\d{2,3}))?\](.*)/;
    lrc.split('\n').forEach(line => {
      const m = line.match(regex);
      if (m) {
        const min = parseInt(m[1]);
        const sec = parseInt(m[2]);
        const ms  = m[3] ? (m[3].length === 2 ? parseInt(m[3]) * 10 : parseInt(m[3])) : 0;
        const time = min * 60 + sec + ms / 1000;
        const text = m[4].trim();
        if (text) lines.push({ time, text });
      }
    });
    return lines.sort((a, b) => a.time - b.time);
  }

  displayLyrics() {
    const lyricsContainer = document.getElementById('lyrics-container');
    if (!lyricsContainer || !this.currentLyrics || this.currentLyrics.length === 0) {
      if (lyricsContainer) {
        lyricsContainer.style.display = 'none';
        lyricsContainer.innerHTML = '';
      }
      return;
    }

    lyricsContainer.style.display = 'block';
    lyricsContainer.innerHTML = `<div class="lyrics-title">LYRICS</div>` + 
      this.currentLyrics.map((line, index) => 
        `<div class="lyric-line" data-index="${index}" data-time="${line.time}">${this._escHtml(line.text)}</div>`
      ).join('');
  }

  updateLyrics(currentTime) {
    if (!this.currentLyrics || this.currentLyrics.length === 0) return;

    let activeIndex = -1;
    for (let i = this.currentLyrics.length - 1; i >= 0; i--) {
      if (currentTime >= this.currentLyrics[i].time) {
        activeIndex = i;
        break;
      }
    }

    const lines = document.querySelectorAll('.lyric-line');
    lines.forEach((line, index) => {
      if (index === activeIndex) {
        line.classList.add('active');
        // 滚动到当前歌词
        const container = document.getElementById('lyrics-container');
        if (container) {
          const offset = line.offsetTop - container.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
          container.scrollTo({ top: offset, behavior: 'smooth' });
        }
      } else {
        line.classList.remove('active');
      }
    });
  }

  // ─── UI 更新 ────────────────────────────────────────────────
  updateSongUI(song) {
    const titleEl = document.getElementById('track-title');
    const artistEl = document.getElementById('track-artist');

    if (titleEl) titleEl.textContent = song.name || 'Unknown Track';
    if (artistEl) artistEl.textContent = song.artist || 'Unknown Artist';
  }

  onProgress(currentTime, duration) {
    const currentEl = document.getElementById('time-current');
    const totalEl   = document.getElementById('time-total');
    const fillEl    = document.getElementById('progress-fill');
    const thumbEl   = document.getElementById('progress-thumb');

    if (currentEl) currentEl.textContent = this.formatTime(currentTime);
    if (totalEl && duration)  totalEl.textContent   = this.formatTime(duration);
    if (fillEl && duration)    fillEl.style.width    = `${(currentTime / duration) * 100}%`;
    if (thumbEl && duration)   thumbEl.style.left    = `${(currentTime / duration) * 100}%`;

    // 更新歌词同步
    this.updateLyrics(currentTime);

    // 预加载下一首
    if (duration && currentTime > 0 && (duration - currentTime) <= 10) {
      this.preloadNextSong();
    }
  }

  async preloadNextSong() {
    const nextIndex = this.currentIndex + 1;
    if (nextIndex >= this.queue.length) return;
    if (this._preloadedIds?.has(this.queue[nextIndex].id)) return;
    if (!this._preloadedIds) this._preloadedIds = new Set();
    this._preloadedIds.add(this.queue[nextIndex].id);
    try {
      const url = await this.getSongUrl(this.queue[nextIndex].id);
      if (url) this.queue[nextIndex]._preloadedUrl = url;
    } catch (e) {
      console.warn('[App] preload error:', e.message);
    }
  }

  onSongEnded() {
    this.playNext();
  }

  // ─── WebSocket 事件 ─────────────────────────────────────────
  onPlayState(data) {
    if (data.currentSong) this.updateSongUI(data.currentSong);
  }

  onMode(data) {
    const badge = document.getElementById('claudio-mode');
    if (!badge) return;
    if (data.active) {
      badge.classList.add('visible');
    } else {
      badge.classList.remove('visible');
    }
  }

  onEpisode(data) {
    console.log('[App] episode received:', data.title);

    if (data.songList?.length > 0) {
      this.playSongs(data.songList);
    } else if (data.songs?.length > 0) {
      this.playSongs(data.songs);
    }
  }

  onTTS(data) {
    if (data.text) this.addChatMessage('bot', data.text);
    if (data.url) {
      console.log('[App] Playing TTS:', data.url);
      player.playNarrator(data.url).catch(e => {
        console.error('[App] TTS play error:', e);
      });
    }
  }

  onChatResponse(data) {
    if (data.say) this.addChatMessage('bot', data.say);
    if (data.play?.length > 0) this.playSongs(data.play);
  }

  // ─── 通用 UI ────────────────────────────────────────────────
  showLoading(show) {
    this.isLoading = show;
    document.getElementById('loading-overlay')?.classList.toggle('visible', show);
  }

  toast(message) {
    const el = document.getElementById('toast');
    if (el) {
      el.textContent = message;
      el.classList.add('visible');
      setTimeout(() => el.classList.remove('visible'), 3000);
    }
  }

  formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  _escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── 初始状态加载 ────────────────────────────────────────────
  async loadInitialState() {
    console.log('[App] Loading initial state...');
    try {
      const [nowRes, queueRes, epRes] = await Promise.all([
        fetch('/api/now'),
        fetch('/api/queue'),
        fetch('/api/scheduler/episode')
      ]);
      const now = await nowRes.json();
      const queue = await queueRes.json();
      const ep = await epRes.json();

      console.log('[App] Now response:', now);
      console.log('[App] Queue response:', queue);
      console.log('[App] Episode response:', ep);

      if (now.currentSong) this.updateSongUI(now.currentSong);
      
      // 优先使用Episode的歌曲列表
      if (ep.episode?.songList?.length > 0) {
        this.queue = ep.episode.songList;
        this.currentIndex = 0;
        this.updateQueueCount();
        this.updateSongUI(this.queue[0]);
        console.log('[App] Loaded queue from episode:', this.queue.length, 'songs');
      } else if (ep.episode?.songs?.length > 0) {
        this.playSongs(ep.episode.songs);
      } else if (queue.queue?.length > 0) {
        this.queue = queue.queue;
        this.updateQueueCount();
      } else {
        console.log('[App] No songs found in queue or episode');
      }
    } catch (e) {
      console.error('[App] loadInitialState error:', e.message);
    }
  }
}

const app = new App();
document.addEventListener('DOMContentLoaded', () => app.init());
export default app;