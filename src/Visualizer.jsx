import { useState, useRef, useEffect, useCallback } from "react";

// ─── Audio Analyser Engine ───────────────────────────────────────────
class AudioReactiveEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.analyserFreq = null;
    this.source = null;
    this.stream = null;
    this.freqData = null;
    this.timeData = null;
    this.energyHistory = [];
    this.beatTimes = [];
    this.lastBeatTime = 0;
    this.bpm = 0;
    this.onBeat = null;
    this.onFrame = null;
    this.running = false;
  }

  async startMic() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.source = this.ctx.createMediaStreamSource(this.stream);

    // Time domain analyser (beat detection)
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.3;
    this.source.connect(this.analyser);

    // Frequency analyser (visuals)
    this.analyserFreq = this.ctx.createAnalyser();
    this.analyserFreq.fftSize = 512;
    this.analyserFreq.smoothingTimeConstant = 0.75;
    this.source.connect(this.analyserFreq);

    this.freqData = new Uint8Array(this.analyserFreq.frequencyBinCount);
    this.timeData = new Float32Array(this.analyser.frequencyBinCount);

    this.running = true;
    this._tick();
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
  }

  _tick = () => {
    if (!this.running) return;

    this.analyser.getFloatTimeDomainData(this.timeData);
    this.analyserFreq.getByteFrequencyData(this.freqData);

    // Bass energy (beat detection)
    const bufLen = this.analyser.frequencyBinCount;
    let bassEnergy = 0;
    const bassEnd = Math.floor(bufLen * 0.15);
    for (let i = 0; i < bassEnd; i++) {
      bassEnergy += this.timeData[i] * this.timeData[i];
    }
    bassEnergy = Math.sqrt(bassEnergy / bassEnd);

    this.energyHistory.push(bassEnergy);
    if (this.energyHistory.length > 60) this.energyHistory.shift();

    const avg =
      this.energyHistory.reduce((a, b) => a + b, 0) /
      this.energyHistory.length;
    const now = performance.now();
    let isBeat = false;

    if (
      bassEnergy > avg * 1.4 &&
      now - this.lastBeatTime > 280 &&
      bassEnergy > 0.01
    ) {
      this.lastBeatTime = now;
      this.beatTimes.push(now);
      if (this.beatTimes.length > 20) this.beatTimes.shift();
      isBeat = true;

      if (this.beatTimes.length >= 4) {
        const intervals = [];
        for (let i = 1; i < this.beatTimes.length; i++) {
          intervals.push(this.beatTimes[i] - this.beatTimes[i - 1]);
        }
        intervals.sort((a, b) => a - b);
        const trimmed = intervals.slice(
          Math.floor(intervals.length * 0.15),
          Math.ceil(intervals.length * 0.85)
        );
        if (trimmed.length > 0) {
          const avgInterval =
            trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
          let rawBpm = 60000 / avgInterval;
          while (rawBpm > 200) rawBpm /= 2;
          while (rawBpm < 60) rawBpm *= 2;
          this.bpm = Math.round(rawBpm * 10) / 10;
        }
      }

      if (this.onBeat) this.onBeat(this.bpm, bassEnergy);
    }

    // Compute band energies for visuals
    const freqLen = this.freqData.length;
    const bass =
      this.freqData.slice(0, Math.floor(freqLen * 0.1)).reduce((a, b) => a + b, 0) /
      (Math.floor(freqLen * 0.1) * 255);
    const mid =
      this.freqData.slice(Math.floor(freqLen * 0.1), Math.floor(freqLen * 0.5)).reduce((a, b) => a + b, 0) /
      (Math.floor(freqLen * 0.4) * 255);
    const treble =
      this.freqData.slice(Math.floor(freqLen * 0.5)).reduce((a, b) => a + b, 0) /
      (Math.floor(freqLen * 0.5) * 255);

    if (this.onFrame) {
      this.onFrame({
        freqData: this.freqData,
        bass,
        mid,
        treble,
        bassEnergy,
        isBeat,
        bpm: this.bpm,
        time: now,
      });
    }

    requestAnimationFrame(this._tick);
  };
}

// ─── Particle class ──────────────────────────────────────────────────
class Particle {
  constructor(x, y, hue) {
    this.x = x;
    this.y = y;
    const angle = Math.random() * Math.PI * 2;
    const speed = 2 + Math.random() * 6;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed;
    this.life = 1;
    this.decay = 0.015 + Math.random() * 0.02;
    this.size = 2 + Math.random() * 4;
    this.hue = hue;
  }

