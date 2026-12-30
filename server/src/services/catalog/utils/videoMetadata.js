/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Video Metadata Extractor
 * Extracts resolution and other metadata from video streams
 * Used as fallback when API doesn't provide quality information
 * 
 * Supports:
 * - Direct video URLs (MP4, TS, HLS/m3u8)
 * - Magnet URLs (fetches first piece to extract metadata)
 * - Torrent hashes
 */

import WebTorrent from 'webtorrent';

const cache = new Map();
const CACHE_TTL = 3600 * 1000; // 1 hour

// Global WebTorrent client for torrent metadata extraction
let wtClient = null;

function getWebTorrentClient() {
  if (!wtClient) {
    wtClient = new WebTorrent({
      maxConns: 4,
      tracker: false, // Don't use trackers for metadata extraction
      dht: false,
      webSeeds: false,
    });
  }
  return wtClient;
}

/**
 * Parse HLS master playlist to extract resolutions
 * HLS variant streams have RESOLUTION attribute
 */
function parseHlsResolution(playlistText) {
  if (!playlistText) return null;
  
  // Look for #EXT-X-STREAM-INF with RESOLUTION
  const resolutionMatch = playlistText.match(/RESOLUTION=(\d+)x(\d+)/);
  if (resolutionMatch) {
    const width = Number(resolutionMatch[1]);
    const height = Number(resolutionMatch[2]);
    return resolutionToQuality(width, height);
  }
  
  // Look for individual variant streams
  const lines = playlistText.split('\n');
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/);
      if (resMatch) {
        const width = Number(resMatch[1]);
        const height = Number(resMatch[2]);
        return resolutionToQuality(width, height);
      }
    }
  }
  
  return null;
}

/**
 * Parse M3U8 playlist (HLS)
 */
