/**
 * scheduler.js — 定时任务调度 + Episode 管理
 * 早安播报 07:00，晚间播报 21:00，Episode播放，每小时天气/日历检查
 */

import { setInterval, clearInterval } from 'timers';
import state from './state.js';
import { speak } from './tts.js';
import { buildContext } from './context.js';
import { ask } from './claude.js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const PLAYLISTS_FILE = join(DATA_DIR, 'playlists.json');

// 定时任务配置
const SCHEDULES = {
  morning: { hour: 7, minute: 0, enabled: true, label: '早安播报' },
  noon: { hour: 12, minute: 0, enabled: true, label: '午间播报' },
  afternoon: { hour: 15, minute: 0, enabled: true, label: '午后播报' },
  evening: { hour: 18, minute: 0, enabled: true, label: '傍晚播报' },
  night: { hour: 21, minute: 0, enabled: true, label: '晚间播报' },
  lateNight: { hour: 23, minute: 0, enabled: true, label: '深夜播报' }
};

// 小时检查（每小时）
const HOURLY_CHECK_INTERVAL = 60 * 60 * 1000; // 1小时

// Episode 播出时间
const EPISODE_START_HOUR = 21;
const EPISODE_END_HOUR = 23;
const LATE_NIGHT_START_HOUR = 23;

class Scheduler {
  constructor() {
    this.intervals = [];
    this.morningDone = false;
    this.noonDone = false;
    this.afternoonDone = false;
    this.eveningDone = false;
    this.nightDone = false;
    this.lateNightDone = false;
    this.episodePlayed = false;
  }

  /** 加载 playlists.json 中的 episode 列表 */
  loadEpisodes() {
    try {
      if (existsSync(PLAYLISTS_FILE)) {
        const raw = readFileSync(PLAYLISTS_FILE, 'utf-8');
        const data = JSON.parse(raw);
        return data.episodes || [];
      }
    } catch (e) {
      console.error('[scheduler] loadEpisodes error:', e.message);
    }
    return [];
  }

  /** 根据时间判断当前时段 */
  getTimeSlot() {
    const hour = new Date().getHours();
    if (hour >= EPISODE_START_HOUR && hour < EPISODE_END_HOUR) return 'prime';
    if (hour >= LATE_NIGHT_START_HOUR || hour < 5) return 'late_night';
    if (hour >= 5 && hour < 12) return 'morning';
    return 'evening';
  }

  /** 选择适合当前时段的 episode */
  selectEpisodeForNow() {
    const episodes = this.loadEpisodes();
    if (episodes.length === 0) return null;

    const slot = this.getTimeSlot();
    console.log(`[scheduler] time slot: ${slot}`);

    // 深夜场：优先选择 "雨夜" 或 "深夜" 主题的 episode
    if (slot === 'late_night') {
      const lateEp = episodes.find(ep => 
        ep.title?.toLowerCase().includes('rain') ||
        ep.theme?.toLowerCase().includes('深夜') ||
        ep.theme?.toLowerCase().includes('night')
      );
      if (lateEp) return lateEp;
    }

    // 黄金时段：优先选择 Pilot 或第一个 episode
    if (slot === 'prime') {
      return episodes.find(ep => ep.id === 'pilot') || episodes[0];
    }

    // 默认返回第一个
    return episodes[0];
  }

  /** 获取 episode 中的歌曲ID列表（供前端播放） */
  getEpisodeSongIds(episode) {
    if (!episode || !episode.songs) return [];
    return episode.songs.map(s => s.id || s);
  }

  /** 获取 episode 歌曲信息（完整对象，供前端直接使用） */
  getEpisodeSongs(episode) {
    if (!episode || !episode.songs) return [];
    return episode.songs.map(s => ({
      id: s.id || s,
      name: s.name || s.title || 'Unknown',
      artist: s.artist || 'Unknown',
      album: s.album || '',
      mood: s.mood || []
    }));
  }