  update() {
    this.x += this.vx;
    this.y += this.vy;
    this.vx *= 0.98;
    this.vy *= 0.98;
    this.life -= this.decay;
  }
}

// ─── Visualizer Component ────────────────────────────────────────────
export default function Visualizer() {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const stateRef = useRef({
    particles: [],
    hueOffset: 0,
    beatIntensity: 0,
    warpAngle: 0,
    ringPulse: 0,
    kaleidoscopeAngle: 0,
    trailAlpha: 0.12,
    beatCount: 0,
  });
  const animRef = useRef(null);

  const [listening, setListening] = useState(false);
  const [bpm, setBpm] = useState(0);
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);

  // Start mic
  const startListening = useCallback(async () => {
    try {
      setError("");
      const engine = new AudioReactiveEngine();

      engine.onBeat = (detectedBpm) => {
        setBpm(detectedBpm);
        const s = stateRef.current;
        s.beatIntensity = 1;
        s.ringPulse = 1;
        s.beatCount++;

        // Spawn particles on beat
        const canvas = canvasRef.current;
        if (canvas) {
          const cx = canvas.width / 2;
          const cy = canvas.height / 2;
          for (let i = 0; i < 20 + Math.random() * 15; i++) {
            s.particles.push(new Particle(cx, cy, s.hueOffset));
          }
        }
      };

      engine.onFrame = (data) => {
        const s = stateRef.current;
        // Advance hue
        s.hueOffset = (s.hueOffset + 0.3 + data.bass * 2) % 360;
        // Advance warp
        s.warpAngle += 0.005 + data.bass * 0.02;
        s.kaleidoscopeAngle += 0.002 + data.treble * 0.01;
        // Decay beat intensity
        s.beatIntensity *= 0.92;
        s.ringPulse *= 0.94;
        // Adjust trail based on energy
        s.trailAlpha = 0.06 + data.bass * 0.15;

        drawFrame(data, s);
      };

      await engine.startMic();
      engineRef.current = engine;
      setListening(true);
    } catch {
      setError("Mic access denied. Allow microphone permissions and try again.");
    }
  }, []);

  // Resize canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      canvas.width = canvas.parentElement.clientWidth;
      canvas.height = canvas.parentElement.clientHeight;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // Idle animation when not listening
  useEffect(() => {
    if (listening) {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let t = 0;

    const idle = () => {
      t += 0.01;
      ctx.fillStyle = `rgba(10, 10, 15, 0.08)`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const rings = 5;

      for (let r = 0; r < rings; r++) {
        const radius = 60 + r * 40 + Math.sin(t + r) * 10;
        const hue = (t * 30 + r * 50) % 360;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${hue}, 70%, 50%, ${0.15 - r * 0.02})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      animRef.current = requestAnimationFrame(idle);
    };
    idle();

    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [listening]);

  // Cleanup
  useEffect(() => {
    return () => {
      engineRef.current?.stop();
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, []);

  // ── Drawing ────────────────────────────────────────────────────────
  const drawFrame = useCallback((data, state) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const cx = W / 2;
    const cy = H / 2;

    // Fade trail
    ctx.fillStyle = `rgba(10, 10, 15, ${state.trailAlpha})`;
    ctx.fillRect(0, 0, W, H);

    // Beat flash
    if (state.beatIntensity > 0.3) {
      const flashAlpha = state.beatIntensity * 0.08;
      const flashHue = state.hueOffset;
      ctx.fillStyle = `hsla(${flashHue}, 80%, 50%, ${flashAlpha})`;
      ctx.fillRect(0, 0, W, H);
    }

    // ── Tunnel / warp rings ──
    const numRings = 15;
    for (let i = numRings; i >= 0; i--) {
      const progress = i / numRings;
      const baseRadius = 30 + progress * Math.min(W, H) * 0.55;
      const pulse = state.ringPulse * (1 - progress) * 30;
      const radius = baseRadius + pulse + data.bass * 40 * progress;
      const hue = (state.hueOffset + i * 24 + state.warpAngle * 50) % 360;
      const alpha = 0.15 + data.bass * 0.3 - progress * 0.08;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(state.warpAngle + i * 0.05);

      // Morphing shape: oscillate between circle and polygon
      const sides = 3 + Math.floor((Math.sin(state.warpAngle * 0.5 + i * 0.3) + 1) * 3);
      ctx.beginPath();
      for (let s = 0; s <= sides; s++) {
        const angle = (s / sides) * Math.PI * 2;
        const wobble = 1 + Math.sin(state.warpAngle * 2 + s + i) * 0.15 * data.mid;
        const px = Math.cos(angle) * radius * wobble;
        const py = Math.sin(angle) * radius * wobble;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = `hsla(${hue}, 80%, ${55 + data.treble * 20}%, ${Math.max(0, alpha)})`;
      ctx.lineWidth = 1.5 + data.bass * 3;
      ctx.shadowBlur = 10 + data.bass * 20;
      ctx.shadowColor = `hsla(${hue}, 90%, 60%, 0.5)`;
      ctx.stroke();
      ctx.restore();
    }

    // ── Frequency bars as radial spikes ──
    const freqLen = data.freqData.length;
    const barCount = 64;
    const step = Math.floor(freqLen / barCount);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(state.kaleidoscopeAngle);

    for (let i = 0; i < barCount; i++) {
      const val = data.freqData[i * step] / 255;
      const angle = (i / barCount) * Math.PI * 2;
      const innerR = 50 + data.bass * 30;
      const outerR = innerR + val * 150 + data.bass * 40;
      const hue = (state.hueOffset + i * (360 / barCount)) % 360;

      const x1 = Math.cos(angle) * innerR;
      const y1 = Math.sin(angle) * innerR;
      const x2 = Math.cos(angle) * outerR;
      const y2 = Math.sin(angle) * outerR;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = `hsla(${hue}, 85%, ${50 + val * 30}%, ${0.4 + val * 0.5})`;
      ctx.lineWidth = 2 + val * 3;
      ctx.shadowBlur = val * 15;
      ctx.shadowColor = `hsla(${hue}, 90%, 60%, 0.6)`;
      ctx.stroke();

      // Mirror spike
      const mirrorAngle = angle + Math.PI;
      const mx1 = Math.cos(mirrorAngle) * innerR;
      const my1 = Math.sin(mirrorAngle) * innerR;
      const mx2 = Math.cos(mirrorAngle) * outerR;
      const my2 = Math.sin(mirrorAngle) * outerR;

      ctx.beginPath();
      ctx.moveTo(mx1, my1);
      ctx.lineTo(mx2, my2);
      ctx.strokeStyle = `hsla(${(hue + 180) % 360}, 85%, ${50 + val * 30}%, ${0.2 + val * 0.3})`;
      ctx.lineWidth = 1.5 + val * 2;
      ctx.stroke();
    }
    ctx.restore();

    // ── Waveform ring ──
    const waveRadius = 120 + data.bass * 60;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    const wavePoints = 128;
    for (let i = 0; i <= wavePoints; i++) {
      const angle = (i / wavePoints) * Math.PI * 2;
      const freqIdx = Math.floor((i / wavePoints) * freqLen);
      const val = data.freqData[freqIdx] / 255;
      const r = waveRadius + val * 60;
      const px = Math.cos(angle) * r;
      const py = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = `hsla(${(state.hueOffset + 120) % 360}, 70%, 65%, 0.3)`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // ── Particles ──
    ctx.shadowBlur = 0;
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.update();
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue + p.life * 60}, 90%, 65%, ${p.life * 0.8})`;
      ctx.fill();
    }

    // Cap particles
    if (state.particles.length > 500) {
      state.particles.splice(0, state.particles.length - 500);
    }

    // ── Center glow orb ──
    const orbRadius = 20 + data.bass * 40 + state.beatIntensity * 30;
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, orbRadius);
    gradient.addColorStop(0, `hsla(${state.hueOffset}, 90%, 70%, ${0.6 + state.beatIntensity * 0.3})`);
    gradient.addColorStop(0.5, `hsla(${(state.hueOffset + 60) % 360}, 80%, 50%, 0.15)`);
    gradient.addColorStop(1, `hsla(${(state.hueOffset + 120) % 360}, 70%, 40%, 0)`);
    ctx.beginPath();
    ctx.arc(cx, cy, orbRadius, 0, Math.PI * 2);
    ctx.fillStyle = gradient;
    ctx.fill();
  }, []);

  // Toggle fullscreen
  const toggleFullscreen = useCallback(() => {
    const container = canvasRef.current?.parentElement;
    if (!container) return;
    if (!document.fullscreenElement) {
      container.requestFullscreen().then(() => setFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setFullscreen(false)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const handler = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // ── Styles ───────────────────────────────────────────────────────
  const S = {
    wrapper: {
      width: "100%",
      maxWidth: "900px",
      margin: "0 auto",
    },
    canvasContainer: {
      position: "relative",
      width: "100%",
      height: "500px",
      background: "#0a0a0f",
      borderRadius: "16px",
      overflow: "hidden",
      border: "1px solid #1e1e30",
    },
    canvas: {
      width: "100%",
      height: "100%",
      display: "block",
    },
    overlay: {
      position: "absolute",
      top: "16px",
      left: "16px",
      right: "16px",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "flex-start",
      pointerEvents: "none",
      zIndex: 10,
    },
    controls: {
      display: "flex",
      gap: "12px",
      marginTop: "16px",
      justifyContent: "center",
      flexWrap: "wrap",
    },
    btn: (color, active) => ({
      background: active ? color + "20" : "transparent",
      border: `1px solid ${active ? color : "#2a2a40"}`,
      color: active ? color : "#888",
      borderRadius: "8px",
      padding: "10px 20px",
      fontSize: "12px",
      fontFamily: "'JetBrains Mono', 'SF Mono', 'Fira Code', monospace",
      letterSpacing: "1px",
      cursor: "pointer",
      transition: "all 0.2s",
      textTransform: "uppercase",
      pointerEvents: "auto",
    }),
    badge: {
      background: "#1e1e35",
      border: "1px solid #2a2a50",
      borderRadius: "8px",
      padding: "6px 12px",
      fontSize: "11px",
      color: "#bf5af2",
      fontFamily: "'JetBrains Mono', monospace",
      letterSpacing: "1px",
      pointerEvents: "auto",
    },
    hint: {
      marginTop: "16px",
      fontSize: "10px",
      color: "#444",
      letterSpacing: "1px",
      lineHeight: 1.8,
      textAlign: "center",
    },
    error: {
      background: "#ff2d5515",
      border: "1px solid #ff2d5540",
      borderRadius: "8px",
      padding: "10px 14px",
      color: "#ff6b8a",
      fontSize: "12px",
      marginBottom: "16px",
      textAlign: "center",
    },
  };

  return (
    <div style={S.wrapper}>
      {error && <div style={S.error}>{error}</div>}

      <div style={S.canvasContainer}>
        <canvas ref={canvasRef} style={S.canvas} />

        <div style={S.overlay}>
          {listening && bpm > 0 && (
            <div style={S.badge}>{bpm} BPM</div>
          )}
          {!listening && <div />}
          {listening && (
            <div style={S.badge}>
              <span style={{ color: "#ff2d55" }}>●</span> LIVE
            </div>
          )}
        </div>

        {!listening && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 5,
            }}
          >
            <button
              style={{
                background: "linear-gradient(135deg, #ff2d55, #bf5af2)",
                border: "none",
                color: "#fff",
                borderRadius: "50%",
                width: "80px",
                height: "80px",
                fontSize: "28px",
                cursor: "pointer",
                boxShadow: "0 4px 40px #bf5af240",
                transition: "transform 0.2s",
                fontFamily: "inherit",
              }}
              onClick={startListening}
            >
              ◉
            </button>
            <div
              style={{
                marginTop: "16px",
                fontSize: "11px",
                color: "#666",
                letterSpacing: "2px",
                textTransform: "uppercase",
              }}
            >
              Tap to start mic
            </div>
          </div>
        )}
      </div>

      <div style={S.controls}>
        {listening && (
          <button
            style={S.btn("#ff2d55", false)}
            onClick={() => {
              engineRef.current?.stop();
              setListening(false);
              setBpm(0);
            }}
          >
            Stop
          </button>
        )}
        <button
          style={S.btn("#5e5ce6", fullscreen)}
          onClick={toggleFullscreen}
        >
          {fullscreen ? "Exit Fullscreen" : "Fullscreen"}
        </button>
      </div>

      <div style={S.hint}>
        <strong style={{ color: "#666" }}>How it works:</strong> Microphone
        input is analyzed for bass energy and frequency content. Visuals react
        in real time — tunnel shapes warp, radial spikes follow the spectrum,
        and particle bursts fire on every beat. Go fullscreen for maximum
        effect.
      </div>
    </div>
  );
}