async function getHlsQuality(manifestUrl) {
  try {
    const response = await fetch(manifestUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': '*/*',
        'Range': 'bytes=0-10240', // Fetch only first 10KB
      },
      timeout: 10000,
    });
    
    if (!response.ok) return null;
    
    const text = await response.text();
    return parseHlsResolution(text);
  } catch (e) {
    return null;
  }
}

/**
 * Extract MP4 resolution from moov atom
 * MP4 files have metadata in the moov atom at the beginning
 * We can parse the tkhd atom which contains width and height
 */
function parseMp4Resolution(buffer) {
  // MP4 atoms are TLV (Type-Length-Value)
  // We need to find the 'moov' atom, then 'trak', then 'tkhd'
  let offset = 0;
  
  while (offset + 8 <= buffer.length) {
    // Read atom type (4 bytes)
    const type = buffer.toString('ascii', offset, offset + 4);
    
    // Read atom length (4 bytes, big-endian)
    const length = buffer.readUInt32BE(offset + 4);
    
    if (type === 'moov') {
      // Found moov atom, look for tkhd inside
      let moovOffset = offset + 8;
      const moovEnd = offset + length;
      
      while (moovOffset + 8 <= moovEnd && moovOffset + 8 <= buffer.length) {
        const childType = buffer.toString('ascii', moovOffset, moovOffset + 4);
        const childLength = buffer.readUInt32BE(moovOffset + 4);
        
        if (childType === 'trak') {
          // Found trak, look for tkhd
          let trakOffset = moovOffset + 8;
          const trakEnd = moovOffset + childLength;
          
          while (trakOffset + 8 <= trakEnd && trakOffset + 8 <= buffer.length) {
            const grandchildType = buffer.toString('ascii', trakOffset, trakOffset + 4);
            const grandchildLength = buffer.readUInt32BE(trakOffset + 4);
            
            if (grandchildType === 'tkhd') {
              // tkhd atom contains width and height at offset 80-84 and 84-88
              // Version 0: width at 76-80, height at 80-84 (big-endian)
              // Version 1: width at 84-88, height at 88-92
              const version = buffer.readUInt8(trakOffset + 8);
              
              if (version === 0) {
                const width = buffer.readUInt32BE(trakOffset + 76) / 65536.0;
                const height = buffer.readUInt32BE(trakOffset + 80) / 65536.0;
                return resolutionToQuality(Math.round(width), Math.round(height));
              } else if (version === 1) {
                const width = buffer.readUInt32BE(trakOffset + 84) / 65536.0;
                const height = buffer.readUInt32BE(trakOffset + 88) / 65536.0;
                return resolutionToQuality(Math.round(width), Math.round(height));
              }
            }
            
            trakOffset += childLength;
          }
        }
        
        moovOffset += childLength;
      }
    }
    
    offset += length;
  }
  
  return null;
}

/**
 * Fetch first bytes of a video file and try to extract resolution
 */
async function getMp4Quality(videoUrl) {
  try {
    const response = await fetch(videoUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': '*/*',
        'Range': 'bytes=0-102400', // Fetch first 100KB
      },
      timeout: 15000,
    });
    
    if (!response.ok) return null;
    
    const buffer = await response.arrayBuffer();
    const quality = parseMp4Resolution(Buffer.from(buffer));
    return quality;
  } catch (e) {
    return null;
  }
}

/**
 * Convert resolution dimensions to quality string
 */
function resolutionToQuality(width, height) {
  if (!width || !height) return null;
  
  // Common resolutions
  if (width >= 3840 && height >= 2160) return "4K";
  if (width >= 2560 && height >= 1440) return "1440p";
  if (width >= 1920 && height >= 1080) return "1080p";
  if (width >= 1280 && height >= 720) return "720p";
  if (width >= 854 && height >= 480) return "480p";
  if (width >= 640 && height >= 360) return "360p";
  
  // If we can't match exactly, use the height
  if (height >= 2160) return "4K";
  if (height >= 1440) return "1440p";
  if (height >= 1080) return "1080p";
  if (height >= 720) return "720p";
  if (height >= 480) return "480p";
  if (height >= 360) return "360p";
  
  return null;
}

/**
 * Detect stream type from URL
 */
function detectStreamType(url) {
  if (!url) return null;
  
  const lowerUrl = url.toLowerCase();
  
  if (lowerUrl.endsWith('.m3u8') || lowerUrl.includes('.m3u8?') || lowerUrl.includes('.m3u8&')) {
    return 'hls';
  }
  
  if (lowerUrl.endsWith('.mp4') || lowerUrl.includes('.mp4?') || lowerUrl.includes('.mp4&')) {
    return 'mp4';
  }
  
  if (lowerUrl.endsWith('.ts') || lowerUrl.includes('.ts?') || lowerUrl.includes('.ts&')) {
    return 'ts';
  }
  
  if (lowerUrl.includes('master.m3u8') || lowerUrl.includes('playlist.m3u8')) {
    return 'hls';
  }
  
  return null;
}

/**
 * Get quality from video metadata as fallback
 * Tries multiple methods: HLS manifest, MP4 moov atom, etc.
 */
async function getVideoQuality(streamUrl) {
  if (!streamUrl) return null;
  
  const cacheKey = `video-quality:${streamUrl}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
  
  try {
    const streamType = detectStreamType(streamUrl);
    
    let quality = null;
    
    if (streamType === 'hls') {
      quality = await getHlsQuality(streamUrl);
    } else if (streamType === 'mp4') {
      quality = await getMp4Quality(streamUrl);
    } else {
      // Try as HLS first (might be a master playlist)
      quality = await getHlsQuality(streamUrl);
      
      // If not HLS, try as MP4
      if (!quality) {
        quality = await getMp4Quality(streamUrl);
      }
    }
    
    if (quality) {
      cache.set(cacheKey, { at: Date.now(), value: quality });
    }
    
    return quality;
  } catch (e) {
    return null;
  }
}

/**
 * Batch get quality for multiple streams
 */
async function getVideoQualities(streams) {
  const results = [];
  
  for (const stream of streams) {
    const quality = await getVideoQuality(stream.streamUrl);
    results.push({
      ...stream,
      quality: quality || stream.quality || "Unknown",
    });
  }
  
  return results;
}

/**
 * Extract hash from magnet URL
 */
function extractHashFromMagnet(magnet) {
  if (!magnet) return null;
  const match = String(magnet).match(/btih:([a-zA-Z0-9]+)/);
  return match ? match[1].toLowerCase() : null;
}

/**
 * Check if URL is a magnet link
 */
function isMagnetUrl(url) {
  if (!url) return false;
  return String(url).toLowerCase().startsWith('magnet:');
}

/**
 * Get quality from torrent by fetching first piece
 * Downloads only ~10-100KB to extract metadata
 */
async function getTorrentQuality(magnetOrHash, timeout = 15000) {
  try {
    const hash = isMagnetUrl(magnetOrHash) 
      ? extractHashFromMagnet(magnetOrHash) 
      : String(magnetOrHash).toLowerCase();
    
    if (!hash || hash.length !== 40) return null;
    
    const cacheKey = `torrent-quality:${hash}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    const client = getWebTorrentClient();
    
    // Create a promise that resolves when we have metadata or timeout
    const qualityPromise = new Promise((resolve) => {
      const torrent = client.add(magnetOrHash, {
        // Only download first piece to get metadata
        // Don't download full file
      });
      
      let resolved = false;
      const cleanup = () => {
        if (!resolved) {
          resolved = true;
          try { client.remove(torrent); } catch (_) {}
          resolve(null);
        }
      };
      
      // Timeout
      const timeoutId = setTimeout(cleanup, timeout);
      
      torrent.on('metadata', () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeoutId);
        
        try {
          // Get the first file
          const files = torrent.files;
          if (!files || files.length === 0) {
            resolve(null);
            return;
          }
          
          const firstFile = files[0];
          const fileName = firstFile.name.toLowerCase();
          
          // Try to extract quality from filename as first hint
          let quality = null;
          const qualityMatch = fileName.match(/\b(4k|2160p|1080p|720p|480p|360p)\b/i);
          if (qualityMatch) {
            quality = qualityMatch[1].toUpperCase();
          }
          
          // If we can't get quality from filename, try to read first bytes
          if (!quality) {
            // Request first 10KB of the first file
            const chunkSize = 10240; // 10KB
            firstFile.getBuffer(0, chunkSize, (err, buffer) => {
              if (err) {
                resolve(quality);
                return;
              }
              
              // Try to parse as MP4
              if (fileName.endsWith('.mp4') || fileName.endsWith('.mkv') || fileName.endsWith('.mov')) {
                const mp4Quality = parseMp4Resolution(Buffer.from(buffer));
                if (mp4Quality) {
                  quality = mp4Quality;
                }
              }
              
              resolve(quality);
            });
            return; // Will resolve later in callback
          }
          
          resolve(quality);
        } catch (e) {
          resolve(null);
        } finally {
          try { client.remove(torrent); } catch (_) {}
        }
      });
      
      torrent.on('error', () => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeoutId);
          try { client.remove(torrent); } catch (_) {}
          resolve(null);
        }
      });
    });
    
    const quality = await qualityPromise;
    
    if (quality) {
      cache.set(cacheKey, { at: Date.now(), value: quality });
    }
    
    return quality;
  } catch (e) {
    return null;
  }
}

