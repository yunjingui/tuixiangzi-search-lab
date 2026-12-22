/** 轻快的合成音效（WebAudio，无需音频文件）。默认开启，可在顶栏静音。 */
type Sfx = "step" | "push" | "rewind" | "dead" | "ripple" | "card" | "pop" | "good" | "soft" | "win" | "achieve" | "click" | "bump";

let ctx: AudioContext | null = null;
let muted = localStorage.getItem("sokoban-quest-muted") === "1";

export function isMuted(): boolean { return muted; }
export function setMuted(value: boolean): void {
  muted = value;
  localStorage.setItem("sokoban-quest-muted", value ? "1" : "0");
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", gain = 0.06, slideTo?: number): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + start + dur);
  g.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(ctx.currentTime + start);
  osc.stop(ctx.currentTime + start + dur + 0.02);
}

export function sfx(kind: Sfx): void {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    return;
  }
  switch (kind) {
    case "step": tone(520, 0, 0.05, "triangle", 0.03); break;
    case "click": tone(700, 0, 0.04, "triangle", 0.03); break;
    case "bump": tone(140, 0, 0.09, "square", 0.025); break;
    case "push": tone(220, 0, 0.09, "square", 0.03); tone(330, 0.04, 0.06, "triangle", 0.03); break;
    case "rewind": tone(900, 0, 0.22, "sine", 0.05, 300); break;
    case "dead": tone(330, 0, 0.18, "sine", 0.05, 180); tone(247, 0.16, 0.25, "sine", 0.04, 160); break;
    case "ripple": tone(392, 0, 0.3, "sine", 0.05, 784); break;
    case "card": tone(660, 0, 0.06, "triangle", 0.04); tone(880, 0.05, 0.06, "triangle", 0.03); break;
    case "pop": tone(880, 0, 0.06, "triangle", 0.04); tone(587, 0.05, 0.08, "triangle", 0.03); break;
    case "good": tone(523, 0, 0.1, "triangle", 0.05); tone(784, 0.08, 0.16, "triangle", 0.05); break;
    case "soft": tone(392, 0, 0.12, "sine", 0.04); break;
    case "win": [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.22, "triangle", 0.05)); break;
    case "achieve": [784, 988, 1175].forEach((f, i) => tone(f, i * 0.07, 0.2, "sine", 0.05)); break;
  }
}
