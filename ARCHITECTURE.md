# Claudio FM — 完整架构规格 (v2)

## 系统目标

复刻秒秒Guo的AI私人电台，实现：
- Node.js 本地服务器作为核心
- Claude AI 作为DJ大脑
- 网易云音乐 API 作为音乐源
- Fish Audio 作为TTS
- 飞书日历 + OpenWeather 作为上下文输入
- PWA前端 + WebSocket实时推送

---

## 系统架构 (4层)

```
┌─────────────────────────────────────────────┐
│ Layer 4: PWA / localhost:8080              │
│ - Music Player UI                          │
│ - Service Worker (离线缓存)                 │
│ - WebSocket 实时推送                        │
│ - 歌曲预加载 (10秒提前)                     │
└────────────────┬────────────────────────────┘
                 │ HTTP + WS
┌────────────────▼────────────────────────────┐
│ Layer 3: Node.js Server (localhost:3000)   │
│ - Express HTTP API                         │
│ - WebSocket Server                         │
│ - 状态管理 / 持久化                         │
└────────────────┬────────────────────────────┘
                 │
┌────────────────▼────────────────────────────┐
│ Layer 2: 本地大脑 (modules/)               │
│ - router.js    — 意图路由                  │
│ - context.js   — Prompt组装                │
│ - claude.js    — Claude AI适配器           │
│ - scheduler.js — 播单调度                  │
│ - tts.js       — Fish Audio TTS管道        │
│ - state.db     — 状态持久化 (JSON文件)     │
└────────────────┬────────────────────────────┘
                 │
┌────────────────▼────────────────────────────┐
│ Layer 1: 外部API + 上下文                   │
│ - Claude AI (brain)                        │
│ - 网易云音乐 NeteaseCloudMusicApi          │
│ - Fish Audio (TTS)                        │
│ - 飞书日历 API (Feishu)                    │
│ - OpenWeather API                         │
│ - UPnP (推送到音箱)                        │
│ - 用户语料 (taste.md, routines.md)         │
└─────────────────────────────────────────────┘
```

---

## API 设计

### HTTP Contract

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/chat` | POST | 发送消息给AI DJ |
| `/api/now` | GET | 当前播放状态 |
| `/api/next` | GET | 下一首歌曲信息 |
| `/api/taste` | GET | 用户品味数据 |
| `/api/plan/today` | GET | 今日播单计划 |
| `/api/weather` | GET | 当前天气 |
| `/api/calendar` | GET | 今日日历事件 |
| `/api/queue` | GET | 当前播放队列 |
| `/ws/stream` | WS | WebSocket实时推送 |

### Claude 返回格式
```json
{
  "say": "今晚有点凉，让我们从这首歌开始...",
  "play": ["song_id_1", "song_id_2"],
  "reason": "用户喜欢70年代民谣，今晚气温较低",
  "segue": "平稳过渡到下一首"
}
```

---

## 模块设计

### router.js
- 解析用户输入/定时触发
- 简单命令 → 直接调用音乐API
- 自然语言 → 发给Claude处理

### context.js
- 组装Prompt上下文
- 合并：用户品味 + 作息规律 + 天气时间 + 历史记录

### claude.js
- 调用Claude AI (`claude -p --output json`)
- 解析AI返回的 `{say, play[], reason, segue}`
- 管理子进程通信

### scheduler.js
- 定时任务：早安播报07:00，晚间播报21:00
- 每小时心情检查
- 日历Hook触发

### tts.js
- 发送文本到Fish Audio API
- 本地缓存 `/tts/<hash>.mp3`
- 返回音频URL

### state.db
- 持久化：消息历史、歌曲历史、播单计划、用户偏好
- JSON文件存储

---

## 前端 (PWA)

### 目录结构
```
claudio-fm/
├── server/
│   ├── index.js          # Node.js服务器入口
│   ├── modules/
│   │   ├── router.js
│   │   ├── context.js
│   │   ├── claude.js
│   │   ├── scheduler.js
│   │   ├── tts.js
│   │   └── state.js
│   ├── routes/
│   │   ├── api.js
│   │   └── ws.js
│   └── data/
│       ├── taste.md
│       ├── routines.md
│       ├── playlists.json
│       └── state.json
├── public/
│   ├── index.html        # PWA主页面
│   ├── sw.js            # Service Worker
│   ├── manifest.json    # PWA清单
│   └── js/
│       ├── app.js       # 主应用逻辑
│       ├── player.js    # 播放器控制
│       └── ws-client.js # WebSocket客户端
├── tts/                  # TTS缓存目录
└── package.json
```

### PWA功能
- Service Worker 离线缓存
- 歌曲预加载 (提前10秒)
- WebSocket实时UI更新
- 背景播放支持

---

## 外部API配置

### Claude
- 使用 `claude -p --output json` CLI
- Max订阅免API key
- 输入：组装好的Context Window
- 输出：`{say, play[], reason, segue}`

### 网易云音乐
- 使用 `NeteaseCloudMusicApi` npm包
- 功能：搜索歌曲、获取URL、歌词、推荐

### Fish Audio
- API: `https://api.fish.audio/v1/tts`
- 缓存TTS结果避免重复请求

### 飞书日历
- 读取用户今日日程
- 作为DJ上下文输入

### OpenWeather
- 获取当前天气/温度
- 影响DJ播报内容

### UPnP
- 通过UPnP推送到家庭音箱
- 使用 ` upnp-mediarenderer-client` 或类似库

---

## 执行计划

### Phase 1: 项目框架
- [ ] 初始化 Node.js 项目结构
- [ ] 配置 package.json 依赖
- [ ] 设置目录结构

### Phase 2: 核心模块
- [ ] state.js — 状态管理
- [ ] router.js — 意图路由
- [ ] context.js — Prompt组装
- [ ] claude.js — Claude适配器
- [ ] tts.js — Fish Audio集成
- [ ] scheduler.js — 调度器

### Phase 3: 外部API
- [ ] 网易云音乐 API 接入
- [ ] 飞书日历 API 接入
- [ ] OpenWeather API 接入
- [ ] UPnP 音箱推送

### Phase 4: PWA前端
- [ ] index.html 完整实现
- [ ] WebSocket客户端
- [ ] Service Worker
- [ ] manifest.json

### Phase 5: 集成测试
- [ ] 端到端播放测试
- [ ] TTS合成测试
- [ ] API集成测试