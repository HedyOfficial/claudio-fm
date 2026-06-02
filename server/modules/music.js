/**
 * music.js — QQMusic Web API 集成（支持本地API回退）
 *
 * 优先级：公共API（主） > 本地API（备用）
 *
 * 公共API：
 *   - 搜索：https://c.y.qq.com/soso/fcgi-bin/client_search_cp
 *   - vkey+URL：https://u.y.qq.com/cgi-bin/musicu.fcg (vkey) + https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg
 *   - 歌词：https://u.y.qq.com/cgi-bin/musicu.fcg
 *
 * 本地API（http://localhost:3200）：
 *   - 歌词：GET /getLyric?songmid=<mid>   ✅ 可用
 *   - 搜索/URL：⚠️ cookie过期导致空结果（仅供参考）
 */

import fetch from 'node-fetch';
import fs from 'fs';
import path from 'path';

// ──────────────────────────────────────────────
// 配置
// ──────────────────────────────────────────────

const LOCAL_API = 'http://localhost:3200';
const GUID = '1429839143';

// iTunes Search API — 用作 QQMusic 失效时的备选音频源（30秒预览）
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';

/**
 * iTunes 搜索（返回匹配结果，用于回退到 iTunes 预览）
 * @param {string} name - 歌曲名
 * @param {string} singer - 歌手名（可选）
 * @returns {Promise<{previewUrl: string, trackName: string, artistName: string, trackTimeMillis: number}|null>}
 */
async function searchViaITunes(name, singer) {
  try {
    // 规范化：去除标点符号、空格用于比较
    const norm = (s) => (s || '').toLowerCase().replace(/[()（）、,，.。!！?？\s\-\-_]/g, '');
    const normName = norm(name);
    const normSinger = norm(singer || '');

    // 搜索策略：song + artist > song only
    const terms = singer ? [`${name} ${singer}`, name] : [name];

    for (const term of terms) {
      const url = `${ITUNES_SEARCH_URL}?term=${encodeURIComponent(term)}&media=music&limit=8&entity=song`;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) continue;
      const data = await res.json();
      const results = data?.results || [];
      if (results.length === 0) continue;

      /**
       * 中文→罗马化检测：query短（≤4字符）而iTunes结果长（长度比>3）时触发
       * 例如："稻香"(2) vs "Rice Field"(10) → ratio=5 → 罗马化
       */
      const isRomanized = (resultTrackName) => {
        if (normName.length === 0) return false;
        const rtNorm = norm(resultTrackName);
        if (rtNorm.length === 0) return false;
        return normName.length <= 4 && rtNorm.length / normName.length > 3;
      };

      // 优先：歌名 + 歌手名都匹配（支持中文→罗马化）
      let match = results.find(r => {
        const rn = norm(r.trackName), ra = norm(r.artistName || '');
        if (isRomanized(r.trackName)) return ra.includes(normSinger) || normSinger.includes(ra) || normSinger.length === 0;
        return normName.includes(rn) || rn.includes(normName);
      });
      if (!match && normSinger.length > 0) {
        match = results.find(r =>
          norm(r.artistName || '').includes(normSinger) || normSinger.includes(norm(r.artistName || ''))
        );
      }
      // 罗马化兜底：取第一个iTunes结果
      if (!match && isRomanized(results[0]?.trackName || '')) match = results[0];
      if (match) {
        console.log(`[music] iTunes match: ${match.trackName} - ${match.artistName}`);
        return buildResult(match, name, singer);
      }

      // 回退：歌名包含搜索词（支持中文→罗马化）
      match = results.find(r => {
        const rn = norm(r.trackName);
        if (isRomanized(r.trackName)) return true;
        return normName.includes(rn) || rn.includes(normName);
      });
      // 罗马化兜底
      if (!match && isRomanized(results[0]?.trackName || '')) match = results[0];
      if (match) {
        console.log(`[music] iTunes loose match: ${match.trackName} - ${match.artistName}`);
        return buildResult(match, name, singer);
      }
    }

    return null;
  } catch (err) {
    console.warn('[music] iTunes search failed:', err.message);
    return null;
  }
}

