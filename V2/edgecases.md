# Edge cases and known limits

This file records how taru-mz behaves outside the happy path. The current scope assumes tasks will eventually complete; there is no manual skip and no deadlock detection.

## Model completion behaviour

- Completion is entirely model-decided. One response whose JSON satisfies the task's `completion` rule advances the list immediately.
- V2 uses short, evidence-first prompts that require clearly visible proof and forbid assuming hidden objects. In testing, the simplified prompts fixed earlier false completions on frames with no lift arms, no wheel under the car, and no wheel at chest level.
- The app trusts the model by design. If accuracy matters, use a stronger vision model or further tighten the task prompts. Adding "count only what you can actually see" language helped in direct prompt tests, but results vary by frame.
- There is no confidence threshold, second confirmation, manual skip, or rollback. A false completion advances to the next task and clears the current task's history. The small local model can still over-report in hard frames; use a stronger model or further tighten prompts if that happens.

## Invalid or partial model output

- Markdown fences are stripped, and the first complete JSON object in a short prose reply is extracted.
- If no valid JSON object can be parsed, the right-hand panel logs the text as **Unclear response**. The response is not added to task history and the task does not advance.
- A missing completion field, a value of the wrong type, or a value that does not equal `completion.equals` leaves the task active. If a task defines `completion.any`, any listed matching condition is sufficient; conditions can nest `completion.all`. For `place_first_lift_arms`, `task_complete: true` **or** `arms_under_car: 2` advances. For `place_other_lift_arms`, `task_complete: true` **or** `arms_under_car: 2` + `side_view: true` advances. `data.task_complete` is normalized to match the final `complete` value.
- The string `"true"` is treated as equal to boolean `true`; other words such as `"yes"` are not.
- Model output is capped at `maxTokens` (420 for the current tasks). Very long JSON can be truncated and become a parse error.
- `evidence_frames` is passed through for display/history but is not validated against the number of frames sent.

## Task configuration

- `tasks.json` must contain a `tasks` array. Each task needs a non-empty `prompt` and a `completion.equals` value.
- Missing ids or names fall back to generated values when possible. Duplicate ids, missing prompts, and missing completion rules are rejected.
- If the task file cannot be loaded or validated, `/api/tasks` returns an error, the task card shows **Task setup error**, and analysis does not start.
- If a task disappears after the page loaded, `/api/analyze` returns 404; the UI stops with the same setup error until **Restart tasks** (which retries loading tasks) or a page reload.
- Prompt edits in `tasks.json` are picked up on the next model request because the server reloads changed files. Task names already loaded in the browser are not updated until the page reloads. If a prompt changes mid-task, the existing history for that task stays in place even though it was produced under the old instructions.
- Settings are clamped server-side: `framesPerRequest` 1–6, `historyPerRequest` 0–10, `maxTokens` 64–1024, `temperature` 0–1.
- The model never receives another task's prompt. The browser only receives task ids, names, and indices.

## Frames, history, and playback state

- A normal request contains up to `framesPerRequest` recent frames (default 3). The first request after page load, task advance, pause, seek, or an error can contain 1 or 2 frames because the buffer starts empty.
- History contains only observations from the active task. It is trimmed to `historyPerRequest` entries and cleared when the task advances. Pausing and seeking do not clear task history.
- Pausing aborts the in-flight model request. The aborted response is not logged, and the frame buffer is cleared.
- Seeking clears the frame buffer and restarts the analysis loop after 250 ms if the video is playing. Task history is kept.
- Replaying the same video after it ends keeps the current task and history. Choosing a different video resets to task 1.
- Reloading the page resets all task progress. Progress is in memory only.
- When all tasks are complete, no more model calls are made. Pressing play still plays the video; **Restart tasks** resets the list.
- If the video ends while a task is still active, analysis stops and the task remains active. Replaying the video continues that task.
- A new task can complete on its first observed frame. There is no minimum observation count.

## Capture and media

- Frames are captured from the video element at up to 768 px on the longest side, as JPEG at quality 0.82.
- If the video is not ready or has no dimensions, capture returns nothing and the client retries after 600 ms.
- Blank, dark, or low-detail frames are still sent to the model. The model decides whether they contain evidence.
- MOV and MKV support depends on the browser. If the browser cannot play a file, the player shows a codec message and analysis stays off. MP4 (H.264) is the safest choice.
- Request bodies are limited to 20 MB; three 768 px JPEGs are far below this.
- The server only serves top-level video files with known extensions from `Inputs`; path traversal is rejected.

## Model server and network errors

- If the model server is unreachable, the UI shows **Model unavailable** and retries with increasing delay, up to 15 seconds. Task progress is preserved.
- Model timeouts return HTTP 504 after `MODEL_TIMEOUT_MS` (default 120 seconds).
- Upstream model errors return HTTP 502 and are retried.
- A missing `MODEL_NAME` makes `/api/analyze` return an error and the health chip show offline. The model cannot be used until `.env` is fixed and the server restarted.
- If the web app server itself is down, the browser reports that the server is not responding. The page must be reloaded after the server returns.

## Task-specific ambiguity

- Some tasks depend on events that may happen between sampled frames. A short action (crossing the front/back, placing an arm) can be missed if it falls between samples; history does not contain visual frames from earlier requests.
- Tasks 2 and 4 require two arms under the car **in the same frame**. The model is told this, but it may still count arms across frames or invent hidden pads.
- Task 5 compares a wheel rim with the operator's chest. Camera perspective and the operator's posture can make the heights look different from reality.
- Task 6 requires a loose wheel to be visibly under the car. It should not count a wheel fitted to the car, held in the air, or merely behind/in front of the car.
- Background vehicles, tools, and people can be mistaken for the car or operator being worked on.
