# taru-mz

A local website that plays videos from the `Inputs` folder and works through an ordered task list with the vision model configured in `.env`.

The model is only called while the video is playing. Pausing the video stops the analysis loop and cancels any in-flight model request; the UI shows **"Paused — nothing to analyse"**.

## Run it

1. Make sure the model server from `.env` is running.
2. Put your videos in the `Inputs` folder. Most browsers play **MP4 (H.264)** and **WebM** reliably; the library also lists MOV, M4V, OGV, and MKV, but playback depends on the browser codecs.
3. Start the website:

   ```powershell
   npm start
   ```

4. Open <http://127.0.0.1:3000>.

There are no npm dependencies to install. Node.js 20.12 or newer is required (this machine has Node 26).

## How the task flow works

`tasks.json` is the operational task list. Every video uses the same ordered list.

- Only the **current task's prompt** is sent to the model. Later tasks stay hidden until the model completes the current one.
- The browser sends the **last 3 sampled frames** (configurable) plus a short history of the current task's observations.
- History is cleared when the task changes, so a new task never sees observations from an earlier task.
- The model decides completion. Its JSON field `task_complete: true`, or the task-specific evidence field in a `completion.any` rule, advances to the next task; one response satisfying the rule is enough.
- When all tasks are complete, model calls stop. The video keeps playing.
- **Restart tasks** starts again at task 1 without reloading the page.
- Choosing a **different video** resets the task list to task 1. Replaying the same video continues from the current task.
- Pausing, seeking, and advancing a task clear the pending frame buffer. Analysis resumes from fresh frames.
- Reloading the page also resets progress; progress is not stored on disk.

The model never receives the next task's prompt early, and the browser never receives the task prompts at all. Task names and ids come from `/api/tasks`; the server owns the prompt text.

## `tasks.json`

Each task needs an `id`, a `name`, a `prompt`, and a completion rule:

```json
{
  "version": 2,
  "settings": {
    "framesPerRequest": 3,
    "historyPerRequest": 5,
    "maxTokens": 420,
    "temperature": 0.1
  },
  "tasks": [
    {
      "id": "wear_ppe",
      "name": "Wear Helmet and Gloves",
      "prompt": "TASK\n...\n\nOUTPUT\nReturn only one valid JSON object.\n{ ... }",
      "completion": { "path": "task_complete", "equals": true }
    }
  ]
}
```

`completion.path` is a dotted path into the model's JSON object, and `completion.equals` is the value that counts as complete. Most current tasks use `{ "path": "task_complete", "equals": true }`. A rule can also use `completion.any`, a list of `{ "path", "equals" }` conditions; any one matching condition completes the task. Conditions can nest `completion.all`, so several fields must match. `Place the first two lift arms` completes on `task_complete: true` **or** `arms_under_car: 2`. `Place the other two lift arms` completes on `task_complete: true` **or** `arms_under_car: 2` + `side_view: true`, so a contradictory `task_complete: false` cannot block completion when two arms are explicitly counted. The server returns `data.task_complete` normalized to match the final `complete` value.

Prompts are sent as written. They should end with an explicit JSON output contract, because the app parses the model's reply as JSON and checks the completion rule. Markdown fences are tolerated, and a JSON object embedded in a short prose reply is also found. If the reply is not valid JSON, the observation is logged as **Unclear response** and the task does not advance.

`task_prompt.md` is a human-readable copy of the prompts. Edit `tasks.json` to change the operational prompts; you can mirror the changes in `task_prompt.md` if you want to keep the copy in sync. The server reloads `tasks.json` when its modification time changes, so prompt edits are picked up without restarting the server. Task names in an already-open page refresh on reload.

## Configuration

| Variable | Meaning |
| --- | --- |
| `MODEL_NAME` | Vision model name |
| `BASE_URL` | OpenAI-compatible base URL, e.g. `http://127.0.0.1:9931/v1` |
| `API_KEY` | Bearer token used for the request |
| `PORT` | Optional website port (default `3000`) |
| `HOST` | Optional bind address (default `127.0.0.1`) |
| `MODEL_TIMEOUT_MS` | Optional model request timeout (default `120000`) |
| `TASKS_FILE` | Optional task file path, relative to this folder (default `tasks.json`) |

This model (LFM3-VL) is a reasoning model. The server disables thinking for each request so the answer lands in `message.content` instead of being cut off inside `reasoning_content`.

## Project layout

```
server.js          Local web server, Inputs library, task config, model proxy
public/            Website (HTML, CSS, client JS)
Inputs/            Your video files
tasks.json         Operational ordered task list and prompts
task_prompt.md     Human-readable copy of the task prompts
edgecases.md       Known limits and edge-case behaviour
V1/                Snapshot of the previous generic frame-analysis version
.env               Model configuration
```

## Model quality

Completion is entirely model-decided, as requested. V2 uses short, evidence-first prompts that require clearly visible proof and forbid assuming hidden objects. The bundled 2B model is still small and can over-report completion in hard frames. The app trusts the response and advances; if false completions persist, use a stronger vision model or further tighten the task prompts; see `edgecases.md`.