function buildResult(entry, originalName, originalSinger) {
  if (!entry?.previewUrl) return null;
  return {
    previewUrl: entry.previewUrl,
    trackName: entry.trackName || originalName,
    artistName: entry.artistName || originalSinger || 'Unknown',
    trackTimeMillis: entry.trackTimeMillis || 0,
    artworkUrl: entry.artworkUrl100 || entry.artworkUrl60 || null,
    collectionName: entry.collectionName || entry.trackName || '',
  };
}

/**
 * iTunes 搜索 - 返回所有候选（用于 DRM 跳过）
 * @returns {Promise<Array>}
 */
async function searchViaITunesAllCandidates(name, singer) {
  try {
    const norm = (s) => (s || '').toLowerCase().replace(/[()（）、,，.。!！?？\s\-\-_]/g, '');
    const normName = norm(name);
    const normSinger = norm(singer || '');
    const terms = singer ? [`${name} ${singer}`, name] : [name];
    const candidates = [];

    for (const term of terms) {
      const url = `${ITUNES_SEARCH_URL}?term=${encodeURIComponent(term)}&media=music&limit=8&entity=song`;
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) continue;
      const data = await res.json();
      const results = data?.results || [];

      for (const r of results) {
        if (!r.previewUrl) continue;
        const normTrack = norm(r.trackName), normArtist = norm(r.artistName || '');
        const romanized = normName.length > 0 && norm(r.trackName).length > 0 && normName.length <= 4 && norm(r.trackName).length / normName.length > 3;
        const trackMatch = romanized || (normName.length === 0 || normTrack.length === 0
          ? true
          : normName.includes(normTrack) || normTrack.includes(normName));
        // 当歌曲被判定为罗马化时，歌手名用宽松匹配（中文query的歌手名不会等于罗马化后的形式）
        const artistMatch = romanized
          ? true
          : (normSinger.length === 0 || normArtist.includes(normSinger) || normSinger.includes(normArtist));
        if (trackMatch && artistMatch) {
          candidates.push(buildResult(r, name, singer));
        }
      }
      if (candidates.length > 0) break;
    }
    return candidates.filter(c => c?.previewUrl);
  } catch (err) {
    console.warn('[music] iTunes search failed:', err.message);
    return [];
  }
}

/**
 * QQMusic CDN 可用性探测（HEAD 请求，快速判断 URL 是否可访问）
 * 注意：对于 iTunes CDN，HEAD 返回 audio/x-m4p 但 GET 返回 DRM-free m4a，
 * 需要用 GET 前100字节做二次验证。
 * @param {string} url
 * @returns {Promise<{ok: boolean, status: number, contentType: string|null}>}
 */
async function probeUrl(url) {
  if (!url) return { ok: false, status: 0, contentType: null };
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    const contentType = res.headers.get('content-type') || null;
    const ok = res.ok || res.status === 206;
    
    // 如果 HEAD 返回 audio/x-m4p，进一步用 GET 前100字节验证实际格式
    // iTunes CDN 对 DRM 保护的文件 HEAD 返回 x-m4p，但实际 GET 可能是 DRM-free
    if (ok && contentType && contentType.includes('audio/x-m4p')) {
      try {
        const verifyRes = await fetch(url, {
          method: 'GET',
          headers: { 'Range': 'bytes=0-99' },
          signal: AbortSignal.timeout(8000)
        });
        if (verifyRes.ok || verifyRes.status === 206) {
          const firstBytes = await verifyRes.arrayBuffer();
          const view = new Uint8Array(firstBytes);
          // ftyp box magic bytes: 66 74 79 70 (ftyp)
          if (view[4] === 0x66 && view[5] === 0x74 && view[6] === 0x79 && view[7] === 0x70) {
            // M4A/M4V container — DRM-free (FairPlay DRM would have encrypted container)
            return { ok: true, status: verifyRes.status, contentType: 'audio/mp4' };
          }
          // Other format (possibly encrypted or different container)
        }
      } catch { /* ignore verification failure, keep original HEAD result */ }
    }
    
    return { ok, status: res.status, contentType };
  } catch {
    return { ok: false, status: 0, contentType: null };
  }
}

