#!/usr/bin/env node
/**
 * Downloads and transcodes all 11 licence-verified CC0 1.0 OpenGameArt audio tracks
 * for Ashline into compact 96 kbps MP3 files under public/audio/.
 *
 * Temporary raw downloads/extractions are stored in os.tmpdir() and removed on exit
 * so public/audio/ contains ONLY the 11 shipped .mp3 files.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GAME_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(GAME_ROOT, 'public', 'audio');

/**
 * Every URL and author matches PLAN.md Section 5 and verified CC0 1.0 OpenGameArt pages.
 */
const TRACKS = [
  {
    target: 'bgm-run.mp3',
    url: 'https://opengameart.org/sites/default/files/allin.ogg',
    channels: 2,
    bitrate: '96k',
    // Clean stereo run music loop with gentle end fade
    filter: 'loudnorm=I=-16:TP=-1.5:LRA=11',
  },
  {
    target: 'bgm-outpost.mp3',
    url: 'https://opengameart.org/sites/default/files/desert_settlement_0.mp3',
    channels: 2,
    bitrate: '96k',
    // Seamless 80s trim with 2.5s fade-in/out so bundle stays compact (~960 KB)
    durationSec: 80,
    filter: 'afade=t=in:st=0:d=1.2,afade=t=out:st=77.5:d=2.5,loudnorm=I=-17:TP=-1.5:LRA=11',
  },
  {
    target: 'amb-engine.mp3',
    url: 'https://opengameart.org/sites/default/files/steamboat_engine.wav',
    channels: 1,
    bitrate: '96k',
    // Keep clean rhythmic chugging loop (~10s max if longer)
    maxDurationSec: 12,
    filter: 'loudnorm=I=-18:TP=-2.0:LRA=9',
  },
  {
    target: 'sfx-whistle.mp3',
    url: 'https://opengameart.org/sites/default/files/steam_whistle.wav',
    channels: 1,
    bitrate: '96k',
    filter: 'silenceremove=start_periods=1:start_threshold=-45dB:detection=peak,loudnorm=I=-14:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-steam-vent.mp3',
    url: 'https://opengameart.org/sites/default/files/steam_hisses.zip',
    isZip: true,
    // Pick crisp short hiss (0.45s..1.4s preferred) and trim cleanly to 0.75s
    preferDurationSec: 0.75,
    durationSec: 0.75,
    channels: 1,
    bitrate: '96k',
    filter: 'silenceremove=start_periods=1:start_threshold=-45dB:detection=peak,afade=t=out:st=0.58:d=0.17,loudnorm=I=-15:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-winch.mp3',
    url: 'https://opengameart.org/sites/default/files/winch.zip',
    isZip: true,
    // Pick short mechanical chain reel clip and trim cleanly to ~0.95s
    preferDurationSec: 1.0,
    durationSec: 0.95,
    channels: 1,
    bitrate: '96k',
    filter: 'silenceremove=start_periods=1:start_threshold=-45dB:detection=peak,afade=t=out:st=0.78:d=0.17,loudnorm=I=-15:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-cannon.mp3',
    url: 'https://opengameart.org/sites/default/files/cannon_fire_0.ogg',
    channels: 1,
    bitrate: '96k',
    maxDurationSec: 1.1,
    filter: 'silenceremove=start_periods=1:start_threshold=-40dB:detection=peak,afade=t=out:st=0.85:d=0.25,loudnorm=I=-13:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-impact.mp3',
    url: 'https://opengameart.org/sites/default/files/cannon_hit_0.ogg',
    channels: 1,
    bitrate: '96k',
    durationSec: 0.8,
    filter: 'silenceremove=start_periods=1:start_threshold=-40dB:detection=peak,afade=t=out:st=0.62:d=0.18,loudnorm=I=-13:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-repair-clank.mp3',
    url: 'https://opengameart.org/sites/default/files/clink1_0.wav',
    channels: 1,
    bitrate: '96k',
    filter: 'silenceremove=start_periods=1:start_threshold=-45dB:detection=peak,loudnorm=I=-14:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-rail-switch.mp3',
    url: 'https://opengameart.org/sites/default/files/thud2.wav',
    channels: 1,
    bitrate: '96k',
    filter: 'silenceremove=start_periods=1:start_threshold=-45dB:detection=peak,loudnorm=I=-14:TP=-1.0:LRA=9',
  },
  {
    target: 'sfx-fire-loop.mp3',
    url: 'https://opengameart.org/sites/default/files/fire.wav',
    channels: 1,
    bitrate: '96k',
    // Seamless 4s trim with cross-safe edge fades
    durationSec: 4.0,
    filter: 'afade=t=in:st=0:d=0.18,afade=t=out:st=3.82:d=0.18,loudnorm=I=-18:TP=-1.5:LRA=9',
  },
];

async function downloadFile(url, destPath) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'AshlineAssetFetcher/1.0 (CC0 OpenGameArt)' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return buf.length;
}

function probeDuration(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' },
  ).trim();
  const val = Number.parseFloat(out);
  return Number.isFinite(val) ? val : 0;
}

