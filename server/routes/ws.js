/**
 * routes/ws.js — WebSocket 服务器
 * 实时推送 now-playing 更新，客户端心跳管理
 */

import { WebSocketServer } from 'ws';

let wss = null;
const clients = new Map(); // ws -> { id, lastPing }

function broadcast(data, exclude = null) {
  if (!wss) return;
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client !== exclude && client.readyState === 1) {
      client.send(msg);
    }
  });
}

function heartbeat(ws) {
  ws.isAlive = true;
}

export function setupWS(server) {
  wss = new WebSocketServer({ server, path: '/ws/stream' });
  
  wss.on('connection', (ws, req) => {
    const clientId = `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    clients.set(ws, { id: clientId, lastPing: Date.now() });
    
    console.log('[ws] client connected:', clientId, 'total:', clients.size);
    
    // 发送欢迎消息
    ws.send(JSON.stringify({
      type: 'connected',
      clientId,
      message: 'Connected to Claudio FM'
    }));
    
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        handleMessage(ws, msg);
      } catch (e) {
        console.error('[ws] message parse error:', e.message);
      }
    });
    
    ws.on('pong', () => {
      const client = clients.get(ws);
      if (client) client.lastPing = Date.now();
    });
    
    ws.on('close', () => {
      const client = clients.get(ws);
      console.log('[ws] client disconnected:', client?.id, 'total:', clients.size - 1);
      clients.delete(ws);
    });
    
    ws.on('error', (err) => {
      console.error('[ws] client error:', err.message);
    });
  });
  
  // 心跳检测
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach(ws => {
      if (ws.isAlive === false) {
        clients.delete(ws);
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
  
  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });
  
  console.log('[ws] WebSocket server ready at /ws/stream');
}

// 处理客户端消息
function handleMessage(ws, msg) {
  const client = clients.get(ws);
  
  switch (msg.type) {
    case 'ping':
      ws.send(JSON.stringify({ type: 'pong', time: Date.now() }));
      break;
      
    case 'subscribe':
      // 客户端订阅特定事件
      console.log('[ws] client subscribed:', client?.id, msg.channel);
      break;
      
    case 'status':
      // 客户端报告播放状态
      broadcast({
        type: 'status_update',
        clientId: client?.id,
        isPlaying: msg.isPlaying,
        progress: msg.progress,
        currentSong: msg.currentSong
      });
      break;
      
    default:
      console.log('[ws] unknown message type:', msg.type);
  }
}

// 对外暴露广播方法
export function broadcastPlayState(state) {
  broadcast({ type: 'play_state', ...state });
}

export function broadcastTTS(say, url) {
  broadcast({ type: 'tts', say, url });
}

export function broadcastChat(say, songs, reason, segue) {
  broadcast({ type: 'chat_response', say, play: songs, reason, segue });
}

export function getClientCount() {
  return clients.size;
}

export default { setupWS, broadcastPlayState, broadcastTTS, broadcastChat };