  /** 播放指定 episode（通过 WebSocket 广播给前端） */
  playEpisode(episode) {
    if (!episode) return;
    console.log(`[scheduler] playing episode: ${episode.title}`);

    const songs = this.getEpisodeSongIds(episode);

    if (global.io) {
      global.io.emit('episode', {
        id: episode.id,
        title: episode.title,
        description: episode.description,
        theme: episode.theme,
        songs,
        songList: this.getEpisodeSongs(episode)
      });
    }
  }

  checkSchedules() {
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    
    // 早安播报 07:00
    if (SCHEDULES.morning.enabled && hour === 7 && minute === 0 && !this.morningDone) {
      this.morningDone = true;
      this.doMorningReport();
    }
    
    // 午间播报 12:00
    if (SCHEDULES.noon.enabled && hour === 12 && minute === 0 && !this.noonDone) {
      this.noonDone = true;
      this.doNoonReport();
    }
    
    // 午后播报 15:00
    if (SCHEDULES.afternoon.enabled && hour === 15 && minute === 0 && !this.afternoonDone) {
      this.afternoonDone = true;
      this.doAfternoonReport();
    }
    
    // 傍晚播报 18:00
    if (SCHEDULES.evening.enabled && hour === 18 && minute === 0 && !this.eveningDone) {
      this.eveningDone = true;
      this.doEveningReport();
    }
    
    // 晚间播报 21:00 — 同时触发 Episode 播放
    if (SCHEDULES.night.enabled && hour === 21 && minute === 0 && !this.nightDone) {
      this.nightDone = true;
      this.doNightReport();
      // 自动播放晚间 Episode
      const episode = this.selectEpisodeForNow();
      if (episode) {
        setTimeout(() => this.playEpisode(episode), 8000);
      }
    }
    
    // 深夜播报 23:00 — 播放深夜专属内容
    if (SCHEDULES.lateNight.enabled && hour === 23 && minute === 0 && !this.lateNightDone) {
      this.lateNightDone = true;
      this.doLateNightReport();
      const episode = this.selectEpisodeForNow();
      if (episode) this.playEpisode(episode);
    }
  }

