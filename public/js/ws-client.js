/**
 * ws-client.js — WebSocket 客户端
 * 连接 /ws/stream，接收实时推送
 */

class WSClient {
  constructor() {
    this.ws = null;
    this.reconnectDelay = 3000;
    this.reconnectTimer = null;
    this.clientId = null;
    this.listeners = {};
  }

  connect() {
    // 确保连接 ws://localhost:3000/ws/stream
    const url = 'ws://localhost:3000/ws/stream';

    try {
      this.ws = new WebSocket(url);
      this.ws.onopen = this._onOpen.bind(this);
      this.ws.onmessage = this._onMessage.bind(this);
      this.ws.onclose = this._onClose.bind(this);
      this.ws.onerror = this._onError.bind(this);
    } catch (e) {
      console.error('[WS] connect error:', e);
      this._scheduleReconnect();
    }
  }

  _onOpen() {
    console.log('[WS] connected');
    this._updateStatus(true);
    this.reconnectDelay = 3000;
    clearTimeout(this.reconnectTimer);
    
    // 发送心跳
    this._pingInterval = setInterval(() => {
      this.send({ type: 'ping' });
    }, 25000);
  }

  _onMessage(event) {
    try {
      const data = JSON.parse(event.data);
      
      switch (data.type) {
        case 'connected':
          this.clientId = data.clientId;
          console.log('[WS] client id:', this.clientId);
          break;
          
        case 'play_state':
          this._emit('play_state', data);
          break;
          
        case 'tts':
          this._emit('tts', data);
          break;
          
        case 'mode':
          this._emit('mode', data);
          break;
        
        case 'episode':
          this._emit('episode', data);
          break;
        
        case 'chat_response':
          this._emit('chat_response', data);
          break;
          
        case 'status_update':
          this._emit('status_update', data);
          break;
          
        case 'pong':
          // 心跳响应
          break;
      }
    } catch (e) {
      console.error('[WS] message parse error:', e);
    }
  }

  _onClose() {
    console.log('[WS] disconnected');
    this._updateStatus(false);
    clearInterval(this._pingInterval);
    this._scheduleReconnect();
  }

  _onError(error) {
    console.error('[WS] error:', error);
  }

  _scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      console.log('[WS] reconnecting...');
      this.connect();
    }, this.reconnectDelay);
    // 指数退避
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
  }

  send(data) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  on(event, callback) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(callback);
  }

  off(event, callback) {
    if (!this.listeners[event]) return;
    this.listeners[event] = this.listeners[event].filter(cb => cb !== callback);
  }

  _emit(event, data) {
    const callbacks = this.listeners[event] || [];
    callbacks.forEach(cb => cb(data));
  }

  _updateStatus(connected) {
    const dot = document.getElementById('ws-dot');
    const text = document.getElementById('ws-text');
    if (dot) {
      dot.style.background = connected ? '#4ade80' : '#ef4444';
      dot.style.animation = connected ? 'pulse 2s ease-in-out infinite' : 'none';
    }
    if (text) {
      text.textContent = connected ? 'Live' : 'Reconnecting...';
    }
  }

  // 上报播放状态
  reportStatus(state) {
    this.send({ type: 'status', ...state });
  }
}

const wsClient = new WSClient();
export default wsClient;