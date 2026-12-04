# FrameSight

A local website that plays videos from the `Inputs` folder and analyses them live with the vision model configured in `.env`.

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

## How it works

- Every **1.5–10 seconds** (configurable in the player bar) the browser captures the current video frame at up to 768 px and sends it to the local server.
- The server forwards the frame to the OpenAI-compatible endpoint from `.env`:

  | Variable | Meaning |
  | --- | --- |
  | `MODEL_NAME` | Vision model name |
  | `BASE_URL` | OpenAI-compatible base URL, e.g. `http://127.0.0.1:9931/v1` |
  | `API_KEY` | Bearer token used for the request |
  | `PORT` | Optional website port (default `3000`) |
  | `HOST` | Optional bind address (default `127.0.0.1`) |
  | `MODEL_TIMEOUT_MS` | Optional model request timeout (default `120000`) |

- Observations appear in the right-hand timeline with their video timestamp. Click a timestamp to jump to that moment.
- Only one frame is analysed at a time, and analysis never runs while paused or after playback ends.

## Project layout

```
server.js          Local web server, Inputs library, model proxy
public/            Website (HTML, CSS, client JS)
Inputs/            Your video files
.env               Model configuration
```
