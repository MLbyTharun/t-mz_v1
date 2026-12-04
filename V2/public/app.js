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
  taskCounter: document.getElementById('taskCounter'),
  taskSteps: document.getElementById('taskSteps'),
  taskState: document.getElementById('taskState'),
  taskBarFill: document.getElementById('taskBarFill'),
  taskError: document.getElementById('taskError'),
  restartTasksBtn: document.getElementById('restartTasksBtn'),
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
const TASK_COMPLETE_DELAY_MS = 1400;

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
  tasks: [],
  taskIndex: 0,
  taskHistory: [],
  frameBuffer: [],
  framesPerRequest: 3,
  historyPerRequest: 5,
  allComplete: false,
  advancing: false,
  taskConfigError: '',
};

let healthBusy = false;

function readSavedInterval() {
  try {
    const saved = Number(localStorage.getItem('taru-mz.interval'));
    if (INTERVAL_OPTIONS.includes(saved)) return saved;
  } catch {
    // localStorage can be unavailable in private contexts.
  }
  return 1500;
}

function readJson(response) {
  return response.json().catch(() => ({}));
}

async function init() {
  els.intervalSelect.value = String(state.intervalMs);
  bindEvents();
  resetObservation('Play a video to let the model work through the task list.');
  setStatus('idle', 'Idle');
  renderTaskProgress();

  checkHealth();
  await loadTasks();
  refreshVideos();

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
  els.restartTasksBtn.addEventListener('click', restartTasks);

  els.intervalSelect.addEventListener('change', () => {
    const next = Number(els.intervalSelect.value);
    if (!INTERVAL_OPTIONS.includes(next)) return;
    state.intervalMs = next;
    try {
      localStorage.setItem('taru-mz.interval', String(next));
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
  resetTaskProgress();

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
  document.title = `${title} — taru-mz`;

  updateActiveItem();
  setStatus('paused', 'Paused — nothing to analyse');
  const firstTask = currentTask();
  resetObservation(
    firstTask
      ? `Task 1: ${firstTask.name}. Press play to start.`
      : state.taskConfigError || 'No tasks configured. Add tasks to tasks.json.',
  );
  renderTaskProgress();
}

function clearPlayer() {
  cancelAnalysis();
  state.playing = false;
  state.ended = false;
  state.active = null;
  state.errorStreak = 0;
  resetTaskProgress();

  els.video.removeAttribute('src');
  els.video.load();
  els.playerShell.classList.remove('has-video');
  els.playerEmpty.hidden = false;
  els.pausedPill.hidden = true;
  els.videoError.hidden = true;
  els.videoTitle.textContent = 'No video selected';
  els.videoMeta.textContent = 'Choose a file from the Inputs library.';
  document.title = 'taru-mz — Local video task analyst';

  updateActiveItem();
  setStatus('idle', 'Idle');
  resetObservation('Play a video to let the model work through the task list.');
  renderTaskProgress();
}

/* ---------- Player events ---------- */

function onPlay() {
  if (!state.active) return;

  state.playing = true;
  state.ended = false;
  state.errorStreak = 0;
  els.pausedPill.hidden = true;
  els.videoError.hidden = true;

  if (state.taskConfigError) {
    setStatus('error', 'Task setup error');
    renderTaskProgress();
    return;
  }
  if (!state.tasks.length) {
    setStatus('error', 'No tasks configured');
    renderTaskProgress();
    return;
  }
  if (state.allComplete) {
    setStatus('complete', 'All tasks complete');
    renderTaskProgress();
    return;
  }

  setStatus('live', 'Analysing live');
  startAnalysis(0);
  renderTaskProgress();
}

function onPause() {
  if (!state.active) return;

  state.playing = false;
  cancelAnalysis();
  state.frameBuffer = [];

  if (els.video.ended) {
    onEnded();
    return;
  }

  if (state.allComplete) {
    els.pausedPill.hidden = true;
    setStatus('complete', 'All tasks complete');
  } else if (state.taskConfigError) {
    els.pausedPill.hidden = true;
    setStatus('error', 'Task setup error');
  } else if (!state.tasks.length) {
    els.pausedPill.hidden = true;
    setStatus('error', 'No tasks configured');
  } else {
    els.pausedPill.hidden = false;
    setStatus('paused', 'Paused — nothing to analyse');
  }
  renderTaskProgress();
}

function onEnded() {
  if (!state.active) return;

  state.playing = false;
  state.ended = true;
  cancelAnalysis();
  state.frameBuffer = [];
  els.pausedPill.hidden = true;

  if (state.allComplete) {
    setStatus('complete', 'All tasks complete');
  } else if (state.taskConfigError) {
    setStatus('error', 'Task setup error');
  } else if (!state.tasks.length) {
    setStatus('error', 'No tasks configured');
  } else {
    setStatus('ended', 'Playback ended');
  }
  renderTaskProgress();
}

function onSeeked() {
  state.frameBuffer = [];
  if (!state.playing) {
    if (state.ended && els.video.currentTime < els.video.duration) {
      state.ended = false;
      els.pausedPill.hidden = false;
      setStatus('paused', 'Paused — nothing to analyse');
    }
    renderTaskProgress();
    return;
  }
  if (state.allComplete) {
    setStatus('complete', 'All tasks complete');
    return;
  }
  if (state.taskConfigError || !state.tasks.length) return;
  startAnalysis(250);
}

function onVideoError() {
  if (!state.active) return;

  state.playing = false;
  cancelAnalysis();
  state.frameBuffer = [];
  els.pausedPill.hidden = true;

  const name = state.active.name;
  els.videoError.textContent = `The browser could not play "${name}". Its codec may be unsupported. Try an MP4 encoded with H.264 or a WebM file.`;
  els.videoError.hidden = false;
  setStatus('error', 'Video unavailable');
  renderTaskProgress();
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
  if (state.allComplete || state.taskConfigError || !state.tasks.length) return;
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
  if (state.allComplete) {
    setStatus('complete', 'All tasks complete');
    return;
  }
  if (state.taskConfigError) {
    setStatus('error', 'Task setup error');
    return;
  }

  const task = currentTask();
  if (!task) {
    setStatus('error', 'No tasks configured');
    return;
  }

  if (state.advancing) {
    state.advancing = false;
    resetObservation(`Task ${state.taskIndex + 1}: ${task.name}. Waiting for the next observation…`);
    setStatus('live', 'Analysing live');
    renderTaskProgress();
  }

  const frame = sampleFrame();
  if (!frame) {
    schedule(token, 600);
    return;
  }

  const time = frame.time;
  const controller = new AbortController();
  state.abort = controller;
  let nextDelay = state.intervalMs;
  let advanceDelay = 0;
  let stop = false;

  try {
    setStatus('live', 'Analysing live');

    const response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: task.id,
        frames: state.frameBuffer.map((entry) => ({ image: entry.image, time: entry.time })),
        history: state.taskHistory.slice(-state.historyPerRequest).map((entry) => ({
          time: entry.time,
          observation: entry.observation,
          reason: entry.reason,
          data: entry.data,
        })),
      }),
      signal: controller.signal,
    });

    const data = await readJson(response);
    if (token !== state.token) return;

    if (!response.ok) {
      const message = data.error || `Analysis failed (HTTP ${response.status}).`;
      const configProblem =
        response.status === 404 ||
        (response.status === 500 && /^Task configuration error:/i.test(message));
      if (configProblem) {
        state.taskConfigError = message;
        setStatus('error', 'Task setup error');
        showObservationError(message, false);
        renderTaskProgress();
        stop = true;
        return;
      }
      throw new Error(message);
    }

    if (!state.playing) return;

    state.errorStreak = 0;
    markModelOnline();
    state.advancing = false;

    const observation = data.observation || data.text || 'The model returned no observation.';
    addObservation(time, observation, data.latencyMs, {
      complete: Boolean(data.complete),
      reason: data.reason || '',
      parseError: data.parseError || '',
    });

    if (!data.parseError) {
      state.taskHistory.push({
        time,
        observation,
        reason: data.reason || '',
        data: data.data || null,
      });
      while (state.taskHistory.length > state.historyPerRequest) state.taskHistory.shift();
    }

    if (data.complete) {
      stop = completeCurrentTask();
      if (!stop) advanceDelay = TASK_COMPLETE_DELAY_MS;
    }
  } catch (error) {
    if (token !== state.token || error.name === 'AbortError') return;

    state.errorStreak += 1;
    state.frameBuffer = [];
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
    if (!stop && state.playing && !state.allComplete && !state.taskConfigError) {
      schedule(token, advanceDelay || nextDelay);
    }
    renderTaskProgress();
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

function sampleFrame() {
  const image = captureFrame();
  if (!image) return null;

  const frame = { image, time: els.video.currentTime };
  state.frameBuffer.push(frame);
  while (state.frameBuffer.length > state.framesPerRequest) {
    state.frameBuffer.shift();
  }
  return frame;
}

function currentTask() {
  return state.tasks[state.taskIndex] || null;
}

function resetTaskProgress() {
  state.taskIndex = 0;
  state.taskHistory = [];
  state.frameBuffer = [];
  state.allComplete = false;
  state.advancing = false;
}

function clampInt(value, min, max, fallback) {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

async function loadTasks() {
  try {
    const response = await fetch('/api/tasks', { cache: 'no-store' });
    const data = await readJson(response);
    if (!response.ok) {
      throw new Error(data.error || `Could not load tasks (HTTP ${response.status}).`);
    }

    state.tasks = Array.isArray(data.tasks)
      ? data.tasks.filter((task) => task && task.id && task.name)
      : [];
    state.framesPerRequest = clampInt(data.settings?.framesPerRequest, 1, 6, 3);
    state.historyPerRequest = clampInt(data.settings?.historyPerRequest, 0, 10, 5);
    state.taskConfigError = '';
    resetTaskProgress();
    renderTaskProgress();
  } catch (error) {
    state.tasks = [];
    state.taskConfigError = error.message || 'Could not load tasks.';
    resetTaskProgress();
    renderTaskProgress();
  }
}

function taskStateLabel() {
  if (state.taskConfigError) return 'Task setup error';
  if (!state.tasks.length) return 'No tasks configured';
  if (state.allComplete) return 'All tasks complete';
  if (!state.active) return 'Waiting for a video';
  if (state.playing) return state.advancing ? 'Task complete — next starting' : 'Analysing';
  if (state.ended) return 'Playback ended';
  return 'Paused';
}

function renderTaskProgress() {
  if (!els.taskSteps) return;

  const error = state.taskConfigError;
  els.taskError.hidden = !error;
  els.taskError.textContent = error || '';
  els.taskSteps.replaceChildren();

  if (!state.tasks.length) {
    els.taskCounter.textContent = error ? 'Not configured' : 'No tasks';
    const item = document.createElement('li');
    item.className = 'task-step';
    item.dataset.state = 'waiting';

    const dot = document.createElement('span');
    dot.className = 'task-step-dot';
    const name = document.createElement('span');
    name.className = 'task-step-name';
    name.textContent = error ? 'Could not load tasks.json' : 'No tasks in tasks.json';
    item.append(dot, name);
    els.taskSteps.append(item);

    els.taskBarFill.style.width = '0%';
    els.taskState.textContent = error ? 'Task setup error' : 'No tasks configured';
    els.restartTasksBtn.disabled = !error;
    return;
  }

  const total = state.tasks.length;
  const completed = state.allComplete ? total : Math.min(state.taskIndex, total);
  els.taskCounter.textContent = state.allComplete
    ? `${total} of ${total} done`
    : `Task ${Math.min(state.taskIndex + 1, total)} of ${total}`;
  els.taskBarFill.style.width = `${total ? (completed / total) * 100 : 0}%`;

  state.tasks.forEach((task, index) => {
    const done = state.allComplete || index < state.taskIndex;
    const active = !state.allComplete && index === state.taskIndex;
    const item = document.createElement('li');
    item.className = 'task-step';
    item.dataset.state = done ? 'done' : active ? 'active' : 'waiting';
    item.title = task.name;

    const dot = document.createElement('span');
    dot.className = 'task-step-dot';
    const name = document.createElement('span');
    name.className = 'task-step-name';
    name.textContent = task.name;
    const label = document.createElement('span');
    label.className = 'task-step-state';
    label.textContent = done ? 'Done' : active ? 'Active' : '';

    item.append(dot, name, label);
    els.taskSteps.append(item);
  });

  els.restartTasksBtn.disabled = false;
  els.taskState.textContent = taskStateLabel();
}

function completeCurrentTask() {
  const completedNumber = state.taskIndex + 1;
  state.frameBuffer = [];
  state.taskHistory = [];
  state.taskIndex += 1;

  if (state.taskIndex >= state.tasks.length) {
    state.allComplete = true;
    state.advancing = false;
    setStatus('complete', 'All tasks complete');
    els.pausedPill.hidden = true;
    renderTaskProgress();
    return true;
  }

  state.advancing = true;
  setStatus('live', `Task ${completedNumber} complete`);
  renderTaskProgress();
  return false;
}

async function restartTasks() {
  if (state.taskConfigError) {
    await loadTasks();
    if (state.taskConfigError) return;
  }
  if (!state.tasks.length) return;

  cancelAnalysis();
  resetTaskProgress();
  const task = currentTask();

  if (state.active) {
    if (state.playing) {
      setStatus('live', 'Analysing live');
      resetObservation(`Task 1: ${task.name}. Waiting for the first observation…`);
      startAnalysis(0);
    } else {
      const ended = state.ended;
      setStatus(ended ? 'ended' : 'paused', ended ? 'Playback ended' : 'Paused — nothing to analyse');
      resetObservation(`Task 1: ${task.name}. ${ended ? 'Replay the video to start.' : 'Press play to start.'}`);
      els.pausedPill.hidden = ended;
    }
  } else {
    setStatus('idle', 'Idle');
    resetObservation('Play a video to let the model work through the task list.');
  }
  renderTaskProgress();
}

function addObservation(time, text, latencyMs, options = {}) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 900);
  if (!clean) return;

  const item = document.createElement('li');
  item.className = 'timeline-item';
  if (options.complete) item.classList.add('is-complete');
  if (options.parseError) item.classList.add('is-warning');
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

  const foot = document.createElement('div');
  foot.className = 'timeline-foot';

  const meta = document.createElement('span');
  meta.className = 'timeline-meta';
  const parts = [];
  if (Number.isFinite(latencyMs)) parts.push(`${(latencyMs / 1000).toFixed(1)} s model time`);
  parts.push(
    options.parseError ? 'Unclear response' : options.complete ? 'Task complete' : 'Task in progress',
  );
  meta.textContent = parts.join(' · ');
  if (options.reason) meta.title = options.reason;
  foot.append(meta);

  if (options.complete) {
    const badge = document.createElement('span');
    badge.className = 'timeline-verdict';
    badge.textContent = 'Complete';
    foot.append(badge);
  }

  copy.append(paragraph, foot);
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
    ? `${(latencyMs / 1000).toFixed(1)} s response${options.complete ? ' · task complete' : ''}`
    : options.complete
      ? 'Task complete'
      : '';

  els.observation.classList.remove('is-error', 'is-warning', 'is-complete');
  if (options.parseError) els.observation.classList.add('is-warning');
  else if (options.complete) els.observation.classList.add('is-complete');
  els.observation.classList.remove('is-fresh');
  void els.observation.offsetWidth;
  els.observation.classList.add('is-fresh');
}