/** 读取 .env 中的 QQMUSIC_COOKIE（兼容 node-fetch 简单使用场景） */
function getCookie() {
  try {
    const envPath = path.join(process.cwd(), '.env');
    const envContent = fs.readFileSync(envPath, 'utf-8');
    const m = envContent.match(/^QQMUSIC_COOKIE=(.+)/m);
    return m ? m[1] : process.env.QQMUSIC_COOKIE || '';
  } catch {
    return process.env.QQMUSIC_COOKIE || '';
  }
}

/** 从 cookie 中提取 uin */
function getUinFromCookie() {
  const cookie = getCookie();
  const m = cookie.match(/uin=(\d+)/);
  return m ? m[1] : '0';
}

/** 判断本地 API 是否可访问（快速探活） */
async function isLocalApiReachable() {
  try {
    const res = await fetch(`${LOCAL_API}/getHotkey`, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

// ──────────────────────────────────────────────
// 公共 API 辅助
// ──────────────────────────────────────────────

/** 从公共 API 获取歌词原始数据（base64） */
async function fetchLyricRawFromPublic(songmid) {
  const body = {
    lyric: {
      method: 'GetPlayLyricInfo',
      module: 'music.musichallSong.PlayLyricInfo',
      param: { songMID: songmid, songType: 0, brass: 0, band: 1, orchestra: 0, pitch: 1, version: 0 }
    }
  };

  const response = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Referer': 'https://y.qq.com',
      'Cookie': getCookie()
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) throw new Error(`Public lyric API error: ${response.status}`);
  const data = await response.json();
  return data?.lyric?.code === 0 ? data.lyric.data : null;
}

// ──────────────────────────────────────────────
// 公共 API（主链路）
// ──────────────────────────────────────────────

/**
 * 公共 API 搜索歌曲
 */
async function searchSongViaPublic(keyword) {
  if (!keyword?.trim()) return [];

  const pageSize = 20;
  const searchUrl = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(keyword)}&format=json&p=1&n=${pageSize}`;

  let res;
  try {
    res = await fetch(searchUrl, {
      headers: {
        'Referer': 'https://y.qq.com',
        'User-Agent': 'Mozilla/5.0',
        'Cookie': getCookie()
      }
    });
  } catch (err) {
    console.error('[music] public search request failed:', err.message);
    return [];
  }

  if (!res.ok) {
    console.error(`[music] public search HTTP error: ${res.status}`);
    return [];
  }

  let data;
  try {
    data = await res.json();
  } catch {
    console.error('[music] public search JSON parse failed');
    return [];
  }

  const songs = data?.data?.song?.list || [];
  return songs.map(song => ({
    id: song.songmid,
    name: song.songname || '',
    singer: (song.singer || []).map(s => s.name).join(', '),
    album: song.albumname || '',
    duration: song.interval || 0,
    mid: song.songmid
  }));
}

/**
 * 公共 API 获取歌曲播放 URL（vkey 模式，优先完整歌曲）
 * 返回: { url, preview, source: 'qqmusic' } | null
 */
async function getSongUrlViaPublic(songId) {
  if (!songId) return null;

  const cookie = getCookie();

  try {
    // Step 1: 获取 media_mid
    const songUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${songId}&format=json`;
    const songRes = await fetch(songUrl, {
      headers: {
        'Referer': 'https://y.qq.com',
        'User-Agent': 'Mozilla/5.0',
        'Cookie': cookie
      }
    });
    if (!songRes.ok) throw new Error(`HTTP ${songRes.status}`);
    const songData = await songRes.json();
    const song = songData?.data?.[0];
    if (!song || !song.file) return null;

    const { media_mid, try_begin, try_end, size_try } = song.file;
    const previewDurationSec = try_end && try_begin ? Math.round((try_end - try_begin) / 1000) : null;
    const songName = song.name || song.title || song.songname || '';
    const singerName = (song.singer || []).map(s => s.name).join(', ') || '';
    const uin = getUinFromCookie();

    // Step 2: 通过 vkey API 获取真实播放 URL
    const sign = 'zzannc1o6o9b4i971602f3554385022046ab796512b7012';
    const vkeyData = JSON.stringify({
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          filename: ['M500' + songId + '.mp3'],
          guid: GUID,
          songmid: [songId],
          songtype: [0],
          uin,
          loginflag: 1,
          platform: '20'
        }
      },
      loginUin: uin,
      comm: { uin, format: 'json', ct: 24, cv: 0 }
    });
    const vkeyUrl = `https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&sign=${sign}&data=${encodeURIComponent(vkeyData)}`;

    const vkeyRes = await fetch(vkeyUrl, {
      headers: {
        'Referer': 'https://y.qq.com',
        'Cookie': cookie
      }
    });

    if (vkeyRes.ok) {
      const vkeyJson = await vkeyRes.json();
      const midurlinfo = vkeyJson?.req_0?.data?.midurlinfo || [];
      const sip = vkeyJson?.req_0?.data?.sip || [];
      const domain = sip.find(i => !i.startsWith('http://ws')) || 'https://dl.stream.qqmusic.qq.com/';

      const item = midurlinfo.find(i => i.songmid === songId);
      if (item?.purl) {
        const fullUrl = domain + item.purl;
        console.log('[music] ✓ got full song URL via vkey');
        // 探测 CDN URL 是否可访问 + DRM 检测
        const probe = await probeUrl(fullUrl);
        if (!probe.ok) { console.log(`[music] QQMusic CDN returned HTTP ${probe.status}`); }
        else if (probe.contentType && probe.contentType.includes('audio/x-m4p')) {
          console.log(`[music] QQMusic CDN returned DRM content, skipping`);
        } else {
          return { url: fullUrl, preview: false, source: 'qqmusic' };
        }
        console.log(`[music] will try iTunes fallback`);
      }
    }

    // Step 3: 回退到 C400 预览片段（也探测是否可用 + DRM 检测）
    if (media_mid) {
      const previewUrl = `https://dl.stream.qqmusic.qq.com/C400${media_mid}.m4a`;
      const probe = await probeUrl(previewUrl);
      if (!probe.ok) { console.log(`[music] QQMusic preview HTTP ${probe.status}`); }
      else if (probe.contentType && probe.contentType.includes('audio/x-m4p')) {
        console.log(`[music] QQMusic preview is DRM, skipping`);
      } else if (probe.ok) {
        console.log(`[music] using QQMusic preview (${previewDurationSec}s)`);
        return {
          url: previewUrl,
          preview: true,
          previewDurationSec,
          previewStartMs: try_begin,
          previewEndMs: try_end,
          previewSize: size_try,
          source: 'qqmusic'
        };
      }
    }

    // Step 4: iTunes 备选（完整流程：搜 → 取预览 URL → 探测 → DRM检测）
    console.log('[music] trying iTunes fallback for:', songName, singerName);
    const iTunesCandidates = await searchViaITunesAllCandidates(songName, singerName);
    for (const candidate of iTunesCandidates) {
      const iProbe = await probeUrl(candidate.previewUrl);
      if (!iProbe.ok) continue;
      // 检测 DRM：audio/x-m4p 为 FairPlay 加密，浏览器无法解码
      if (iProbe.contentType && iProbe.contentType.includes('audio/x-m4p')) {
        console.log(`[music] iTunes preview is DRM-protected (${iProbe.contentType}), skipping: ${candidate.trackName}`);
        continue;
      }
      console.log('[music] ✓ iTunes fallback ready:', candidate.trackName, '-', candidate.artistName);
      return {
        url: candidate.previewUrl,
        preview: true,
        previewDurationSec: Math.round(candidate.trackTimeMillis / 1000),
        source: 'itunes',
        songName: candidate.trackName,
        artistName: candidate.artistName,
        artworkUrl: candidate.artworkUrl,
      };
    }

    return null;
  } catch (err) {
    console.error('[music] getSongUrlViaPublic failed:', err.message);
    return null;
  }
}

