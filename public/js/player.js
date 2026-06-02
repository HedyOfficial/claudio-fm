/**
 * player.js — 音频播放器控制
 * 管理播放/暂停/进度/歌曲切换 + TTS narrator + musicBed 双层混音
 *
 * Layer 1 (人声): TTS narrator — playNarrator(url) 触发
 * Layer 2 (音乐): musicBed — 通过 setMusicBed / setMusicBedSource 设置
 *
 * TTS 播放期间 musicBed 音量 fade 到 0.2（200ms）
 * TTS 结束后 musicBed 音量 fade 回到 0.8（500ms）
 */

class Player {
  constructor() {
    this.mainAudio = document.getElementById('audio-player');
    this.narratorAudio = null;   // TTS 人声
    this.musicBed = null;        // 背景音乐

    // Web Audio API
    this.audioContext = null;
    this.analyser = null;
    this.sourceNode = null;
    this.musicGainNode = null;    // 控制 musicBed 音量
    this.narratorGainNode = null;

    this.isPlaying = false;
    this.currentSong = null;
    this.progressInterval = null;
    this.vizAnimationId = null;
    this._vizBars = null;

    // musicBed 目标音量
    this._musicBedTargetVol = 0.8;
    this._musicBedCurrentVol = 0.8;
    this._musicBedFadeId = null;
    // Task 1 & 4: 56-bar visualizer
    this._waveIntensity = 1.0;
  }

  // ─── 初始化 ───────────────────────────────────────────────────────────────
  init(onProgress, onEnded) {
    this.onProgress = onProgress;
    this.onEnded = onEnded;

    // 主音频（歌曲）事件
    this.mainAudio.addEventListener('timeupdate', () => {
      if (this.onProgress) {
        this.onProgress(this.mainAudio.currentTime, this.mainAudio.duration);
      }
    });

    this.mainAudio.addEventListener('ended', () => {
      this.isPlaying = false;
      this._updateUI();
      if (this.onEnded) this.onEnded();
    });

    this.mainAudio.addEventListener('error', (e) => {
      console.error('[Player] audio error:', e);
    });

    // TTS narrator 结束后降低 musicBed
    this._setupNarratorEvents();
  }

  _setupNarratorEvents() {
    // narratorAudio 在 playNarrator 里动态创建，这里是占位
    // 实际事件在 playNarrator 中绑定
  }

