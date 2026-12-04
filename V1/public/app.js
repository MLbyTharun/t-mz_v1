'use strict';

const els = {
  video: document.getElementById('player'),
  playerShell: document.getElementById('playerShell'),
  playerEmpty: document.getElementById('playerEmpty'),
  pausedPill: document.getElementById('pausedPill'),
  videoError: document.getElementById('videoError'),
  videoTitle: document.getElementById('videoTitle'),
  videoMeta: document.getElementById('videoMeta'),
  intervalSelect: document.getElementById('intervalSelect'),
  videoList: document.getElementById('videoList'),
  videoCount: document.getElementById('videoCount'),
  emptyLibrary: document.getElementById('emptyLibrary'),
  libraryError: document.getElementById('libraryError'),
  libraryHint: document.querySelector('.panel-hint'),
  refreshBtn: document.getElementById('refreshBtn'),
  status: document.getElementById('status'),
  statusText: document.getElementById('statusText'),
  observation: document.getElementById('observation'),
  latestTime: document.getElementById('latestTime'),
  latestText: document.getElementById('latestText'),
  latestLatency: document.getElementById('latestLatency'),
  modelInline: document.getElementById('modelInline'),
  timeline: document.getElementById('timeline'),
  timelineEmpty: document.getElementById('timelineEmpty'),
  clearBtn: document.getElementById('clearBtn'),
  modelChip: document.getElementById('modelChip'),
  modelChipText: document.getElementById('modelChipText'),
};

