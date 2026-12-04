import { useEffect, useRef, useState } from "react";
import { analyzeAudio, DEFAULT_DURATION, parseStoryboard, renderFrame } from "./animation.js";

const SYSTEM_PROMPT = `You are a senior motion designer creating high-energy, original brainrot meme animations.
Return only JSON with this shape:
{"title":"short title","scenes":[{"start":0,"end":3,"background":"#14142a","caption":"short subtitle","elements":[{"type":"text","text":"BIG HOOK","x":50,"y":45,"size":90,"color":"#ffffff","rotation":-4,"effect":"pop"},{"type":"emoji","text":"🔥","x":78,"y":34,"size":100,"color":"#ff42cc","effect":"spin"},{"type":"star","x":20,"y":30,"size":55,"color":"#ffe600","effect":"pop"}]}]}
Coordinates are percentages from 0 to 100. Use 3-8 scenes, each with a start and end in seconds.
Use only element types text, emoji, circle, rect, star, triangle, line. Effects: none, pop, shake, float, spin, glitch.
Colors must be six-digit hex. Element text must be short and readable. Caption should be a concise subtitle.
Build a coherent visual punchline from the script; use absurd, fast meme pacing, neon colors, dramatic zoom-like scale, glitch accents and visual contrast. Keep text within frame and avoid covering captions. Use the script's actual beats and key lines, do not invent extra spoken dialogue. Make energetic but legible compositions. No code, HTML, SVG, external assets, URLs, or extra fields.`;

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export default function App() {
  const canvasRef = useRef(null);
  const audioRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const chunksRef = useRef([]);
  const startedAtRef = useRef(0);
  const playheadRef = useRef(0);
  const lastUiUpdateRef = useRef(0);
  const [script, setScript] = useState("");
  const [visualDirection, setVisualDirection] = useState("");
  const [audioFile, setAudioFile] = useState(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [audioDuration, setAudioDuration] = useState(0);
  const [model, setModel] = useState("qwen2.5:3b");
  const [endpoint, setEndpoint] = useState("/ollama");
  const [storyboard, setStoryboard] = useState(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("idle");
  const [beatTimes, setBeatTimes] = useState([]);
  playheadRef.current = playhead;

  const duration = audioDuration || storyboard?.duration || DEFAULT_DURATION;
  const normalizedEndpoint = endpoint.trim().replace(/\/+$/, "");

  useEffect(() => {
    if (!audioFile) {
      setAudioUrl("");
      setAudioDuration(0);
      return undefined;
    }
    const url = URL.createObjectURL(audioFile);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioFile]);

  useEffect(() => {
    if (!storyboard || !canvasRef.current) return undefined;
    let frameId;
    const tick = (now) => {
      let time = playheadRef.current;
      if (audioRef.current && playing) {
        time = audioRef.current.currentTime;
      } else if (playing && !audioFile) {
        time = ((now - startedAtRef.current) / 1000) % duration;
      }
      renderFrame(canvasRef.current, storyboard, time);
      if (playing && now - lastUiUpdateRef.current > 100) {
        lastUiUpdateRef.current = now;
        setPlayhead(time);
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [storyboard, playing, audioFile, duration]);

  useEffect(() => () => {
    if (recordingTimerRef.current) window.clearTimeout(recordingTimerRef.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  async function loadScriptFile(file) {
    if (!file) return;
    if (file.size > 200_000) {
      setError("Script files must be smaller than 200 KB.");
      return;
    }
    try {
      setScript(await file.text());
      setError("");
      setStatus(`Loaded script: ${file.name}`);
    } catch (reason) {
      setError(`Could not read the script file: ${reason.message}`);
    }
  }

  function loadAudioFile(file) {
    if (!file) return;
    if (file.size > 120 * 1024 * 1024) {
      setError("Audio files must be smaller than 120 MB.");
      return;
    }
    audioRef.current?.pause();
    setAudioFile(file);
    setAudioDuration(0);
    setBeatTimes([]);
    setPlayhead(0);
    setPlaying(false);
    setError("");
    setStatus(`Ready to analyze ${file.name}`);
  }

  async function testConnection() {
    setConnection("checking");
    setError("");
    try {
      const response = await fetch(`${normalizedEndpoint}/api/tags`);
      if (!response.ok) throw new Error(`Ollama responded with HTTP ${response.status}.`);
      const data = await response.json();
      setConnection("connected");
      setStatus(`Connected to Ollama · ${data.models?.length ?? 0} local models`);
    } catch (reason) {
      setConnection("offline");
      setError(`Can't reach Ollama at ${normalizedEndpoint}. Start Ollama and verify the endpoint. ${reason.message}`);
    }
  }

  async function generateAnimation() {
    if (!script.trim() && !visualDirection.trim()) {
      setError("Add a script or visual direction to start creating.");
      return;
    }
    audioRef.current?.pause();
    setPlaying(false);
    setGenerating(true);
    setError("");
    setStatus("Preparing your audio and storyboard…");
    try {
      let beats = [];
      let length = audioDuration || DEFAULT_DURATION;
      if (audioFile) {
        try {
          const audioAnalysis = await analyzeAudio(audioFile);
          beats = audioAnalysis.beats;
          length = audioDuration || audioAnalysis.duration || DEFAULT_DURATION;
        } catch {
          setStatus("Audio timing analysis was unavailable; using the track duration.");
        }
        if (!audioDuration && length !== DEFAULT_DURATION) setAudioDuration(length);
      }
      setBeatTimes(beats);
      const prompt = `Create a complete animation storyboard for this brief.
ANIMATION DURATION: ${length.toFixed(2)} seconds.
SCRIPT:
${script.trim() || "(No narration script provided.)"}

VISUAL DIRECTION:
${visualDirection.trim() || "(Use your own bold, coherent meme art direction.)"}

AUDIO BEAT TIMES IN SECONDS:
${beats.length ? beats.join(", ") : "(No detected beat grid.)"}

Use the script's sequence for scene timing. Cover the full duration, and sync scene changes or visual hits to nearby beats where sensible.`;
      setStatus("Asking your local model to storyboard the animation…");
      const response = await fetch(`${normalizedEndpoint}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: model.trim() || "qwen2.5:3b",
          system: SYSTEM_PROMPT,
          prompt,
          format: "json",
          stream: false,
          options: { temperature: 0.85 },
        }),
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Ollama responded with HTTP ${response.status}: ${detail}`);
      }
      const result = await response.json();
      if (result.error) throw new Error(result.error);
      const nextStoryboard = parseStoryboard(result.response, length);
      setStoryboard(nextStoryboard);
      setPlayhead(0);
      setPlaying(false);
      if (audioRef.current) audioRef.current.currentTime = 0;
      setStatus(`Storyboard ready · ${nextStoryboard.scenes.length} scenes · ${beats.length} audio hits`);
    } catch (reason) {
      setError(`${reason.message} Check the local Ollama connection and that the selected model is installed.`);
      setStatus("");
    } finally {
      setGenerating(false);
    }
  }

  async function togglePreview() {
    setError("");
    if (playing) {
      audioRef.current?.pause();
      setPlaying(false);
      return;
    }
    if (audioRef.current && audioFile) {
      try {
        if (audioRef.current.currentTime >= audioDuration) audioRef.current.currentTime = 0;
        await audioRef.current.play();
      } catch (reason) {
        setError(`Could not play the uploaded audio: ${reason.message}`);
        return;
      }
    } else {
      startedAtRef.current = performance.now() - playhead * 1000;
    }
    setPlaying(true);
  }

  function stopRecording() {
    if (recordingTimerRef.current) window.clearTimeout(recordingTimerRef.current);
    recordingTimerRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  async function exportWebm() {
    if (!storyboard || !canvasRef.current || recording) return;
    setError("");
    try {
      if (!window.MediaRecorder || !canvasRef.current.captureStream) {
        throw new Error("WebM recording is not supported in this browser. Try a current version of Chrome.");
      }
      const canvasStream = canvasRef.current.captureStream(30);
      const tracks = [...canvasStream.getVideoTracks()];
      if (audioFile) {
        const audio = audioRef.current;
        const captureAudio = audio?.captureStream || audio?.mozCaptureStream;
        if (!captureAudio) throw new Error("This browser cannot include uploaded audio in a WebM recording.");
        const audioStream = captureAudio.call(audio);
        tracks.push(...audioStream.getAudioTracks());
      }
      const stream = new MediaStream(tracks);
      const mimeType = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ].find((candidate) => MediaRecorder.isTypeSupported(candidate));
      if (!mimeType) throw new Error("This browser does not offer a supported WebM encoder.");
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        audioRef.current?.pause();
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${storyboard.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "animation"}.webm`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        setPlaying(false);
        setStatus(`Exported ${link.download}`);
      };

      if (audioRef.current && audioFile) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        await audioRef.current.play();
      } else {
        startedAtRef.current = performance.now();
      }
      renderFrame(canvasRef.current, storyboard, 0);
      recorder.start(250);
      setRecording(true);
      setPlaying(true);
      setPlayhead(0);
      recordingTimerRef.current = window.setTimeout(
        stopRecording,
        Math.ceil((audioDuration || storyboard.duration) * 1000) + 600,
      );
    } catch (reason) {
      setError(`Could not export WebM: ${reason.message}`);
    }
  }

  function onAudioTimeUpdate() {
    if (audioRef.current) setPlayhead(audioRef.current.currentTime);
  }

  function onAudioEnded() {
    setPlaying(false);
    if (recorderRef.current?.state === "recording") stopRecording();
  }

  return (
    <main className="studio-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Brainrot Motion Lab home">
          <span className="brand-mark">B<span>!</span></span>
          <span>BRAINROT<span className="brand-light">MOTION LAB</span></span>
        </a>
        <div className={`connection-pill ${connection}`}>
          <span className="connection-dot" />
          {connection === "connected" ? "LOCAL MODEL ONLINE" : connection === "checking" ? "CONNECTING…" : "LOCAL ONLY · NO API KEY"}
        </div>
      </header>

      <section className="hero">
        <div className="hero-kicker"><span className="sparkle">✳</span> YOUR LOCAL AI MOTION STUDIO</div>
        <h1>Make it <span>unhinged.</span></h1>
        <p>Drop in a script, add a track, describe the vibe. Your local model turns it into a loud, beat-aware animation.</p>
      </section>

      <div className="workspace">
        <aside className="control-panel">
          <section className="panel-section">
            <div className="section-heading">
              <span className="step-number">01</span>
              <div><h2>Bring your ingredients</h2><p>Script, sound, and creative direction</p></div>
            </div>

            <label className="field-label" htmlFor="script">SCRIPT <span>TXT · MD · SRT</span></label>
            <textarea id="script" className="script-area" value={script}
              onChange={(event) => setScript(event.target.value)}
              placeholder={"Paste your voiceover or upload a script…\n\n“POV: the last brain cell just clocked out.”"} />
            <label className="upload-row" htmlFor="script-file">
              <span className="upload-icon">↑</span><span>{script ? "Replace script file" : "Upload a script file"}</span><span className="upload-meta">MAX 200 KB</span>
            </label>
            <input id="script-file" className="visually-hidden" type="file" accept=".txt,.md,.srt,text/plain"
              onChange={(event) => loadScriptFile(event.target.files?.[0])} />

            <label className="field-label audio-label" htmlFor="audio-file">AUDIO TRACK <span>MP3 · WAV · M4A · OGG</span></label>
            <label className={`audio-drop ${audioFile ? "has-file" : ""}`} htmlFor="audio-file">
              <span className="audio-icon">♫</span>
              <span className="audio-copy"><strong>{audioFile ? audioFile.name : "Drop the beat"}</strong>
                <small>{audioFile ? (audioDuration ? `${formatTime(audioDuration)} · ready to sync` : "Reading audio…") : "Choose an audio file · stays on your device"}</small></span>
              <span className="browse-button">{audioFile ? "CHANGE" : "BROWSE"}</span>
            </label>
            <input id="audio-file" className="visually-hidden" type="file" accept="audio/*"
              onChange={(event) => loadAudioFile(event.target.files?.[0])} />
            {audioUrl && <audio ref={audioRef} className="audio-player" src={audioUrl} controls
              onLoadedMetadata={() => setAudioDuration(audioRef.current?.duration || 0)}
              onTimeUpdate={onAudioTimeUpdate} onEnded={onAudioEnded}
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />}

            <label className="field-label direction-label" htmlFor="visual-direction">VISUAL DIRECTION <span>OPTIONAL</span></label>
            <textarea id="visual-direction" className="direction-area" value={visualDirection}
              onChange={(event) => setVisualDirection(event.target.value)}
              placeholder="Acid green + hot pink. Fisheye energy. Big kinetic captions, cursed mascot, hard cuts on the beat…" />
          </section>

          <details className="model-settings">
            <summary><span>LOCAL MODEL SETTINGS</span><span>⌄</span></summary>
            <label htmlFor="model-name">Ollama model</label>
            <input id="model-name" value={model} onChange={(event) => setModel(event.target.value)} />
            <label htmlFor="ollama-endpoint">Ollama endpoint</label>
            <input id="ollama-endpoint" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} />
            <button type="button" className="text-button" onClick={testConnection} disabled={connection === "checking"}>
              {connection === "checking" ? "Checking…" : "Test local connection"}
            </button>
            <p className="privacy-note">Script text is sent only to this Ollama endpoint. Audio is analyzed in your browser and never uploaded.</p>
          </details>

          <button type="button" className="generate-button" onClick={generateAnimation} disabled={generating}>
            {generating ? <><span className="spinner" /> BUILDING YOUR CHAOS</> : <>✳ &nbsp; GENERATE ANIMATION <span>↗</span></>}
          </button>
          <div className="local-note"><span>◆</span> LOCAL MODEL · NO API KEY · YOUR FILES STAY YOURS</div>
        </aside>

        <section className="preview-panel">
          <div className="preview-toolbar">
            <div className="preview-title"><span className="live-dot" /> LIVE PREVIEW
              <span className="format-tag">1280 × 720</span></div>
            <div className="toolbar-actions">
              {storyboard && <button type="button" className="quiet-button" onClick={togglePreview}>{playing ? "Ⅱ PAUSE" : "▶ PREVIEW"}</button>}
              <button type="button" className="export-button" onClick={exportWebm} disabled={!storyboard || recording}>
                {recording ? <><span className="recording-dot" /> RECORDING</> : <>↓ EXPORT WEBM</>}
              </button>
            </div>
          </div>

          <div className={`canvas-wrap ${storyboard ? "has-storyboard" : ""}`}>
            <canvas ref={canvasRef} width="1280" height="720" aria-label="Animation preview canvas" />
            {!storyboard && <div className="empty-preview">
              <div className="preview-orbit"><span className="orbit-face">◉</span><span className="orbit-star">✦</span><span className="orbit-dot" /></div>
              <strong>Your next questionable masterpiece.</strong>
              <p>Feed the machine a script, a track, or just a vibe.</p>
              <span className="preview-format">YOUR PREVIEW WILL APPEAR HERE</span>
            </div>}
          </div>

          <div className="timeline">
            <div className="timeline-top">
              <div><span className="timeline-label">TIMELINE</span>
                <span className="timeline-time">{formatTime(playhead)} <i>/</i> {formatTime(duration)}</span>
              </div>
              <span className="timeline-meta">{storyboard ? `${storyboard.scenes.length} SCENES` : "WAITING FOR YOUR BRIEF"}
                {beatTimes.length > 0 && <span className="beat-tag"> · {beatTimes.length} BEAT HITS</span>}</span>
            </div>
            <div className="timeline-track">
              {storyboard?.scenes.map((scene, index) => (
                <div key={`${scene.start}-${index}`} className={`timeline-segment segment-${index % 5}`}
                  style={{ flex: Math.max(0.1, scene.end - scene.start) }} title={scene.caption || `Scene ${index + 1}`} />
              ))}
              {!storyboard && <div className="timeline-placeholder" />}
              {audioDuration > 0 && beatTimes.slice(0, 48).map((beat, index) => (
                <span key={`${beat}-${index}`} className="beat-marker" style={{ left: `${(beat / duration) * 100}%` }} />
              ))}
              <span className="playhead" style={{ left: `${Math.min(100, (playhead / duration) * 100)}%` }} />
            </div>
            <div className="scene-labels">{storyboard?.scenes.map((scene, index) => (
              <span key={`${scene.start}-label-${index}`}>{scene.caption || `SCENE ${String(index + 1).padStart(2, "0")}`}</span>
            ))}</div>
          </div>

          {(status || error) && <div className={`status-message ${error ? "error" : ""}`} role={error ? "alert" : "status"}>
            <span>{error ? "!" : "✳"}</span>{error || status}
          </div>}

          <div className="preview-footer"><span>RENDERED LOCALLY IN YOUR BROWSER</span><span>NO CLOUD UPLOADS <b>✳</b></span></div>
        </section>
      </div>

      <footer className="site-footer"><span>BRAINROT MOTION LAB · EXPERIMENT RESPONSIBLY</span><span>MADE FOR THE ATTENTION SPAN WE HAVE LEFT</span></footer>
    </main>
  );
}