/**
 * 公共 API 获取歌词
 */
async function getLyricsViaPublic(songId) {
  if (!songId) return null;

  try {
    const lyricData = await fetchLyricRawFromPublic(songId);
    if (!lyricData) return null;

    let lyricContent = lyricData.lyric || null;
    if (!lyricContent) return null;

    try {
      lyricContent = Buffer.from(lyricContent, 'base64').toString('utf-8');
    } catch { /* already plain text */ }

    return lyricContent.trim() || null;
  } catch (err) {
    console.error('[music] public lyrics fetch failed:', err.message);
    return null;
  }
}

// ──────────────────────────────────────────────
// 本地 API（辅助，用于歌词备用）
// ──────────────────────────────────────────────

/** 通过本地 API 获取歌词（当公共API失败时尝试） */
async function getLyricsViaLocal(songId) {
  try {
    // 注意：本地 API 用 query 参数 songmid，而非 path 参数
    const url = `${LOCAL_API}/getLyric?songmid=${songId}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    // 本地 API 返回格式: { response: { lyric: "plain text" } }
    let lyric = data?.response?.data?.lyric || data?.response?.lyric || data?.data?.lyric;
    if (!lyric) return null;
    try { lyric = Buffer.from(lyric, 'base64').toString('utf-8'); } catch { /* plain text */ }
    return lyric?.trim() || null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────
// 缓存本地 API 可用状态
// ──────────────────────────────────────────────

let _localApiAvailable = null;

async function checkLocalApi() {
  if (_localApiAvailable === null) {
    _localApiAvailable = await isLocalApiReachable();
    console.log(`[music] local API reachable: ${_localApiAvailable}`);
  }
  return _localApiAvailable;
}

// ──────────────────────────────────────────────
// 公开 API（统一入口）
// ──────────────────────────────────────────────

/**
 * 搜索歌曲
 * @param {string} keyword - 搜索关键词
 * @returns {Promise<Array>} 歌曲列表
 */
export async function searchSong(keyword) {
  if (!keyword?.trim()) return [];
  console.log(`[music] searching: "${keyword}"`);
  return searchSongViaPublic(keyword.trim());
}

/**
 * 获取歌曲播放 URL
 * @param {string} songId - 歌曲 mid
 * @returns {Promise<{url: string, preview: boolean}|null>}
 */
export async function getSongUrl(songId) {
  if (!songId) return null;
  console.log(`[music] getSongUrl: ${songId}`);

  const result = await getSongUrlViaPublic(songId);
  if (result?.url) return result;

  // 备用：本地 API（即使cookie过期，有时也能返回预览URL）
  if (await checkLocalApi()) {
    try {
      const url = `${LOCAL_API}/getMusicPlay?songmid=${songId}&quality=128`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const playUrlObj = data?.data?.playUrl?.[songId];
        if (playUrlObj?.url) {
          console.log(`[music] ✓ got URL via local API`);
          return { url: playUrlObj.url, preview: false };
        }
      }
    } catch (err) {
      console.warn('[music] local getMusicPlay failed:', err.message);
    }
  }

  return result;
}

/**
 * 获取歌词
 * @param {string} songId - 歌曲 mid
 * @returns {Promise<string|null>} LRC 格式歌词
 */
export async function getLyrics(songId) {
  if (!songId) return null;
  console.log(`[music] getLyrics: ${songId}`);

  const lyric = await getLyricsViaPublic(songId);
  if (lyric) {
    console.log('[music] ✓ got lyrics via public API');
    return lyric;
  }

  // 备用：本地 API
  if (await checkLocalApi()) {
    const localLyric = await getLyricsViaLocal(songId);
    if (localLyric) {
      console.log('[music] ✓ got lyrics via local API');
      return localLyric;
    }
  }

  return null;
}

/**
 * 根据歌曲名 + 歌手名构建搜索关键词
 */
export async function searchByInfo(name, singer) {
  const keyword = singer ? `${name} ${singer}` : name;
  return searchSong(keyword);
}

// ──────────────────────────────────────────────
// 音频流代理（服务器端，获取 QQMusic CDN 音频并转发到前端）
// ──────────────────────────────────────────────

/**
 * 获取 QQMusic 音频流（服务器端代理）
 * 从 QQMusic CDN 下载音频并返回 buffer（用于流式转发）
 * @param {string} songId - 歌曲 mid
 * @returns {Promise<{buffer: Buffer, contentType: string, isDRM: boolean}|null>}
 */
/**
 * 获取 QQMusic 音频流（服务器端代理）
 * 从 QQMusic CDN 下载音频并通过 Express 流式转发到前端
 * 
 * 流程：
 * 1. 获取 vkey → CDN URL
 * 2. 服务器端请求 CDN URL（带上完整 cookie）
 * 3. 如果成功，把音频 buffer 通过 Express res 发送
 * 4. 如果 CDN 返回 403（网络封锁），fallback 到 iTunes 30秒预览
 *
 * @param {string} songId - 歌曲 mid
 * @param {string} songName - 歌曲名（用于 iTunes fallback）
 * @param {string} singerName - 歌手名（用于 iTunes fallback）
 * @returns {Promise<{buffer: Buffer, contentType: string, isDRM: boolean, isPreview: boolean, source: string}|null>}
 */
export async function fetchMusicStream(songId, songName = '', singerName = '') {
  const cookie = getCookie();

  try {
    // Step 1: 获取 vkey URL
    const songUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${songId}&format=json`;
    const songRes = await fetch(songUrl, {
      headers: { 'Referer': 'https://y.qq.com', 'User-Agent': 'Mozilla/5.0', 'Cookie': cookie }
    });
    if (!songRes.ok) throw new Error(`HTTP ${songRes.status}`);
    const songData = await songRes.json();
    const song = songData?.data?.[0];
    if (!song) return null;

    const uin = getUinFromCookie();

    // Step 2: 获取 vkey
    const sign = 'zzannc1o6o9b4i971602f3554385022046ab796512b7012';
    const vkeyData = JSON.stringify({
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          filename: ['M500' + songId + '.mp3'],
          guid: GUID,
          songmid: [songId],
          songtype: [0],
          uin,
          loginflag: 1,
          platform: '20'
        }
      },
      loginUin: uin,
      comm: { uin, format: 'json', ct: 24, cv: 0 }
    });
    const vkeyUrl = `https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&sign=${sign}&data=${encodeURIComponent(vkeyData)}`;

    const vkeyRes = await fetch(vkeyUrl, {
      headers: { 'Referer': 'https://y.qq.com', 'Cookie': cookie }
    });
    if (!vkeyRes.ok) throw new Error(`vkey API HTTP ${vkeyRes.status}`);

    const vkeyJson = await vkeyRes.json();
    const midurlinfo = vkeyJson?.req_0?.data?.midurlinfo || [];
    const sip = vkeyJson?.req_0?.data?.sip || [];
    const domain = sip.find(i => !i.startsWith('http://ws')) || 'https://dl.stream.qqmusic.qq.com/';

    const item = midurlinfo.find(i => i.songmid === songId);
    const purl = item?.purl || '';

    // Step 3: 尝试 CDN（完整歌曲）
    if (purl) {
      const cdnUrl = domain + purl;
      console.log('[music] trying QQMusic CDN:', cdnUrl);

      const audioRes = await fetch(cdnUrl, {
        headers: {
          'Cookie': cookie,
          'Referer': 'https://y.qq.com/',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
        }
      });

      if (audioRes.ok || audioRes.status === 206) {
        const buffer = await audioRes.arrayBuffer();
        const contentType = audioRes.headers.get('content-type') || 'audio/mpeg';
        const isDRM = contentType.includes('audio/x-m4p');
        console.log(`[music] QQMusic CDN OK, size=${buffer.byteLength}, type=${contentType}`);
        return { buffer: Buffer.from(buffer), contentType, isDRM, isPreview: false, source: 'qqmusic' };
      }

      console.log(`[music] QQMusic CDN returned ${audioRes.status}, trying iTunes fallback`);
    } else {
      console.log('[music] vkey purl empty, trying iTunes fallback');
    }

    // Step 4: iTunes fallback（当 QQMusic CDN 不可用时）
    const searchName = songName || song?.name || song?.title || song?.songname || '';
    const searchSinger = singerName || (song?.singer || []).map(s => s.name).join(', ') || '';

    if (searchName) {
      const iTunesResult = await searchViaITunesAllCandidates(searchName, searchSinger);
      for (const candidate of iTunesResult) {
        if (!candidate?.previewUrl) continue;
        const iProbe = await probeUrl(candidate.previewUrl);
        if (!iProbe.ok) continue;
        if (iProbe.contentType && iProbe.contentType.includes('audio/x-m4p')) continue;
        console.log('[music] iTunes fallback ready:', candidate.trackName);
        // Fetch the iTunes preview audio and return it
        const iTunesRes = await fetch(candidate.previewUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(15000)
        });
        if (iTunesRes.ok) {
          // iProbe.contentType 是 probeUrl 通过 GET 前100字节验证后的结果（ftyp=DRM-free）
          // 如果 probe 返回 audio/mp4（已验证为 DRM-free），强制使用；否则用服务器原始 header
          const iContentType = (iProbe.contentType === 'audio/mp4') ? 'audio/mp4' : (iTunesRes.headers.get('content-type') || 'audio/mp4');
          // 返回流式响应
          return {
            stream: iTunesRes.body,
            contentType: iContentType,
            isDRM: false,
            isPreview: true,
            previewDurationSec: Math.round(candidate.trackTimeMillis / 1000),
            source: 'itunes',
            songName: candidate.trackName,
            artistName: candidate.artistName,
            artworkUrl: candidate.artworkUrl,
            contentLength: iTunesRes.headers.get('content-length')
          };
        }
      }
    }

    // Step 5: 尝试 C400 预览片段（当完整歌曲不可用时）
    if (song?.file?.media_mid) {
      const media_mid = song.file.media_mid;
      const previewUrl = `https://dl.stream.qqmusic.qq.com/C400${media_mid}.m4a`;
      console.log('[music] trying C400 preview:', previewUrl);

      const audioRes2 = await fetch(previewUrl, {
        headers: {
          'Cookie': cookie,
          'Referer': 'https://y.qq.com/',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
        }
      });

      if (audioRes2.ok) {
        const buffer = await audioRes2.arrayBuffer();
        const contentType = audioRes2.headers.get('content-type') || 'audio/m4a';
        const isDRM = contentType.includes('audio/x-m4p');
        if (!isDRM) {
          console.log(`[music] C400 preview OK, size=${buffer.byteLength}`);
          return { buffer: Buffer.from(buffer), contentType, isDRM, isPreview: true, source: 'qqmusic' };
        }
      }
    }

    return null;
  } catch (err) {
    console.error('[music] fetchMusicStream failed:', err.message);
    return null;
  }
}

