import { useState, useRef, useCallback, useEffect } from "react";

// ─── Beat Detection Engine ───────────────────────────────────────────
class BeatDetector {
  constructor(audioContext, sourceNode, label = "source") {
    this.ctx = audioContext;
    this.label = label;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.3;
    sourceNode.connect(this.analyser);

    this.bufLen = this.analyser.frequencyBinCount;
    this.dataArray = new Float32Array(this.bufLen);
    this.energyHistory = [];
    this.beatTimes = [];
    this.bpm = 0;
    this.lastBeatTime = 0;
    this.threshold = 1.4;
    this.cooldownMs = 280;
    this.onBeat = null;
    this.running = false;
  }

  start() {
    this.running = true;
    this._tick();
  }

  stop() {
    this.running = false;
  }

  _tick = () => {
    if (!this.running) return;
    this.analyser.getFloatTimeDomainData(this.dataArray);

    // RMS energy in low-frequency band (bass detection)
    let energy = 0;
    const bassEnd = Math.floor(this.bufLen * 0.15);
    for (let i = 0; i < bassEnd; i++) {
      energy += this.dataArray[i] * this.dataArray[i];
    }
    energy = Math.sqrt(energy / bassEnd);

    this.energyHistory.push(energy);
    if (this.energyHistory.length > 60) this.energyHistory.shift();

    // Compare current energy to recent average
    const avg =
      this.energyHistory.reduce((a, b) => a + b, 0) /
      this.energyHistory.length;
    const now = performance.now();

    if (
      energy > avg * this.threshold &&
      now - this.lastBeatTime > this.cooldownMs &&
      energy > 0.01
    ) {
      this.lastBeatTime = now;
      this.beatTimes.push(now);

      // Keep last 20 beats for BPM calculation
      if (this.beatTimes.length > 20) this.beatTimes.shift();

      if (this.beatTimes.length >= 4) {
        const intervals = [];
        for (let i = 1; i < this.beatTimes.length; i++) {
          intervals.push(this.beatTimes[i] - this.beatTimes[i - 1]);
        }
        // Filter outliers
        intervals.sort((a, b) => a - b);
        const trimmed = intervals.slice(
          Math.floor(intervals.length * 0.15),
          Math.ceil(intervals.length * 0.85)
        );
        if (trimmed.length > 0) {
          const avgInterval =
            trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
          let rawBpm = 60000 / avgInterval;
          // Normalize BPM to 60-200 range
          while (rawBpm > 200) rawBpm /= 2;
          while (rawBpm < 60) rawBpm *= 2;
          this.bpm = Math.round(rawBpm * 10) / 10;
        }
      }

      if (this.onBeat) this.onBeat(this.bpm, energy);
    }

    requestAnimationFrame(this._tick);
  };
}

// ─── Tap Tempo helper ────────────────────────────────────────────────
function useTapTempo() {
  const taps = useRef([]);
  const tap = useCallback(() => {
    const now = performance.now();
    taps.current.push(now);
    if (taps.current.length > 8) taps.current.shift();
    // Reset if gap > 3s
    if (taps.current.length >= 2) {
      const last = taps.current[taps.current.length - 1];
      const prev = taps.current[taps.current.length - 2];
      if (last - prev > 3000) {
        taps.current = [now];
        return 0;
      }
    }
    if (taps.current.length < 3) return 0;
    const intervals = [];
    for (let i = 1; i < taps.current.length; i++) {
      intervals.push(taps.current[i] - taps.current[i - 1]);
    }
    const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    return Math.round((60000 / avg) * 10) / 10;
  }, []);
  return tap;
}