  async doMorningReport() {
    console.log('[scheduler] morning report triggered');
    try {
      // 获取天气信息
      const weather = await this.app?.getWeather?.() || null;
      
      const weatherMsg = this.buildWeatherMessage(weather, 'morning');
      
      const context = buildContext({
        userMessage: `早上好！${weatherMsg}请做一个温馨的早安播报。`,
        weather,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      // 通知前端显示早安Mode
      if (global.io) {
        global.io.emit('mode', { mode: 'morning', label: '☀ 早安Mode', active: true });
      }
      
      console.log('[scheduler] morning report done');
    } catch (e) {
      console.error('[scheduler] morning report error:', e.message);
    }
  }

  async doNoonReport() {
    console.log('[scheduler] noon report triggered');
    try {
      const weather = await this.app?.getWeather?.() || null;
      
      const weatherMsg = this.buildWeatherMessage(weather, 'noon');
      
      const context = buildContext({
        userMessage: `中午好！${weatherMsg}请做一个轻松愉快的午间播报。`,
        weather,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      if (global.io) {
        global.io.emit('mode', { mode: 'noon', label: '🌤 午间Mode', active: true });
      }
      
      console.log('[scheduler] noon report done');
    } catch (e) {
      console.error('[scheduler] noon report error:', e.message);
    }
  }

  async doAfternoonReport() {
    console.log('[scheduler] afternoon report triggered');
    try {
      const weather = await this.app?.getWeather?.() || null;
      
      const weatherMsg = this.buildWeatherMessage(weather, 'afternoon');
      
      const context = buildContext({
        userMessage: `下午好！${weatherMsg}请做一个轻松的午后播报。`,
        weather,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      if (global.io) {
        global.io.emit('mode', { mode: 'afternoon', label: '🌥 午后Mode', active: true });
      }
      
      console.log('[scheduler] afternoon report done');
    } catch (e) {
      console.error('[scheduler] afternoon report error:', e.message);
    }
  }

  async doEveningReport() {
    console.log('[scheduler] evening report triggered');
    try {
      const weather = await this.app?.getWeather?.() || null;
      
      const weatherMsg = this.buildWeatherMessage(weather, 'evening');
      
      const context = buildContext({
        userMessage: `傍晚好！${weatherMsg}请做一个温馨的傍晚播报。`,
        weather,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      if (global.io) {
        global.io.emit('mode', { mode: 'evening', label: '🌅 傍晚Mode', active: true });
      }
      
      console.log('[scheduler] evening report done');
    } catch (e) {
      console.error('[scheduler] evening report error:', e.message);
    }
  }

  async doNightReport() {
    console.log('[scheduler] night report triggered');
    try {
      const weather = await this.app?.getWeather?.() || null;
      const calendarEvents = await this.app?.getCalendarEvents?.() || [];
      
      const weatherMsg = this.buildWeatherMessage(weather, 'night');
      
      const context = buildContext({
        userMessage: `晚上好！${weatherMsg}请做一个晚间播报，并介绍接下来的节目。`,
        weather,
        calendarEvents,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      if (global.io) {
        global.io.emit('mode', { mode: 'night', label: '🌙 晚间Mode', active: true });
      }
      
      console.log('[scheduler] night report done');
    } catch (e) {
      console.error('[scheduler] night report error:', e.message);
    }
  }

  async doLateNightReport() {
    console.log('[scheduler] late night report triggered');
    try {
      const weather = await this.app?.getWeather?.() || null;
      
      const weatherMsg = this.buildWeatherMessage(weather, 'lateNight');
      
      const context = buildContext({
        userMessage: `夜深了。${weatherMsg}请做一个安静舒缓的深夜播报。`,
        weather,
        recentSongs: state.get('songHistory') || []
      });
      
      const result = await ask(context);
      
      if (result.say) {
        await speak(result.say);
        state.addMessage('claudio', result.say);
      }
      
      if (global.io) {
        global.io.emit('mode', { mode: 'lateNight', label: '🌌 深夜Mode', active: true });
      }
      
      console.log('[scheduler] late night report done');
    } catch (e) {
      console.error('[scheduler] late night report error:', e.message);
    }
  }

  /** 构建天气提示消息，根据时间段和天气类型动态生成 */
  buildWeatherMessage(weather, timeSlot) {
    if (!weather || !weather.city) {
      return '';
    }
    
    const { temp, desc, wind } = weather;
    const tempNum = parseFloat(temp);
    
    // 根据天气描述判断天气类型
    let weatherType = 'sunny';
    if (desc.includes('雨') || desc.includes('雷')) weatherType = 'rainy';
    if (desc.includes('雪')) weatherType = 'snowy';
    if (desc.includes('云') && !desc.includes('晴')) weatherType = 'cloudy';
    if (desc.includes('雾') || desc.includes('霾')) weatherType = 'foggy';
    
    // 根据时间段和天气类型生成提示
    const messages = {
      morning: {
        sunny: `今天${weather.city}天气晴朗，气温${temp}℃，适合外出活动。`,
        rainy: `今天${weather.city}有${desc}，气温${temp}℃，记得带伞。`,
        snowy: `今天${weather.city}有${desc}，气温${temp}℃，注意保暖。`,
        cloudy: `今天${weather.city}${desc}，气温${temp}℃。`,
        foggy: `今天${weather.city}${desc}，气温${temp}℃，出行注意安全。`
      },
      noon: {
        sunny: `${weather.city}现在阳光明媚，${temp}℃，${wind}风。`,
        rainy: `${weather.city}现在${desc}，${temp}℃，记得带伞。`,
        snowy: `${weather.city}现在${desc}，${temp}℃，注意保暖。`,
        cloudy: `${weather.city}现在${desc}，${temp}℃。`,
        foggy: `${weather.city}现在${desc}，${temp}℃，注意安全。`
      },
      afternoon: {
        sunny: `${weather.city}下午天气晴朗，${temp}℃，${wind}风，适合放松心情。`,
        rainy: `${weather.city}下午${desc}，${temp}℃，雨声相伴，适合静静聆听。`,
        snowy: `${weather.city}下午${desc}，${temp}℃，温暖的音乐陪你度过。`,
        cloudy: `${weather.city}下午${desc}，${temp}℃，享受悠闲时光。`,
        foggy: `${weather.city}下午${desc}，${temp}℃，朦胧的午后时光。`
      },
      evening: {
        sunny: `${weather.city}傍晚天气不错，${temp}℃，${wind}风。`,
        rainy: `${weather.city}傍晚${desc}，${temp}℃，雨天的傍晚格外温馨。`,
        snowy: `${weather.city}傍晚${desc}，${temp}℃，雪花纷飞的夜晚。`,
        cloudy: `${weather.city}傍晚${desc}，${temp}℃。`,
        foggy: `${weather.city}傍晚${desc}，${temp}℃。`
      },
      night: {
        sunny: `今晚${weather.city}天气晴朗，${temp}℃，${wind}风。`,
        rainy: `今晚${weather.city}${desc}，${temp}℃，雨声伴你入眠。`,
        snowy: `今晚${weather.city}${desc}，${temp}℃，雪夜静谧。`,
        cloudy: `今晚${weather.city}${desc}，${temp}℃。`,
        foggy: `今晚${weather.city}${desc}，${temp}℃。`
      },
      lateNight: {
        sunny: `夜深了，${weather.city}${desc}，${temp}℃，${wind}风。`,
        rainy: `夜深了，${weather.city}${desc}，${temp}℃，让雨声伴你入眠。`,
        snowy: `夜深了，${weather.city}${desc}，${temp}℃，静谧的雪夜。`,
        cloudy: `夜深了，${weather.city}${desc}，${temp}℃。`,
        foggy: `夜深了，${weather.city}${desc}，${temp}℃。`
      }
    };
    
    return messages[timeSlot]?.[weatherType] || `${weather.city}当前${desc}，${temp}℃。`;
  }

  start(app) {
    this.app = app;
    console.log('[scheduler] starting...');
    
    // 每日重置标志（每天00:00）
    this.intervals.push(setInterval(() => {
      this.morningDone = false;
      this.noonDone = false;
      this.afternoonDone = false;
      this.eveningDone = false;
      this.nightDone = false;
      this.lateNightDone = false;
      this.episodePlayed = false;
      console.log('[scheduler] daily flags reset');
    }, 24 * 60 * 60 * 1000));
    
    // 每分钟检查定时任务
    const checkInterval = setInterval(() => {
      this.checkSchedules();
    }, 60 * 1000);
    this.intervals.push(checkInterval);
    
    // 每小时检查天气/日历
    this.intervals.push(setInterval(() => {
      this.hourlyCheck();
    }, HOURLY_CHECK_INTERVAL));
    
    console.log('[scheduler] started');
  }

  async hourlyCheck() {
    console.log('[scheduler] hourly check...');
    try {
      // 更新天气
      const weather = await this.app?.getWeather?.() || null;
      state.set('lastWeather', weather);
      
      // 更新日历
      const events = await this.app?.getCalendarEvents?.() || [];
      state.set('lastCalendarEvents', events);
      
      console.log('[scheduler] hourly check done');
    } catch (e) {
      console.error('[scheduler] hourly check error:', e.message);
    }
  }

  stop() {
    this.intervals.forEach(id => clearInterval(id));
    this.intervals = [];
    console.log('[scheduler] stopped');
  }
}

const scheduler = new Scheduler();

export default scheduler;