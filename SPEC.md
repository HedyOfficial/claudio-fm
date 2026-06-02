# Claudio FM — AI 私人电台 · 复刻规格文档

## 1. 项目概述

**项目名称**：Claudio FM（克隆版）
**定位**：AI DJ 电台 - AI 旁白 + 音乐 Bed 播放
**核心功能**：AI DJ（Claudio）口播串联歌曲，逐字高亮 transcript，实时波形可视化

## 2. 技术架构

### 前端（单页 HTML）
- 纯 HTML/CSS/JS，无框架依赖
- Web Audio API（频谱分析 + 波形可视化）
- TTS 集成（VoceAPI / 火山引擎）

### 音频架构
```
Layer 1（人声轨道）: TTS 或预录音频（narrator.mp3）
Layer 2（音乐 Bed）: Apple Music 预览音频 或 本地 MP3
```

### 配色方案（oklch 色空间）
- Blue fluid: `oklch(0.62 0.17 256)`
- Violet fluid: `oklch(0.58 0.19 330)`
- Accent: `oklch(0.70 0.18 293)`

## 3. 功能清单

### 3.1 视觉层
- [ ] 流体渐变背景（蓝色 + 紫罗兰色光球，CSS动画）
- [ ] 56-bar 播放条波形可视化
- [ ] 词级 transcript 高亮（逐字变色）
- [ ] Tweaks 面板（色调/模糊/音量/波形强度）

### 3.2 音频层
- [ ] Intro/Narrator 音频播放（时间基准）
- [ ] Music Bed 音频播放（循环，intro结束后淡出）
- [ ] Web Audio 频谱分析连接至波形条

### 3.3 交互层
- [ ] 播放/暂停按钮
- [ ] 进度条拖拽定位
- [ ] 双说话人 transcript 显示（Claudio + mmguo）
- [ ] 当前时间 / 总时长显示

### 3.4 TTS 集成
- [ ] VoceAPI 或火山引擎 TTS
- [ ] 词级时间戳生成
- [ ] AI DJ 人设语气调校

## 4. 复刻任务分解

### Phase 1：静态版本（已完成分析）
- 流体背景 + 播放 UI + Transcript 结构
- 模拟数据（无TTS，使用示例音频）

### Phase 2：音频集成
- 分层音频播放逻辑
- Web Audio 波形连接

### Phase 3：TTS + 内容
- AI DJ 口播脚本
- TTS 合成 + 时间戳对齐

## 5. 文件结构

```
claudio-fm/
├── index.html        # 主页面
├── SPEC.md           # 本规格文档
├── assets/
│   ├── narrator.mp3  # AI DJ 口播音频
│   └── music.mp3     # 音乐 Bed
└── README.md
```

## 6. 参考实现细节

### CSS 动画关键帧
- `flow-blue`: 26s 循环，translate(-22vmin, -14vmin) → rotate(360deg)
- `flow-violet`: 34s 循环，translate(20vmin, 16vmin) → rotate(-360deg)
- `flow-accent`: 42s 循环

### Transcript 时间戳格式
```js
{ who: 'Claudio', start: 0.0, text: "This is Claudio." }
```
词级拆分：根据总时长 / wordCount 均匀分配

### Scrubber 波形条
56条，高度 = `6 + (n1*0.6 + n2*0.4) * env * 18`px
使用 sin 函数生成自然波动

## 7. TTS 集成方案

**推荐方案**：火山引擎 TTS
- 支持中文/英文
- 可调节语速/音调
- 费用低

**输入**：AI DJ 口播脚本
**输出**：MP3 音频 + 时间戳 JSON