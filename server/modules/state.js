/**
 * state.js — 状态持久化管理
 * 使用 JSON 文件存储，支持 load/save/get/set
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_FILE = join(__dirname, '..', 'data', 'state.json');

const DEFAULT_STATE = {
  messages: [],       // 最近对话历史
  songHistory: [],   // 播放过的歌曲
  currentSong: null,  // 当前播放
  queue: [],          // 播放队列
  plan: [],           // 播单计划
  preferences: {},    // 用户偏好
  lastUpdate: null
};

class State {
  constructor() {
    this.data = { ...DEFAULT_STATE };
  }

  load() {
    try {
      if (existsSync(STATE_FILE)) {
        const raw = readFileSync(STATE_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        this.data = { ...DEFAULT_STATE, ...parsed };
        console.log('[state] loaded from', STATE_FILE);
      } else {
        console.log('[state] no state file, using defaults');
      }
    } catch (e) {
      console.error('[state] load error:', e.message);
    }
  }

  save() {
    try {
      const dir = dirname(STATE_FILE);
      // 确保目录存在
      import('fs').then(({ mkdirSync }) => {
        mkdirSync(dir, { recursive: true });
        writeFileSync(STATE_FILE, JSON.stringify(this.data, null, 2));
        console.log('[state] saved');
      }).catch(() => {
        writeFileSync(STATE_FILE, JSON.stringify(this.data, null, 2));
        console.log('[state] saved');
      });
    } catch (e) {
      console.error('[state] save error:', e.message);
    }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.data.lastUpdate = new Date().toISOString();
  }

  // 添加消息到历史
  addMessage(role, content) {
    this.data.messages.push({ role, content, time: new Date().toISOString() });
    // 保留最近 50 条
    if (this.data.messages.length > 50) {
      this.data.messages = this.data.messages.slice(-50);
    }
    this.save();
  }

  // 添加歌曲到历史
  addSong(song) {
    this.data.songHistory.push({ ...song, playedAt: new Date().toISOString() });
    // 保留最近 100 首
    if (this.data.songHistory.length > 100) {
      this.data.songHistory = this.data.songHistory.slice(-100);
    }
    this.save();
  }

  // 设置当前歌曲
  setCurrentSong(song) {
    this.data.currentSong = song;
    this.save();
  }

  // 更新队列
  setQueue(songs) {
    this.data.queue = songs;
    this.save();
  }

  // 获取最近播放的歌曲（用于避免重复）
  getRecentSongIds(count = 20) {
    return this.data.songHistory.slice(-count).map(s => s.id || s.songId);
  }
}

const state = new State();
state.load();

export default state;