/**
 * Detect if input is a torrent (magnet or hash)
 */
function isTorrent(input) {
  if (!input) return false;
  const str = String(input).toLowerCase();
  return str.startsWith('magnet:') || (str.length === 40 && /^[a-f0-9]{40}$/.test(str));
}

/**
 * Enhanced getVideoQuality that handles torrents
 */
async function getAnyVideoQuality(streamUrl) {
  if (!streamUrl) return null;
  
  // Check cache first
  const cacheKey = `video-quality:${streamUrl}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
  
  try {
    // If it's a torrent, use torrent extraction
    if (isTorrent(streamUrl)) {
      const quality = await getTorrentQuality(streamUrl);
      if (quality) {
        cache.set(cacheKey, { at: Date.now(), value: quality });
      }
      return quality;
    }
    
    // Otherwise use regular video URL extraction
    const streamType = detectStreamType(streamUrl);
    
    let quality = null;
    
    if (streamType === 'hls') {
      quality = await getHlsQuality(streamUrl);
    } else if (streamType === 'mp4') {
      quality = await getMp4Quality(streamUrl);
    } else {
      // Try as HLS first
      quality = await getHlsQuality(streamUrl);
      
      // If not HLS, try as MP4
      if (!quality) {
        quality = await getMp4Quality(streamUrl);
      }
    }
    
    if (quality) {
      cache.set(cacheKey, { at: Date.now(), value: quality });
    }
    
    return quality;
  } catch (e) {
    return null;
  }
}

export {
  getVideoQuality,
  getAnyVideoQuality,
  getVideoQualities,
  getHlsQuality,
  getMp4Quality,
  getTorrentQuality,
  parseHlsResolution,
  parseMp4Resolution,
  resolutionToQuality,
  detectStreamType,
  isTorrent,
  extractHashFromMagnet,
};
