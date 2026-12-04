export const DEFAULT_DURATION = 18;

const COLORS = new Set([
  "text", "emoji", "circle", "rect", "star", "triangle", "line",
]);
const EFFECTS = new Set(["none", "pop", "shake", "float", "spin", "glitch"]);
const HEX_COLOR = /^#[\da-f]{6}$/i;

function boundedNumber(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function safeColor(value, fallback) {
  return typeof value === "string" && HEX_COLOR.test(value) ? value : fallback;
}

export function parseStoryboard(responseText, duration = DEFAULT_DURATION) {
  let data;
  try {
    data = typeof responseText === "string" ? JSON.parse(responseText) : responseText;
  } catch {
    throw new Error("The model response was not valid JSON. Try generating again.");
  }
  if (!data || typeof data !== "object" || typeof data.title !== "string"
      || !Array.isArray(data.scenes) || data.scenes.length === 0 || data.scenes.length > 16) {
    throw new Error("The model response needs a title and between 1 and 16 scenes.");
  }

  const safeDuration = boundedNumber(duration, DEFAULT_DURATION, 1, 600);
  const scenes = data.scenes.map((scene, index) => {
    if (!scene || typeof scene !== "object" || !Array.isArray(scene.elements)
        || scene.elements.length > 24) {
      throw new Error(`Scene ${index + 1} has an invalid element list.`);
    }
    const start = boundedNumber(scene.start, (index / data.scenes.length) * safeDuration, 0, safeDuration);
    const end = boundedNumber(scene.end, ((index + 1) / data.scenes.length) * safeDuration, 0, safeDuration);
    if (end <= start) throw new Error(`Scene ${index + 1} has an invalid time range.`);
    const elements = scene.elements.map((element, elementIndex) => {
      if (!element || !COLORS.has(element.type)) {
        throw new Error(`Scene ${index + 1}, element ${elementIndex + 1} has an unsupported type.`);
      }
      if (["text", "emoji"].includes(element.type)
          && (typeof element.text !== "string" || element.text.length > 180)) {
        throw new Error(`Scene ${index + 1}, element ${elementIndex + 1} needs short text.`);
      }
      return {
        type: element.type,
        text: typeof element.text === "string" ? element.text.slice(0, 180) : "",
        x: boundedNumber(element.x, 50, 0, 100),
        y: boundedNumber(element.y, 52, 0, 100),
        size: boundedNumber(element.size, element.type === "emoji" ? 100 : 48, 12, 180),
        color: safeColor(element.color, "#ffffff"),
        rotation: boundedNumber(element.rotation, 0, -360, 360),
        effect: EFFECTS.has(element.effect) ? element.effect : "none",
      };
    });
    return {
      start,
      end,
      background: safeColor(scene.background, index % 2 ? "#271244" : "#101525"),
      caption: typeof scene.caption === "string" ? scene.caption.slice(0, 120) : "",
      elements,
    };
  }).sort((a, b) => a.start - b.start);

  return {
    title: data.title.trim().slice(0, 100) || "Untitled animation",
    scenes,
    duration: Math.max(safeDuration, ...scenes.map((scene) => scene.end)),
  };
}

export async function analyzeAudio(file) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return { beats: [], duration: 0 };
  const context = new AudioContextClass();
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    const sampleRate = audio.sampleRate;
    const binSize = Math.max(1, Math.floor(sampleRate * 0.1));
    const channel = audio.getChannelData(0);
    const energies = [];
    for (let start = 0; start < channel.length; start += binSize) {
      const end = Math.min(start + binSize, channel.length);
      let sum = 0;
      for (let i = start; i < end; i += 8) sum += channel[i] * channel[i];
      energies.push(Math.sqrt(sum / Math.max(1, Math.ceil((end - start) / 8))));
    }
    const average = energies.reduce((sum, value) => sum + value, 0) / Math.max(1, energies.length);
    const threshold = average * 1.35;
    const beats = [];
    for (let i = 1; i < energies.length - 1; i += 1) {
      if (energies[i] > threshold && energies[i] >= energies[i - 1] && energies[i] > energies[i + 1]) {
        const time = i * 0.1;
        if (time - (beats.at(-1) ?? -1) >= 0.24) beats.push(Number(time.toFixed(2)));
      }
    }
    return { beats: beats.slice(0, 80), duration: audio.duration };
  } finally {
    await context.close();
  }
}