function showObservationError(message, retrying = true) {
  els.latestTime.textContent = formatTime(els.video.currentTime);
  els.latestText.textContent = message;
  els.latestText.classList.remove('is-placeholder');
  els.latestText.classList.add('is-error');
  els.latestLatency.textContent = retrying ? 'Retrying while the video plays' : 'Analysis stopped';
  els.observation.classList.remove('is-complete', 'is-warning');
  els.observation.classList.add('is-error');
}

function resetObservation(message) {
  els.timeline.replaceChildren();
  els.timelineEmpty.hidden = false;
  els.observation.classList.remove('is-error', 'is-warning', 'is-complete', 'is-fresh');
  els.latestTime.textContent = '--:--';
  els.latestLatency.textContent = '';
  els.latestText.textContent = message;
  els.latestText.classList.remove('is-error');
  els.latestText.classList.add('is-placeholder');
}

function clearObservations() {
  els.timeline.replaceChildren();
  els.timelineEmpty.hidden = false;
  els.observation.classList.remove('is-error', 'is-warning', 'is-complete', 'is-fresh');
  els.latestTime.textContent = '--:--';
  els.latestLatency.textContent = '';
  els.latestText.classList.remove('is-error');

  let message;
  if (!state.active) {
    message = 'Play a video to let the model work through the task list.';
  } else if (state.allComplete) {
    message = 'All tasks complete.';
  } else if (state.taskConfigError) {
    message = state.taskConfigError;
  } else if (!state.tasks.length) {
    message = 'No tasks configured.';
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
