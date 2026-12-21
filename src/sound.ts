import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./types";
import type { AppConfig, MouseButton, SoundClip, SoundConfig } from "./types";

interface SoundAudio {
  name: string;
  mime: string;
  data: string;
}

interface PendingClick {
  at: number;
  timer: number;
}

const MAX_ACTIVE_SOUNDS = 24;
const MAX_MOUSE_CLIP_SECONDS = 5;
const MAX_KEYBOARD_CLIP_SECONDS = 3;

export class SoundEngine {
  private context?: AudioContext;
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private active = new Set<AudioBufferSourceNode>();
  private config?: AppConfig;
  private pending?: PendingClick;
  private generation = 0;

  setConfig(config: AppConfig): void {
    this.config = config;
    if (!config.masterEnabled || (!config.sound.enabled && !config.sound.keyboard.enabled)) this.stop();
  }

  async durationMs(rootDirectory: string, file: string): Promise<number> {
    const buffer = await this.loadBuffer(rootDirectory, file);
    return Math.round(buffer.duration * 1000);
  }

  async preview(config: SoundConfig, clip: SoundClip): Promise<void> {
    if (!clip.file) throw new Error("请先选择声音文件");
    await this.play(config, clip);
  }

  async previewKeyboard(config: SoundConfig, clip: SoundClip): Promise<void> {
    if (!clip.file) throw new Error("请先选择声音文件");
    await this.play(config, clip, undefined, MAX_KEYBOARD_CLIP_SECONDS, config.keyboard.volume);
  }

  key(code: string): void {
    const config = this.config;
    if (!config?.masterEnabled || !config.sound.keyboard.enabled) return;
    const keyboard = config.sound.keyboard;
    const scheme = keyboard.schemes.find((item) => item.id === keyboard.activeSchemeId) ?? keyboard.schemes[0];
    const clip = scheme?.keyClips[code] ?? scheme?.defaultClip;
    if (!clip?.file) return;
    const generation = this.generation;
    void this.play(config.sound, clip, generation, MAX_KEYBOARD_CLIP_SECONDS, keyboard.volume).catch((error) => {
      console.error("键盘声音播放失败", error);
    });
  }

  click(button: MouseButton): void {
    const config = this.config;
    if (!config?.masterEnabled || !config.sound.enabled) return;
    if (button === "right" || button === "middle") {
      this.playKind(button);
      return;
    }
    const now = performance.now();
    const pending = this.pending;
    if (pending && now - pending.at <= config.sound.doubleClickInterval) {
      clearTimeout(pending.timer);
      this.pending = undefined;
      this.playKind("double");
      return;
    }
    if (pending) this.flushPending();
    const timer = window.setTimeout(() => this.flushPending(), config.sound.doubleClickInterval);
    this.pending = { at: now, timer };
  }

  stop(): void {
    this.generation += 1;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = undefined;
    }
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        // 已结束的音源无需重复停止。
      }
    }
    this.active.clear();
  }

  private flushPending(): void {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = undefined;
    this.playKind("single");
  }

  private playKind(kind: "single" | "double" | "right" | "middle"): void {
    const config = this.config;
    if (!config?.masterEnabled || !config.sound.enabled) return;
    const clip = config.sound[kind];
    if (!clip.file) return;
    const generation = this.generation;
    void this.play(config.sound, clip, generation).catch((error) => {
      console.error("鼠标声音播放失败", error);
    });
  }

  private async ensureContext(): Promise<AudioContext> {
    if (!isTauri) throw new Error("网页预览仅展示声音设置，请在桌面应用中播放");
    if (!this.context) this.context = new AudioContext();
    if (this.context.state === "suspended") await this.context.resume();
    return this.context;
  }

  private async loadBuffer(rootDirectory: string, file: string): Promise<AudioBuffer> {
    const context = await this.ensureContext();
    const key = `${rootDirectory}\0${file}`;
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const loading = invoke<SoundAudio>("read_sound", { rootDirectory, file })
      .then((audio) => {
        const binary = atob(audio.data);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return context.decodeAudioData(bytes.buffer);
      })
      .catch((error) => {
        this.buffers.delete(key);
        throw error;
      });
    this.buffers.set(key, loading);
    return loading;
  }

  private async play(
    config: SoundConfig,
    clip: SoundClip,
    expectedGeneration?: number,
    maximumSeconds = MAX_MOUSE_CLIP_SECONDS,
    volume = config.volume,
  ): Promise<void> {
    const context = await this.ensureContext();
    const buffer = await this.loadBuffer(config.rootDirectory, clip.file);
    if (expectedGeneration !== undefined && expectedGeneration !== this.generation) return;
    const start = Math.min(buffer.duration, Math.max(0, clip.startMs / 1000));
    const requestedEnd = clip.endMs > clip.startMs ? clip.endMs / 1000 : start + maximumSeconds;
    const end = Math.min(buffer.duration, start + maximumSeconds, Math.max(start, requestedEnd));
    const duration = end - start;
    if (duration <= 0) throw new Error("裁剪区间为空，请调整声音起止时间");
    if (this.active.size >= MAX_ACTIVE_SOUNDS) {
      const oldest = this.active.values().next().value as AudioBufferSourceNode | undefined;
      if (oldest) {
        oldest.stop();
        this.active.delete(oldest);
      }
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = Math.max(0, Math.min(1, volume * clip.volume));
    source.connect(gain);
    gain.connect(context.destination);
    this.active.add(source);
    source.onended = () => {
      this.active.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    source.start(0, start, duration);
  }
}

// 设置页反复打开时复用同一个音频上下文，避免累积系统音频资源。
export const settingsSoundEngine = new SoundEngine();