function drawStar(ctx, x, y, radius) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? radius : radius * 0.44;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawBackground(ctx, scene, time) {
  const gradient = ctx.createLinearGradient(0, 0, 1280, 720);
  gradient.addColorStop(0, scene.background);
  gradient.addColorStop(1, "#080910");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1280, 720);

  const glow = ctx.createRadialGradient(
    640 + Math.sin(time * 1.3) * 280, 350, 8,
    640, 350, 620,
  );
  glow.addColorStop(0, "rgba(255, 44, 168, .18)");
  glow.addColorStop(1, "rgba(5, 6, 12, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1280, 720);

  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.strokeStyle = "#b9d5ff";
  ctx.lineWidth = 1;
  const drift = (time * 24) % 80;
  for (let x = -80 + drift; x < 1360; x += 80) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 720);
    ctx.stroke();
  }
  for (let y = 0; y < 800; y += 80) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1280, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLabel(ctx, text, x, y, size, color, time, effect) {
  let scale = 1;
  let dx = 0;
  let dy = 0;
  if (effect === "pop") scale = 1 + 0.1 * Math.max(0, Math.sin(time * 7));
  if (effect === "shake") {
    dx = Math.sin(time * 38) * 9;
    dy = Math.cos(time * 34) * 6;
  }
  if (effect === "float") dy = Math.sin(time * 2.8) * 22;
  if (effect === "spin") scale = 1 + 0.05 * Math.sin(time * 3);

  ctx.save();
  ctx.translate(x + dx, y + dy);
  ctx.rotate((effect === "spin" ? Math.sin(time * 2.4) * 0.12 : 0));
  ctx.scale(scale, scale);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `1000 ${size}px system-ui, "Arial Black", sans-serif`;
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(5, size * 0.1);
  ctx.strokeStyle = "#08070c";
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.2;
  if (effect === "glitch") {
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = "#ff42c8";
    ctx.fillText(text, -5, 2, 620);
    ctx.fillStyle = "#35f1ff";
    ctx.fillText(text, 5, -2, 620);
    ctx.globalAlpha = 1;
  }
  ctx.strokeText(text, 0, 0, 620);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0, 620);
  ctx.restore();
}

export function renderFrame(canvas, storyboard, time) {
  if (!canvas || !storyboard?.scenes?.length) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const duration = Math.max(0.1, storyboard.duration);
  const currentTime = ((Math.max(0, time) % duration) + duration) % duration;
  const scene = storyboard.scenes.find(
    (item) => currentTime >= item.start && currentTime < item.end,
  ) || storyboard.scenes.at(-1);
  const sceneTime = currentTime - scene.start;
  drawBackground(ctx, scene, currentTime);

  ctx.save();
  ctx.textAlign = "left";
  ctx.font = '800 18px system-ui, sans-serif';
  ctx.fillStyle = "rgba(255,255,255,.78)";
  ctx.fillText("BRAINROT MOTION LAB  /  LOCAL RENDER", 48, 48);
  ctx.restore();

  for (const element of scene.elements) {
    const x = (element.x / 100) * 1280;
    const y = (element.y / 100) * 720;
    const size = element.size;
    if (element.type === "text" || element.type === "emoji") {
      drawLabel(ctx, element.text, x, y, size, element.color, sceneTime, element.effect);
      continue;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((element.rotation * Math.PI) / 180);
    const pulse = element.effect === "pop" ? 1 + 0.1 * Math.sin(sceneTime * 7) : 1;
    ctx.scale(pulse, pulse);
    ctx.fillStyle = element.color;
    ctx.strokeStyle = "#08070c";
    ctx.lineWidth = 8;
    ctx.shadowColor = element.color;
    ctx.shadowBlur = 24;
    if (element.type === "circle") {
      ctx.beginPath();
      ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (element.type === "rect") {
      ctx.beginPath();
      ctx.roundRect(-size / 2, -size / 2, size, size, 14);
      ctx.fill();
      ctx.stroke();
    } else if (element.type === "star") {
      drawStar(ctx, 0, 0, size / 2);
      ctx.stroke();
    } else if (element.type === "triangle") {
      ctx.beginPath();
      ctx.moveTo(0, -size / 2);
      ctx.lineTo(size / 2, size / 2);
      ctx.lineTo(-size / 2, size / 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (element.type === "line") {
      ctx.beginPath();
      ctx.moveTo(-size / 2, 0);
      ctx.lineTo(size / 2, 0);
      ctx.strokeStyle = element.color;
      ctx.lineWidth = 12;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (scene.caption) {
    ctx.save();
    ctx.fillStyle = "rgba(6,7,12,.76)";
    ctx.strokeStyle = "rgba(255,255,255,.2)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(50, 615, 1180, 62, 18);
    ctx.fill();
    ctx.stroke();
    ctx.font = '900 25px system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "#ff3bcb";
    ctx.shadowBlur = 16;
    ctx.fillText(scene.caption, 640, 646, 1100);
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,.22)";
  ctx.fillRect(0, 710, 1280, 10);
  ctx.fillStyle = "#ff38cb";
  ctx.fillRect(0, 710, (currentTime / duration) * 1280, 10);
  ctx.restore();
}