function probeMp3(filePath) {
  const out = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,channels,sample_rate,bit_rate:format=duration,size',
      '-of',
      'json',
      filePath,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(out);
}

function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  // Built-in Windows 10/11 & POSIX bsdtar handles .zip cleanly without PowerShell quoting traps
  execFileSync('tar', ['-xf', zipPath, '-C', destDir], { stdio: 'inherit' });
}

function listAudioFilesRecursive(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...listAudioFilesRecursive(full));
    } else if (/\.(wav|ogg|mp3|flac)$/i.test(entry.name) && !entry.name.startsWith('._')) {
      found.push(full);
    }
  }
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function pickBestZipEntry(files, preferDurationSec) {
  if (files.length === 0) {
    throw new Error('Zip archive contained no audio files!');
  }
  let best = files[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const f of files) {
    const dur = probeDuration(f);
    if (dur < 0.25) continue;
    const score = Math.abs(dur - preferDurationSec) + (dur < preferDurationSec * 0.65 ? 2.0 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return { file: best, duration: probeDuration(best), candidates: files.length };
}

function transcodeToMp3(inputPath, outputPath, track) {
  const srcDuration = probeDuration(inputPath);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath];

  let targetDur = null;
  if (track.durationSec && srcDuration > track.durationSec) {
    targetDur = track.durationSec;
  } else if (track.maxDurationSec && srcDuration > track.maxDurationSec) {
    targetDur = track.maxDurationSec;
  }

  if (targetDur !== null) {
    args.push('-t', String(targetDur));
  }

  // Adjust fade-out timestamp if source audio is shorter than configured fade start
  let filter = track.filter;
  if (filter && targetDur === null && srcDuration > 0.3 && filter.includes('afade=t=out:st=')) {
    const m = filter.match(/afade=t=out:st=([0-9.]+):d=([0-9.]+)/);
    if (m) {
      const fadeSt = Number.parseFloat(m[1]);
      const fadeD = Number.parseFloat(m[2]);
      if (fadeSt + fadeD > srcDuration) {
        const safeD = Math.min(fadeD, Math.max(0.08, srcDuration * 0.2));
        const safeSt = Math.max(0, srcDuration - safeD);
        filter = filter.replace(m[0], `afade=t=out:st=${safeSt.toFixed(2)}:d=${safeD.toFixed(2)}`);
      }
    }
  }

  if (filter) {
    args.push('-af', filter);
  }

  args.push(
    '-ac',
    String(track.channels),
    '-ar',
    '44100',
    '-codec:a',
    'libmp3lame',
    '-b:a',
    track.bitrate,
    '-write_xing',
    '1',
    outputPath,
  );

  execFileSync('ffmpeg', args, { stdio: 'inherit' });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ashline-audio-'));

  try {
    let totalBytes = 0;
    const results = [];

    for (const track of TRACKS) {
      const rawName = path.basename(new URL(track.url).pathname);
      const rawPath = path.join(tmpRoot, rawName);
      process.stdout.write(`[fetch-audio] Downloading ${rawName} -> ${track.target}... `);
      await downloadFile(track.url, rawPath);

      let inputPath = rawPath;
      let pickedNote = rawName;
      if (track.isZip) {
        const extractDir = path.join(tmpRoot, `${track.target}.extracted`);
        extractZip(rawPath, extractDir);
        const audioFiles = listAudioFilesRecursive(extractDir);
        const picked = pickBestZipEntry(audioFiles, track.preferDurationSec ?? 0.8);
        inputPath = picked.file;
        pickedNote = `${rawName} -> ${path.basename(picked.file)} (${picked.duration.toFixed(2)}s of ${picked.candidates} files)`;
      }

      const outPath = path.join(OUT_DIR, track.target);
      transcodeToMp3(inputPath, outPath, track);

      const info = probeMp3(outPath);
      const stream = info.streams?.[0];
      const bytes = fs.statSync(outPath).size;
      const dur = Number.parseFloat(info.format?.duration ?? '0');

      if (!stream || stream.codec_name !== 'mp3' || bytes < 1024 || !(dur > 0.05)) {
        throw new Error(`Invalid output MP3 for ${track.target}: codec=${stream?.codec_name}, bytes=${bytes}, dur=${dur}`);
      }

      totalBytes += bytes;
      results.push({
        target: track.target,
        bytes,
        dur,
        channels: stream.channels,
        source: pickedNote,
      });
      console.log(`OK (${(bytes / 1024).toFixed(1)} KB, ${dur.toFixed(2)}s, ${stream.channels}ch) [${pickedNote}]`);
    }

    // Verify public/audio contains ONLY the 11 expected .mp3 files
    const expectedSet = new Set(TRACKS.map((t) => t.target));
    const dirEntries = fs.readdirSync(OUT_DIR);
    for (const entry of dirEntries) {
      if (!expectedSet.has(entry)) {
        fs.rmSync(path.join(OUT_DIR, entry), { recursive: true, force: true });
      }
    }

    console.log('');
    console.log(
      `[fetch-audio] ALL ${results.length} MP3s verified! Total size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB (${totalBytes} bytes)`,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[fetch-audio] FAILED:', err);
  process.exit(1);
});