// ─── Main Component ──────────────────────────────────────────────────
export default function BeatSync() {
  // State
  const [audioMode, setAudioMode] = useState("mic"); // mic | file
  const [audioBpm, setAudioBpm] = useState(0);
  const [videoBpm, setVideoBpm] = useState(0);
  const [manualAudioBpm, setManualAudioBpm] = useState("");
  const [manualVideoBpm, setManualVideoBpm] = useState("");
  const [useManualAudio, setUseManualAudio] = useState(false);
  const [useManualVideo, setUseManualVideo] = useState(false);
  const [synced, setSynced] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [audioFlash, setAudioFlash] = useState(false);
  const [videoFlash, setVideoFlash] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [audioActive, setAudioActive] = useState(false);
  const [videoFile, setVideoFile] = useState(null);
  const [audioFile, setAudioFile] = useState(null);
  const [videoMuted, setVideoMuted] = useState(true);
  const [error, setError] = useState("");

  // Refs
  const videoRef = useRef(null);
  const audioCtxRef = useRef(null);
  const audioDetectorRef = useRef(null);
  const videoDetectorRef = useRef(null);
  const micStreamRef = useRef(null);
  const audioElRef = useRef(null);

  const tapTempo = useTapTempo();

  // Effective BPMs
  const effectiveAudioBpm = useManualAudio
    ? parseFloat(manualAudioBpm) || 0
    : audioBpm;
  const effectiveVideoBpm = useManualVideo
    ? parseFloat(manualVideoBpm) || 0
    : videoBpm;

  // ── Audio Source Setup ───────────────────────────────────────────
  const startMic = useCallback(async () => {
    try {
      setError("");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const detector = new BeatDetector(ctx, source, "audio");
      detector.onBeat = (bpm) => {
        setAudioBpm(bpm);
        setAudioFlash(true);
        setTimeout(() => setAudioFlash(false), 120);
      };
      detector.start();
      audioDetectorRef.current = detector;
      setAudioActive(true);
    } catch (e) {
      setError("Mic access denied. Check permissions or use an audio file.");
    }
  }, []);

  const startAudioFile = useCallback(
    (file) => {
      try {
        setError("");
        const ctx =
          audioCtxRef.current ||
          new (window.AudioContext || window.webkitAudioContext)();
        audioCtxRef.current = ctx;

        // Create hidden audio element
        if (audioElRef.current) {
          audioElRef.current.pause();
          audioElRef.current.remove();
        }
        const audioEl = new Audio();
        audioEl.crossOrigin = "anonymous";
        audioEl.src = URL.createObjectURL(file);
        audioEl.loop = true;
        audioElRef.current = audioEl;

        const source = ctx.createMediaElementSource(audioEl);
        source.connect(ctx.destination);

        const detector = new BeatDetector(ctx, source, "audio-file");
        detector.onBeat = (bpm) => {
          setAudioBpm(bpm);
          setAudioFlash(true);
          setTimeout(() => setAudioFlash(false), 120);
        };
        detector.start();
        audioDetectorRef.current = detector;
        audioEl.play();
        setAudioActive(true);
      } catch (e) {
        setError("Could not load audio file: " + e.message);
      }
    },
    []
  );

  // ── Video Setup ──────────────────────────────────────────────────
  const setupVideoDetection = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.src) return;

    try {
      const ctx =
        audioCtxRef.current ||
        new (window.AudioContext || window.webkitAudioContext)();
      audioCtxRef.current = ctx;

      // Extract audio from video for beat detection
      const source = ctx.createMediaElementSource(video);
      // Create a gain node so we can mute video audio independently
      const gainNode = ctx.createGain();
      gainNode.gain.value = videoMuted ? 0 : 0.5;
      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      const detector = new BeatDetector(ctx, source, "video");
      detector.onBeat = (bpm) => {
        setVideoBpm(bpm);
        setVideoFlash(true);
        setTimeout(() => setVideoFlash(false), 120);
      };
      detector.start();
      videoDetectorRef.current = detector;
    } catch (e) {
      // Video audio extraction may fail due to CORS
      console.log("Video audio extraction note:", e.message);
    }
  }, [videoMuted]);

  // ── Sync Logic ───────────────────────────────────────────────────
  useEffect(() => {
    if (!synced || !videoRef.current) return;

    const aBpm = effectiveAudioBpm;
    const vBpm = effectiveVideoBpm;

    if (aBpm > 0 && vBpm > 0) {
      let rate = aBpm / vBpm;
      // Clamp to reasonable playback range
      if (rate < 0.25) rate = 0.25;
      if (rate > 4) rate = 4;
      // Smooth rate changes
      const current = videoRef.current.playbackRate;
      const smoothed = current + (rate - current) * 0.3;
      videoRef.current.playbackRate = smoothed;
      setPlaybackRate(Math.round(smoothed * 1000) / 1000);
    }
  }, [synced, effectiveAudioBpm, effectiveVideoBpm]);

  // Periodic sync update
  useEffect(() => {
    if (!synced) return;
    const interval = setInterval(() => {
      const aBpm = effectiveAudioBpm;
      const vBpm = effectiveVideoBpm;
      if (aBpm > 0 && vBpm > 0 && videoRef.current) {
        let rate = aBpm / vBpm;
        if (rate < 0.25) rate = 0.25;
        if (rate > 4) rate = 4;
        videoRef.current.playbackRate = rate;
        setPlaybackRate(Math.round(rate * 1000) / 1000);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [synced, effectiveAudioBpm, effectiveVideoBpm]);

  // ── Cleanup ──────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      audioDetectorRef.current?.stop();
      videoDetectorRef.current?.stop();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioElRef.current?.pause();
    };
  }, []);

  // ── Tap Tempo Handler ────────────────────────────────────────────
  const handleTapAudio = () => {
    const bpm = tapTempo();
    if (bpm > 0) {
      setManualAudioBpm(String(bpm));
      setUseManualAudio(true);
    }
  };

  // ── Styles ───────────────────────────────────────────────────────
  const S = {
    app: {
      minHeight: "100vh",
      background: "#0a0a0f",
      color: "#e0e0e8",
      fontFamily: "'JetBrains Mono', 'SF Mono', 'Fira Code', monospace",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      padding: "20px 16px",
      boxSizing: "border-box",
    },
    title: {
      fontSize: "28px",
      fontWeight: 800,
      letterSpacing: "6px",
      textTransform: "uppercase",
      background: "linear-gradient(135deg, #ff2d55, #bf5af2, #5e5ce6)",
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
      marginBottom: "4px",
    },
    subtitle: {
      fontSize: "11px",
      letterSpacing: "4px",
      color: "#666",
      textTransform: "uppercase",
      marginBottom: "28px",
    },
    grid: {
      display: "grid",
      gridTemplateColumns: "1fr 1fr",
      gap: "16px",
      width: "100%",
      maxWidth: "900px",
      marginBottom: "20px",
    },
    panel: {
      background: "linear-gradient(165deg, #141420 0%, #0d0d15 100%)",
      border: "1px solid #1e1e30",
      borderRadius: "16px",
      padding: "20px",
      position: "relative",
      overflow: "hidden",
    },
    panelGlow: (color, active) => ({
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: "2px",
      background: active
        ? `linear-gradient(90deg, transparent, ${color}, transparent)`
        : "transparent",
      transition: "all 0.3s",
    }),
    label: {
      fontSize: "10px",
      letterSpacing: "3px",
      color: "#555",
      textTransform: "uppercase",
      marginBottom: "12px",
      display: "block",
    },
    bpmDisplay: (flash, color) => ({
      fontSize: "48px",
      fontWeight: 800,
      textAlign: "center",
      color: flash ? color : "#e0e0e8",
      textShadow: flash ? `0 0 30px ${color}60` : "none",
      transition: "all 0.1s",
      lineHeight: 1,
      margin: "12px 0 4px",
    }),
    bpmUnit: {
      fontSize: "10px",
      letterSpacing: "4px",
      color: "#444",
      textAlign: "center",
      textTransform: "uppercase",
    },
    btn: (color, active) => ({
      background: active ? color + "20" : "transparent",
      border: `1px solid ${active ? color : "#2a2a40"}`,
      color: active ? color : "#888",
      borderRadius: "8px",
      padding: "10px 16px",
      fontSize: "12px",
      fontFamily: "inherit",
      letterSpacing: "1px",
      cursor: "pointer",
      transition: "all 0.2s",
      textTransform: "uppercase",
      width: "100%",
    }),
    btnSmall: (color) => ({
      background: "transparent",
      border: `1px solid #2a2a40`,
      color: "#888",
      borderRadius: "6px",
      padding: "6px 12px",
      fontSize: "10px",
      fontFamily: "inherit",
      letterSpacing: "1px",
      cursor: "pointer",
      textTransform: "uppercase",
    }),
    input: {
      background: "#0a0a12",
      border: "1px solid #1e1e30",
      borderRadius: "8px",
      padding: "8px 12px",
      color: "#e0e0e8",
      fontSize: "14px",
      fontFamily: "inherit",
      width: "100%",
      boxSizing: "border-box",
      outline: "none",
    },
    fileInput: {
      display: "none",
    },
    fileLabel: {
      display: "block",
      background: "#0a0a12",
      border: "1px dashed #2a2a40",
      borderRadius: "8px",
      padding: "16px",
      textAlign: "center",
      cursor: "pointer",
      fontSize: "12px",
      color: "#666",
      transition: "all 0.2s",
    },
    video: {
      width: "100%",
      borderRadius: "10px",
      background: "#000",
      maxHeight: "300px",
      objectFit: "contain",
    },
    syncPanel: {
      background: "linear-gradient(165deg, #141420 0%, #0d0d15 100%)",
      border: "1px solid #1e1e30",
      borderRadius: "16px",
      padding: "24px",
      width: "100%",
      maxWidth: "900px",
      textAlign: "center",
    },
    syncBtn: (active) => ({
      background: active
        ? "linear-gradient(135deg, #ff2d55, #bf5af2)"
        : "transparent",
      border: active ? "none" : "2px solid #bf5af2",
      color: active ? "#fff" : "#bf5af2",
      borderRadius: "12px",
      padding: "14px 40px",
      fontSize: "14px",
      fontWeight: 700,
      fontFamily: "inherit",
      letterSpacing: "3px",
      cursor: "pointer",
      textTransform: "uppercase",
      transition: "all 0.3s",
      boxShadow: active ? "0 4px 30px #bf5af240" : "none",
    }),
    rateDisplay: {
      fontSize: "13px",
      color: "#bf5af2",
      marginTop: "12px",
      letterSpacing: "1px",
    },
    beatDot: (flash, color) => ({
      width: "8px",
      height: "8px",
      borderRadius: "50%",
      background: flash ? color : "#2a2a40",
      boxShadow: flash ? `0 0 12px ${color}` : "none",
      display: "inline-block",
      transition: "all 0.08s",
      marginLeft: "8px",
    }),
    toggleRow: {
      display: "flex",
      gap: "8px",
      marginBottom: "10px",
    },
    modeBtn: (active) => ({
      flex: 1,
      background: active ? "#1e1e35" : "transparent",
      border: `1px solid ${active ? "#5e5ce6" : "#1e1e30"}`,
      color: active ? "#5e5ce6" : "#555",
      borderRadius: "6px",
      padding: "6px",
      fontSize: "10px",
      fontFamily: "inherit",
      letterSpacing: "1px",
      cursor: "pointer",
      textTransform: "uppercase",
    }),
    error: {
      background: "#ff2d5515",
      border: "1px solid #ff2d5540",
      borderRadius: "8px",
      padding: "10px 14px",
      color: "#ff6b8a",
      fontSize: "12px",
      marginBottom: "16px",
      maxWidth: "900px",
      width: "100%",
      textAlign: "center",
    },
    checkbox: {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      fontSize: "10px",
      color: "#666",
      textTransform: "uppercase",
      letterSpacing: "1px",
      cursor: "pointer",
      marginTop: "8px",
    },
    fullWidth: {
      gridColumn: "1 / -1",
    },
  };

  return (
    <div style={S.app}>
      <div style={S.title}>BEAT SYNC</div>
      <div style={S.subtitle}>Video × Audio Tempo Lock</div>

      {error && <div style={S.error}>{error}</div>}

      <div style={S.grid}>
        {/* ── AUDIO SOURCE PANEL ── */}
        <div style={S.panel}>
          <div style={S.panelGlow("#ff2d55", audioActive)} />
          <span style={S.label}>
            Audio Source
            <span style={S.beatDot(audioFlash, "#ff2d55")} />
          </span>

          <div style={S.toggleRow}>
            <button
              style={S.modeBtn(audioMode === "mic")}
              onClick={() => setAudioMode("mic")}
            >
              ◉ Mic / Line In
            </button>
            <button
              style={S.modeBtn(audioMode === "file")}
              onClick={() => setAudioMode("file")}
            >
              ♫ Audio File
            </button>
          </div>

          {audioMode === "mic" ? (
            <button
              style={S.btn("#ff2d55", audioActive)}
              onClick={startMic}
              disabled={audioActive}
            >
              {audioActive ? "● Listening…" : "Start Mic Input"}
            </button>
          ) : (
            <>
              <label style={S.fileLabel}>
                {audioFile ? `♫ ${audioFile.name}` : "Drop or tap to load audio"}
                <input
                  type="file"
                  accept="audio/*"
                  style={S.fileInput}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setAudioFile(f);
                      startAudioFile(f);
                    }
                  }}
                />
              </label>
            </>
          )}

          <div style={S.bpmDisplay(audioFlash, "#ff2d55")}>
            {effectiveAudioBpm > 0 ? effectiveAudioBpm : "—"}
          </div>
          <div style={S.bpmUnit}>Beats Per Minute</div>

          <label style={S.checkbox}>
            <input
              type="checkbox"
              checked={useManualAudio}
              onChange={(e) => setUseManualAudio(e.target.checked)}
            />
            Manual BPM Override
          </label>

          {useManualAudio && (
            <div style={{ display: "flex", gap: "6px", marginTop: "8px" }}>
              <input
                type="number"
                placeholder="e.g. 128"
                value={manualAudioBpm}
                onChange={(e) => setManualAudioBpm(e.target.value)}
                style={{ ...S.input, flex: 1 }}
              />
              <button style={S.btnSmall("#ff2d55")} onClick={handleTapAudio}>
                TAP
              </button>
            </div>
          )}
        </div>

        {/* ── VIDEO SOURCE PANEL ── */}
        <div style={S.panel}>
          <div style={S.panelGlow("#5e5ce6", videoLoaded)} />
          <span style={S.label}>
            Video Source
            <span style={S.beatDot(videoFlash, "#5e5ce6")} />
          </span>

          <label style={S.fileLabel}>
            {videoFile ? `▶ ${videoFile.name}` : "Drop or tap to load video"}
            <input
              type="file"
              accept="video/*"
              style={S.fileInput}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setVideoFile(f);
                  setVideoLoaded(true);
                  const url = URL.createObjectURL(f);
                  if (videoRef.current) {
                    videoRef.current.src = url;
                    videoRef.current.load();
                    videoRef.current.play().then(() => {
                      setupVideoDetection();
                    }).catch(() => {});
                  }
                }
              }}
            />
          </label>

          <div style={S.bpmDisplay(videoFlash, "#5e5ce6")}>
            {effectiveVideoBpm > 0 ? effectiveVideoBpm : "—"}
          </div>
          <div style={S.bpmUnit}>Beats Per Minute</div>

          <label style={S.checkbox}>
            <input
              type="checkbox"
              checked={useManualVideo}
              onChange={(e) => setUseManualVideo(e.target.checked)}
            />
            Manual BPM Override
          </label>

          {useManualVideo && (
            <div style={{ marginTop: "8px" }}>
              <input
                type="number"
                placeholder="e.g. 120"
                value={manualVideoBpm}
                onChange={(e) => setManualVideoBpm(e.target.value)}
                style={S.input}
              />
            </div>
          )}
        </div>

        {/* ── VIDEO PLAYER (full width) ── */}
        <div style={{ ...S.panel, ...S.fullWidth }}>
          <div style={S.panelGlow("#bf5af2", synced)} />
          <span style={S.label}>Video Output</span>
          <video
            ref={videoRef}
            style={S.video}
            loop
            playsInline
            muted={videoMuted}
            onClick={() => {
              if (videoRef.current?.paused) videoRef.current.play();
              else videoRef.current?.pause();
            }}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginTop: "10px",
            }}
          >
            <button
              style={S.btnSmall("#5e5ce6")}
              onClick={() => {
                setVideoMuted(!videoMuted);
                if (videoRef.current) videoRef.current.muted = !videoMuted;
              }}
            >
              {videoMuted ? "Unmute Video" : "Mute Video"}
            </button>
            <span style={{ fontSize: "11px", color: "#555" }}>
              Tap video to play/pause
            </span>
          </div>
        </div>
      </div>

      {/* ── SYNC CONTROL ── */}
      <div style={S.syncPanel}>
        <button
          style={S.syncBtn(synced)}
          onClick={() => {
            if (!synced && effectiveAudioBpm > 0 && effectiveVideoBpm > 0) {
              setSynced(true);
            } else if (synced) {
              setSynced(false);
              if (videoRef.current) videoRef.current.playbackRate = 1;
              setPlaybackRate(1);
            } else {
              setError(
                "Need BPM values for both audio and video before syncing. Use auto-detect or set manually."
              );
            }
          }}
        >
          {synced ? "● Synced — Tap to Unlock" : "Lock Sync"}
        </button>

        {synced && (
          <div style={S.rateDisplay}>
            Playback Rate: {playbackRate}× &nbsp;|&nbsp; {effectiveAudioBpm} →{" "}
            {effectiveVideoBpm} BPM
          </div>
        )}

        <div
          style={{
            marginTop: "16px",
            fontSize: "10px",
            color: "#444",
            letterSpacing: "1px",
            lineHeight: 1.8,
          }}
        >
          <strong style={{ color: "#666" }}>How it works:</strong> Load a video
          and audio source. BeatSync detects the tempo of each using bass
          energy analysis, then adjusts the video playback speed so the beats
          stay aligned. Use manual BPM or tap tempo if auto-detection needs
          help.
        </div>
      </div>
    </div>
  );
}