/**
 * 备用：获取 C400 预览片段（当完整歌曲无法获取时）
 * 注意：此方法现在已被 fetchMusicStream 内部调用，作为最后 fallback
 * 保留仅用于需要单独获取 preview buffer 的场景
 */
export async function fetchMusicStreamPreview(songId) {
  const cookie = getCookie();

  try {
    const songUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${songId}&format=json`;
    const songRes = await fetch(songUrl, {
      headers: { 'Referer': 'https://y.qq.com', 'User-Agent': 'Mozilla/5.0', 'Cookie': cookie }
    });
    if (!songRes.ok) return null;
    const songData = await songRes.json();
    const song = songData?.data?.[0];
    if (!song?.file?.media_mid) return null;

    const media_mid = song.file.media_mid;
    const previewUrl = `https://dl.stream.qqmusic.qq.com/C400${media_mid}.m4a`;
    console.log('[music] streaming preview via proxy:', previewUrl);

    const audioRes = await fetch(previewUrl, {
      headers: {
        'Cookie': cookie,
        'Referer': 'https://y.qq.com/',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
      }
    });

    if (!audioRes.ok) return null;
    
    // 返回流式响应
    const contentType = audioRes.headers.get('content-type') || 'audio/m4a';
    const isDRM = contentType.includes('audio/x-m4p');
    
    return { 
      stream: audioRes.body, 
      contentType, 
      isDRM, 
      isPreview: true, 
      source: 'qqmusic',
      contentLength: audioRes.headers.get('content-length')
    };
  } catch (err) {
    console.error('[music] fetchMusicStreamPreview failed:', err.message);
    return null;
  }
}