const ICON_FILM = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3.2" y="5.2" width="17.6" height="13.6" rx="3" stroke="currentColor" stroke-width="1.5" />
    <path d="M10 9v6l5-3-5-3Z" fill="currentColor" />
  </svg>`;

const ICON_PLAY = `
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M8.5 6.5v11l9-5.5-9-5.5Z" fill="currentColor" />
  </svg>`;

const INTERVAL_OPTIONS = [1500, 2500, 4000, 6000, 10000];
const MAX_OBSERVATIONS = 80;
const CAPTURE_MAX_SIDE = 768;
const HEALTH_POLL_MS = 20_000;

const canvas = document.createElement('canvas');
const canvasContext = canvas.getContext('2d', { alpha: false });

const state = {
  videos: [],
  active: null,
  playing: false,
  ended: false,
  intervalMs: readSavedInterval(),
  token: 0,
  timer: null,
  abort: null,
  errorStreak: 0,
  model: '',
  baseUrl: '',
};

let healthBusy = false;

function readSavedInterval() {
  try {
    const saved = Number(localStorage.getItem('framesight.interval'));
    if (INTERVAL_OPTIONS.includes(saved)) return saved;
  } catch {
    // localStorage can be unavailable in private contexts.
  }
  return 2500;
}

function readJson(response) {
  return response.json().catch(() => ({}));
}

function init() {
  els.intervalSelect.value = String(state.intervalMs);
  bindEvents();
  resetObservation('Play a video to let the model describe what is happening.');
  setStatus('idle', 'Idle');

  refreshVideos();
  checkHealth();

  setInterval(checkHealth, HEALTH_POLL_MS);
  window.addEventListener('online', checkHealth);
  window.addEventListener('pagehide', cancelAnalysis);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkHealth();
  });
}

function bindEvents() {
  els.refreshBtn.addEventListener('click', refreshVideos);
  els.clearBtn.addEventListener('click', clearObservations);

  els.intervalSelect.addEventListener('change', () => {
    const next = Number(els.intervalSelect.value);
    if (!INTERVAL_OPTIONS.includes(next)) return;
    state.intervalMs = next;
    try {
      localStorage.setItem('framesight.interval', String(next));
    } catch {
      // Ignore storage failures.
    }
    if (state.playing) startAnalysis(150);
  });

  els.video.addEventListener('play', onPlay);
  els.video.addEventListener('pause', onPause);
  els.video.addEventListener('ended', onEnded);
  els.video.addEventListener('loadedmetadata', updateVideoMeta);
  els.video.addEventListener('seeked', onSeeked);
  els.video.addEventListener('error', onVideoError);

  els.timeline.addEventListener('click', (event) => {
    const target = event.target.closest('[data-seek]');
    if (!target || !state.active) return;
    const time = Number(target.dataset.seek);
    if (!Number.isFinite(time)) return;
    try {
      els.video.currentTime = time;
    } catch {
      // The browser may reject seeking before metadata is ready.
    }
  });
}

/* ---------- Video library ---------- */

async function refreshVideos() {
  els.refreshBtn.classList.add('is-spinning');
  els.libraryError.hidden = true;
  els.libraryHint.textContent = 'Videos in the Inputs folder.';

  try {
    const response = await fetch('/api/videos', { cache: 'no-store' });
    const data = await readJson(response);
    if (!response.ok) throw new Error(data.error || `Could not load the library (HTTP ${response.status}).`);

    state.videos = Array.isArray(data.videos) ? data.videos : [];
    if (data.model) state.model = data.model;
    if (data.baseUrl) state.baseUrl = data.baseUrl;
    updateModelInline();

    renderVideos();

    if (!state.active && state.videos.length > 0) {
      loadVideo(state.videos[0]);
    }
  } catch (error) {
    els.libraryError.textContent = error.message;
    els.libraryError.hidden = false;
  } finally {
    els.refreshBtn.classList.remove('is-spinning');
  }
}

function renderVideos() {
  els.videoList.replaceChildren();
  els.videoCount.textContent = `${state.videos.length} ${state.videos.length === 1 ? 'video' : 'videos'}`;
  els.emptyLibrary.hidden = state.videos.length > 0;

  if (state.active && !state.videos.some((video) => video.name === state.active.name)) {
    clearPlayer();
  }

  for (const video of state.videos) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'video-item';
    button.dataset.name = video.name;
    button.title = video.name;
    if (state.active && state.active.name === video.name) button.classList.add('active');

    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    thumb.innerHTML = ICON_FILM;

    const copy = document.createElement('span');
    copy.className = 'video-copy';

    const name = document.createElement('span');
    name.className = 'video-name';
    name.textContent = video.name;

    const sub = document.createElement('span');
    sub.className = 'video-sub';
    sub.textContent = `${video.ext} · ${formatBytes(video.size)}`;

    const glyph = document.createElement('span');
    glyph.className = 'play-glyph';
    glyph.innerHTML = ICON_PLAY;

    copy.append(name, sub);
    button.append(thumb, copy, glyph);
    button.addEventListener('click', () => loadVideo(video));
    els.videoList.append(button);
  }

  updateActiveItem();
}

function updateActiveItem() {
  for (const item of els.videoList.querySelectorAll('.video-item')) {
    item.classList.toggle('active', Boolean(state.active && item.dataset.name === state.active.name));
  }
}

function loadVideo(video) {
  if (state.active && state.active.name === video.name) return;

  cancelAnalysis();
  state.playing = false;
  state.ended = false;
  state.active = video;
  state.errorStreak = 0;

  els.videoError.hidden = true;
  els.videoError.textContent = '';
  els.playerEmpty.hidden = true;
  els.playerShell.classList.add('has-video');
  els.pausedPill.hidden = false;
  els.latestLatency.textContent = '';

  els.video.src = video.url;
  els.video.load();

  const title = stripExtension(video.name);
  els.videoTitle.textContent = title;
  els.videoMeta.textContent = `${video.ext} · ${formatBytes(video.size)}`;
  document.title = `${title} — FrameSight`;

  updateActiveItem();
  setStatus('paused', 'Paused — nothing to analyse');
  resetObservation('Nothing to analyse while paused. Press play to start.');
}

function clearPlayer() {
  cancelAnalysis();
  state.playing = false;
  state.ended = false;
  state.active = null;
  state.errorStreak = 0;

  els.video.removeAttribute('src');
  els.video.load();
  els.playerShell.classList.remove('has-video');
  els.playerEmpty.hidden = false;
  els.pausedPill.hidden = true;
  els.videoError.hidden = true;
  els.videoTitle.textContent = 'No video selected';
  els.videoMeta.textContent = 'Choose a file from the Inputs library.';
  document.title = 'FrameSight — Local video analyst';

  updateActiveItem();
  setStatus('idle', 'Idle');
  resetObservation('Play a video to let the model describe what is happening.');
}

/* ---------- Player events ---------- */

function onPlay() {
  if (!state.active) return;

  state.playing = true;
  state.ended = false;
  state.errorStreak = 0;
  els.pausedPill.hidden = true;
  els.videoError.hidden = true;
  setStatus('live', 'Analysing live');
  startAnalysis(0);
}

function onPause() {
  if (!state.active) return;

  state.playing = false;
  cancelAnalysis();

  if (els.video.ended) {
    onEnded();
    return;
  }

  els.pausedPill.hidden = false;
  setStatus('paused', 'Paused — nothing to analyse');
}

function onEnded() {
  if (!state.active) return;

  state.playing = false;
  state.ended = true;
  cancelAnalysis();
  els.pausedPill.hidden = true;
  setStatus('ended', 'Playback ended');
}

function onSeeked() {
  if (!state.playing) {
    if (state.ended && els.video.currentTime < els.video.duration) {
      state.ended = false;
      els.pausedPill.hidden = false;
      setStatus('paused', 'Paused — nothing to analyse');
    }
    return;
  }
  startAnalysis(250);
}

function onVideoError() {
  if (!state.active) return;

  state.playing = false;
  cancelAnalysis();
  els.pausedPill.hidden = true;

  const name = state.active.name;
  els.videoError.textContent = `The browser could not play "${name}". Its codec may be unsupported. Try an MP4 encoded with H.264 or a WebM file.`;
  els.videoError.hidden = false;
  setStatus('error', 'Video unavailable');
}

function updateVideoMeta() {
  if (!state.active) return;

  const parts = [];
  if (Number.isFinite(els.video.duration) && els.video.duration > 0) {
    parts.push(formatTime(els.video.duration));
  }
  if (els.video.videoWidth && els.video.videoHeight) {
    parts.push(`${els.video.videoWidth} × ${els.video.videoHeight}`);
  }
  parts.push(formatBytes(state.active.size));
  els.videoMeta.textContent = parts.join(' · ');
}

/* ---------- Analysis loop ---------- */

function startAnalysis(delay = 0) {
  cancelAnalysis();
  if (!state.playing || !state.active) return;
  const token = state.token;
  schedule(token, delay);
}

function schedule(token, delay) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => analyzeFrame(token), Math.max(0, delay));
}

function cancelAnalysis() {
  state.token += 1;
  clearTimeout(state.timer);
  state.timer = null;

  if (state.abort) {
    state.abort.abort();
    state.abort = null;
  }
}

async function analyzeFrame(token) {
  if (token !== state.token || !state.playing || !state.active) return;

  let frame;
  try {
    frame = captureFrame();
  } catch {
    frame = null;
  }

  if (!frame) {
    schedule(token, 600);
    return;
  }

  const time = els.video.currentTime;
  const controller = new AbortController();
  state.abort = controller;
  let nextDelay = state.intervalMs;

  try {
    setStatus('live', 'Analysing live');

    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: frame }),
      signal: controller.signal,
    });

    const data = await readJson(response);
    if (token !== state.token) return;
    if (!response.ok) throw new Error(data.error || `Analysis failed (HTTP ${response.status}).`);
    if (!state.playing) return;

    state.errorStreak = 0;
    markModelOnline();
    addObservation(time, data.text, data.latencyMs);
  } catch (error) {
    if (token !== state.token || error.name === 'AbortError') return;

    state.errorStreak += 1;
    const message =
      error instanceof TypeError
        ? 'The web app server is not responding. Is it still running?'
        : error.message || 'The model could not analyse this frame.';

    setStatus('error', 'Model unavailable');
    showObservationError(message);
    markModelOffline(message);
    nextDelay = Math.min(15_000, state.intervalMs + state.errorStreak * 2500);
  } finally {
    if (token !== state.token) return;
    state.abort = null;
    if (state.playing) schedule(token, nextDelay);
  }
}

function captureFrame() {
  const video = els.video;
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return null;

  const longestSide = Math.max(video.videoWidth, video.videoHeight);
  const scale = Math.min(1, CAPTURE_MAX_SIDE / longestSide);
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvasContext.drawImage(video, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL('image/jpeg', 0.82);
}

function addObservation(time, text, latencyMs) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 700);
  if (!clean) return;

  const item = document.createElement('li');
  item.className = 'timeline-item';
  if (/^nothing to analyse\.?$/i.test(clean)) item.classList.add('is-empty');

  const timeButton = document.createElement('button');
  timeButton.type = 'button';
  timeButton.className = 'timeline-time';
  timeButton.dataset.seek = String(time);
  timeButton.title = `Jump to ${formatTime(time)}`;
  timeButton.textContent = formatTime(time);

  const copy = document.createElement('div');
  copy.className = 'timeline-copy';

  const paragraph = document.createElement('p');
  paragraph.textContent = clean;

  const meta = document.createElement('span');
  meta.className = 'timeline-meta';
  meta.textContent = Number.isFinite(latencyMs) ? `${(latencyMs / 1000).toFixed(1)} s model time` : '';

  copy.append(paragraph, meta);
  item.append(timeButton, copy);
  els.timeline.prepend(item);

  while (els.timeline.children.length > MAX_OBSERVATIONS) {
    els.timeline.lastElementChild.remove();
  }

  els.timelineEmpty.hidden = true;
  els.latestTime.textContent = formatTime(time);
  els.latestText.textContent = clean;
  els.latestText.classList.remove('is-placeholder', 'is-error');
  els.latestLatency.textContent = Number.isFinite(latencyMs)
    ? `${(latencyMs / 1000).toFixed(1)} s response`
    : '';

  els.observation.classList.remove('is-error');
  els.observation.classList.remove('is-fresh');
  void els.observation.offsetWidth;
  els.observation.classList.add('is-fresh');
}

function showObservationError(message) {
  els.latestTime.textContent = formatTime(els.video.currentTime);
  els.latestText.textContent = message;
  els.latestText.classList.remove('is-placeholder');
  els.latestText.classList.add('is-error');
  els.latestLatency.textContent = 'Retrying while the video plays';
  els.observation.classList.add('is-error');
}

function resetObservation(message) {
  els.timeline.replaceChildren();
  els.timelineEmpty.hidden = false;
  els.observation.classList.remove('is-error', 'is-fresh');
  els.latestTime.textContent = '--:--';
  els.latestLatency.textContent = '';
  els.latestText.textContent = message;
  els.latestText.classList.remove('is-error');
  els.latestText.classList.add('is-placeholder');
}

function clearObservations() {
  els.timeline.replaceChildren();
  els.timelineEmpty.hidden = false;
  els.observation.classList.remove('is-error', 'is-fresh');
  els.latestTime.textContent = '--:--';
  els.latestLatency.textContent = '';
  els.latestText.classList.remove('is-error');

  let message;
  if (!state.active) {
    message = 'Play a video to let the model describe what is happening.';
  } else if (state.playing) {
    message = 'Waiting for the next observation…';
  } else if (state.ended) {
    message = 'Playback ended.';
  } else {
    message = 'Nothing to analyse while paused.';
  }
  els.latestText.textContent = message;
  els.latestText.classList.add('is-placeholder');
}

/* ---------- Status and model health ---------- */

function setStatus(kind, text) {
  els.status.dataset.state = kind;
  els.statusText.textContent = text;
}

async function checkHealth() {
  if (healthBusy) return;
  healthBusy = true;

  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const data = await readJson(response);
    if (data.model) state.model = data.model;
    if (data.baseUrl) state.baseUrl = data.baseUrl;
    updateModelInline();

    if (data.ok) {
      markModelOnline();
    } else {
      markModelOffline(data.error || 'The model server is not ready.');
    }
  } catch {
    markModelOffline('The web app server is unreachable.');
  } finally {
    healthBusy = false;
  }
}

function markModelOnline() {
  els.modelChip.dataset.state = 'online';
  els.modelChipText.textContent = 'Model ready';
  els.modelChip.title = `${state.model || 'Model'} is ready at ${state.baseUrl || 'the configured endpoint'}.`;
}

function markModelOffline(reason) {
  els.modelChip.dataset.state = 'offline';
  els.modelChipText.textContent = 'Model offline';
  els.modelChip.title = reason
    ? `${reason} Check the model server at ${state.baseUrl || 'the configured BASE_URL'}.`
    : 'The model server is offline.';
}

function updateModelInline() {
  if (!els.modelInline) return;
  if (!state.model) {
    els.modelInline.textContent = '';
    return;
  }
  els.modelInline.textContent = shortModelName(state.model);
  els.modelInline.title = `${state.model}${state.baseUrl ? ` · ${state.baseUrl}` : ''}`;
}

/* ---------- Formatting ---------- */

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stripExtension(name) {
  const lastDot = name.lastIndexOf('.');
  return lastDot > 0 ? name.slice(0, lastDot) : name;
}

function shortModelName(id) {
  if (!id) return '';
  return (id.split('/').pop() || id)
    .replace(/:Q\d.*$/i, '')
    .replace(/-GGUF$/i, '');
}

init();