  // ─── AudioContext 初始化（延迟，第一次播放时调用） ──────────────────────
  _ensureAudioContext() {
    if (this.audioContext) {
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume();
      }
      return;
    }
    try {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.8;

      // musicBed → musicGainNode → analyser → destination
      this.musicGainNode = this.audioContext.createGain();
      this.musicGainNode.gain.value = this._musicBedCurrentVol;

      // narrator → narratorGainNode → analyser → destination
      this.narratorGainNode = this.audioContext.createGain();
      this.narratorGainNode.gain.value = 1.0;

      // analyser → destination
      this.analyser.connect(this.audioContext.destination);

      console.log('[Player] AudioContext initialized');
    } catch (e) {
      console.warn('[Player] AudioContext init failed:', e.message);
    }
  }

  // ─── 歌曲播放 ─────────────────────────────────────────────────────────────
  async loadSong(songId, songName, artist) {
    this.currentSong = { id: songId, name: songName, artist };
    this._updateUI();
    return this.currentSong;
  }

  setSource(url) {
    this.mainAudio.src = url;
    this.mainAudio.load();
  }

  async play() {
    if (!this.mainAudio.src) {
      console.warn('[Player] play() called but no source set');
      return;
    }
    console.log('[Player] play() called with src:', this.mainAudio.src?.substring(0, 50) + '...');
    
    // 等待音频加载完成
    if (this.mainAudio.readyState < 2) {
      console.log('[Player] waiting for audio to load...');
      await new Promise((resolve) => {
        this.mainAudio.addEventListener('canplaythrough', resolve, { once: true });
        this.mainAudio.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 10000); // 10秒超时
      });
    }
    
    this._ensureAudioContext();
    console.log('[Player] AudioContext state:', this.audioContext?.state);
    
    try {
      await this.mainAudio.play();
      console.log('[Player] play() succeeded');
      this.isPlaying = true;
      this._updateUI();
      this._attachMainAudioToContext();
      this._startVisualizer();
    } catch (e) {
      console.error('[Player] play error:', e.message || e);
      window.dispatchEvent(new CustomEvent('player:playerror', {
        detail: { error: e, src: this.mainAudio.src, name: this.currentSong?.name }
      }));
    }
  }

  // 将 mainAudio 接入 Web Audio 节点树（仅首次需要）
  _attachMainAudioToContext() {
    if (this.sourceNode) return; // 已接入
    try {
      this.sourceNode = this.audioContext.createMediaElementSource(this.mainAudio);
      this.sourceNode.connect(this.analyser);
      this.analyser.connect(this.audioContext.destination);
    } catch (e) {
      console.warn('[Player] attach mainAudio failed:', e.message);
    }
  }

  pause() {
    this.mainAudio.pause();
    this.isPlaying = false;
    this._updateUI();
    this._stopVisualizer();
  }

  toggle() {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  seek(time) {
    this.mainAudio.currentTime = time;
  }

  seekPercent(percent) {
    if (this.mainAudio.duration) {
      this.mainAudio.currentTime = this.mainAudio.duration * percent;
    }
  }

  setVolume(vol) {
    this.mainAudio.volume = Math.max(0, Math.min(1, vol));
  }

  // ─── TTS Narrator ─────────────────────────────────────────────────────────
  /**
   * 播放 TTS 音频
   * @param {string} url - TTS MP3 URL（如 /tts/<hash>.mp3）
   * @returns {Promise} - 播放完成后 resolve
   */
  playNarrator(url) {
    return new Promise((resolve, reject) => {
      if (!url) {
        resolve();
        return;
      }

      console.log('[Player] playNarrator:', url);

      // 清理旧的 narrator
      if (this.narratorAudio) {
        this.narratorAudio.pause();
        this.narratorAudio.src = '';
        this.narratorAudio = null;
      }

      this._ensureAudioContext();

      this.narratorAudio = new Audio(url);
      this.narratorAudio.crossOrigin = 'anonymous';

      // narrator → narratorGainNode → analyser → destination
      try {
        const mediaSource = this.audioContext.createMediaElementSource(this.narratorAudio);
        mediaSource.connect(this.narratorGainNode);
        this.narratorGainNode.connect(this.analyser);
      } catch (e) {
        console.warn('[Player] narrator connect failed:', e.message);
        // 降级：直接播放
      }

      this.narratorAudio.addEventListener('play', () => {
        console.log('[Player] narrator started, fading musicBed to 0.2');
        this._fadeMusicBed(0.2, 200);
      });

      this.narratorAudio.addEventListener('ended', () => {
        console.log('[Player] narrator ended, fading musicBed back to 0.8');
        this._fadeMusicBed(0.8, 500);
        resolve();
      });

      this.narratorAudio.addEventListener('error', (e) => {
        console.error('[Player] narrator error:', e);
        this._fadeMusicBed(0.8, 500);
        resolve(); // 不阻塞主流程
      });

      this.narratorAudio.play().catch(e => {
        console.error('[Player] narrator play() failed:', e);
        this._fadeMusicBed(0.8, 500);
        resolve();
      });
    });
  }

  // ─── Music Bed ─────────────────────────────────────────────────────────────
  /**
   * 设置 music bed 音频源并循环播放（用于 Episode BGM）
   * @param {string} url - 音乐 URL
   */
  setMusicBed(url) {
    if (!url) return;
    this._ensureAudioContext();

    if (this.musicBed) {
      this.musicBed.pause();
      this.musicBed.src = '';
    }

    this.musicBed = new Audio(url);
    this.musicBed.crossOrigin = 'anonymous';
    this.musicBed.loop = true;
    this.musicBed.volume = this._musicBedCurrentVol;

    try {
      const bedSource = this.audioContext.createMediaElementSource(this.musicBed);
      bedSource.connect(this.musicGainNode);
      this.musicGainNode.connect(this.analyser);
    } catch (e) {
      console.warn('[Player] musicBed connect failed:', e.message);
    }

    // 首次播放（用户交互后）
    if (this.isPlaying || this.mainAudio.paused) {
      this.musicBed.play().catch(e => {
        console.warn('[Player] musicBed play failed:', e.message);
      });
    }
  }

  /**
   * 停止 music bed
   */
  stopMusicBed() {
    if (this.musicBed) {
      this.musicBed.pause();
      this.musicBed.src = '';
      this.musicBed = null;
    }
  }

  /**
   * 恢复 music bed 播放（主音频暂停后恢复）
   */
  resumeMusicBed() {
    if (this.musicBed && this.musicBed.src) {
      this.musicBed.play().catch(() => {});
    }
  }

  /**
   * 暂停 music bed
   */
  pauseMusicBed() {
    if (this.musicBed) {
      this.musicBed.pause();
    }
  }

  /**
   * Music bed 音量淡入淡出
   * @param {number} targetVol - 目标音量 0–1
   * @param {number} durationMs - 过渡时间（毫秒）
   */
  _fadeMusicBed(targetVol, durationMs) {
    if (!this.audioContext || !this.musicGainNode) {
      this._musicBedCurrentVol = targetVol;
      if (this.musicBed) this.musicBed.volume = targetVol;
      return;
    }

    if (this._musicBedFadeId) {
      cancelAnimationFrame(this._musicBedFadeId);
    }

    const startVol = this._musicBedCurrentVol;
    const startTime = this.audioContext.currentTime;
    const durationSec = durationMs / 1000;

    const doFade = () => {
      if (!this.audioContext || !this.musicGainNode) return;
      const elapsed = this.audioContext.currentTime - startTime;
      const t = Math.min(elapsed / durationSec, 1);
      const eased = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // ease-in-out
      const vol = startVol + (targetVol - startVol) * eased;
      this.musicGainNode.gain.setValueAtTime(vol, this.audioContext.currentTime);
      this._musicBedCurrentVol = vol;
      if (this.musicBed) this.musicBed.volume = vol;

      if (t < 1) {
        this._musicBedFadeId = requestAnimationFrame(doFade);
      } else {
        this._musicBedFadeId = null;
      }
    };

    this._musicBedFadeId = requestAnimationFrame(doFade);
  }

  // ─── 视觉器 — 56-bar spectrum ───────────────────────────────────────────
  _initAudioContext() {
    this._ensureAudioContext();
  }

  // Task 1: Dynamically create 56 bars in viz container
  _ensure56Bars() {
    const container = document.getElementById('viz-bars');
    if (!container) return;
    if (container.querySelectorAll('.viz-bar').length >= 56) return;
    container.innerHTML = '';
    for (let i = 0; i < 56; i++) {
      const bar = document.createElement('div');
      bar.className = 'viz-bar';
      // Alternating blue / violet / accent
      if (i % 3 === 0)      bar.classList.add('blue-bar');
      else if (i % 3 === 1) bar.classList.add('violet-bar');
      else                   bar.classList.add('accent-bar');
      bar.style.height = '6px';
      container.appendChild(bar);
    }
    this._vizBars = null; // reset cache
  }

  // Task 1: 56-bar visualizer — formula: 6 + (n1*0.6 + n2*0.4) * env * sinWave * intensity * 18
  _startVisualizer() {
    if (this.vizAnimationId) return;
    this._ensure56Bars();
    const bars = this._getVizBars();
    if (!bars || bars.length === 0) return;
    const BARS = bars.length; // 56
    const bufferLength = this.analyser ? this.analyser.frequencyBinCount : 64;
    const dataArray = new Uint8Array(bufferLength);
    const env = 0.003921568; // 1/255
    let frame = 0;

    const animate = () => {
      if (!this.isPlaying) return;
      this.vizAnimationId = requestAnimationFrame(animate);
      frame++;
      if (this.analyser) this.analyser.getByteFrequencyData(dataArray);

      for (let i = 0; i < BARS; i++) {
        // Map bar index to two adjacent frequency bins (bilinear interpolation)
        const t = i / BARS;
        const binIdx = Math.floor(t * (bufferLength - 1));
        const binFrac = (t * (bufferLength - 1)) - binIdx;
        const n1 = (dataArray[binIdx] || 0) * env;
        const n2 = (dataArray[Math.min(binIdx + 1, bufferLength - 1)] || 0) * env;
        // sin wave for natural sway
        const sinWave = 0.5 + 0.5 * Math.sin((i / BARS) * Math.PI * 2 + frame * 0.12);
        const audioEnergy = n1 * 0.6 + n2 * 0.4;
        const height = Math.max(6, (6 + audioEnergy * sinWave * this._waveIntensity * 18));
        bars[i].style.height = `${height.toFixed(1)}px`;
      }
    };
    animate();
  }

  // Task 1: Stop visualizer — reset all bars to min height
  _stopVisualizer() {
    if (this.vizAnimationId) {
      cancelAnimationFrame(this.vizAnimationId);
      this.vizAnimationId = null;
    }
    const bars = this._getVizBars();
    if (bars && bars.length > 0) {
      bars.forEach(bar => { if (bar) bar.style.height = '6px'; });
    }
  }

  // Task 4: Set wave intensity (0.0 – 2.0)
  setWaveIntensity(v) {
    this._waveIntensity = Math.max(0, Math.min(2, v));
  }

  _getVizBars() {
    if (!this._vizBars) {
      const el = document.getElementById('viz-bars');
      if (el) this._vizBars = Array.from(el.querySelectorAll('.viz-bar'));
    }
    return this._vizBars;
  }

  _updateUI() {
    const disc = document.getElementById('album-disc');
    const playIcon = document.getElementById('icon-play');
    const pauseIcon = document.getElementById('icon-pause');
    const vizBars = document.getElementById('viz-bars');

    if (disc) disc.classList.toggle('playing', this.isPlaying);
    if (playIcon) playIcon.style.display = this.isPlaying ? 'none' : 'block';
    if (pauseIcon) pauseIcon.style.display = this.isPlaying ? 'block' : 'none';
    if (vizBars) vizBars.classList.toggle('playing', this.isPlaying);
  }

  // ─── 工具 ──────────────────────────────────────────────────────────────────
  getCurrentTime() { return this.mainAudio.currentTime || 0; }
  getDuration() { return this.mainAudio.duration || 0; }
  getState() { return this.isPlaying; }

  destroy() {
    if (this.narratorAudio) {
      this.narratorAudio.pause();
      this.narratorAudio = null;
    }
    if (this.musicBed) {
      this.musicBed.pause();
      this.musicBed = null;
    }
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
  }
}

const player = new Player();
export default player;
