import { fetchAssetArrayBuffer, resolveAssetUrl } from '../assetsResolver.ts';

export type SfxName =
  | 'ui_click'
  | 'turn_chime'
  | 'module_build'
  | 'laser_fire'
  | 'railgun_fire'
  | 'mine_detonate'
  | 'ecm_sweep'
  | 'comms_hail';

export type MusicTrack = 'frontier' | 'siege';

class AudioManagerImpl {
  private ctx: AudioContext | null = null;
  private sfxBuffers = new Map<SfxName, AudioBuffer>();
  private loadingSfx = new Set<SfxName>();
  private musicEls: Record<MusicTrack, HTMLAudioElement> | null = null;
  private currentTrack: MusicTrack | null = null;
  private muted = false;
  private musicVolume = 0.38;
  private sfxVolume = 0.65;
  private unlocked = false;

  private ensureInit(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (!this.musicEls) {
      const frontier = new Audio(resolveAssetUrl('./assets/music/theme_frontier.mp3'));
      frontier.loop = true;
      frontier.preload = 'metadata';
      frontier.volume = 0;

      const siege = new Audio(resolveAssetUrl('./assets/music/theme_siege.mp3'));
      siege.loop = true;
      siege.preload = 'metadata';
      siege.volume = 0;

      this.musicEls = { frontier, siege };
    }
  }

  public unlock(): void {
    this.ensureInit();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
    if (this.currentTrack && !this.muted) {
      this.startTrackElement(this.currentTrack);
    }
    // Preload core UI & combat SFX quietly
    const names: SfxName[] = [
      'ui_click',
      'turn_chime',
      'module_build',
      'laser_fire',
      'railgun_fire',
      'mine_detonate',
      'ecm_sweep',
      'comms_hail',
    ];
    for (const n of names) {
      void this.loadSfx(n);
    }
  }

  private async loadSfx(name: SfxName): Promise<AudioBuffer | null> {
    if (this.sfxBuffers.has(name)) return this.sfxBuffers.get(name)!;
    if (this.loadingSfx.has(name)) return null;
    this.ensureInit();
    if (!this.ctx) return null;
    this.loadingSfx.add(name);
    try {
      const arr = await fetchAssetArrayBuffer(`./assets/sfx/${name}.mp3`);
      if (!arr) return null;
      const buf = await this.ctx.decodeAudioData(arr);
      this.sfxBuffers.set(name, buf);
      return buf;
    } catch {
      return null;
    } finally {
      this.loadingSfx.delete(name);
    }
  }

  public playSfx(name: SfxName, volumeScale = 1.0): void {
    if (this.muted) return;
    this.ensureInit();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const existing = this.sfxBuffers.get(name);
    if (existing) {
      this.triggerBuffer(existing, volumeScale);
      return;
    }
    void this.loadSfx(name).then((buf) => {
      if (buf && !this.muted) this.triggerBuffer(buf, volumeScale);
    });
  }

  private triggerBuffer(buf: AudioBuffer, volumeScale: number): void {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.min(1, this.sfxVolume * volumeScale);
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(0);
  }

  private startTrackElement(track: MusicTrack): void {
    if (!this.musicEls) return;
    const target = this.musicEls[track];
    const otherKey: MusicTrack = track === 'frontier' ? 'siege' : 'frontier';
    const other = this.musicEls[otherKey];

    other.pause();
    other.volume = 0;

    if (this.muted) {
      target.pause();
      return;
    }
    target.volume = this.musicVolume;
    void target.play().catch(() => {
      // Browser autoplay blocked until user gesture
    });
  }

  public setMusic(track: MusicTrack): void {
    this.ensureInit();
    if (this.currentTrack === track) {
      if (this.unlocked && !this.muted && this.musicEls && this.musicEls[track].paused) {
        this.startTrackElement(track);
      }
      return;
    }
    this.currentTrack = track;
    if (this.unlocked) {
      this.startTrackElement(track);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.ensureInit();
    if (this.musicEls && this.currentTrack) {
      if (this.muted) {
        this.musicEls.frontier.pause();
        this.musicEls.siege.pause();
      } else if (this.unlocked) {
        this.startTrackElement(this.currentTrack);
      }
    }
    return this.muted;
  }

  public setMusicVolume(v: number): void {
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicEls && this.currentTrack && !this.muted) {
      this.musicEls[this.currentTrack].volume = this.musicVolume;
    }
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, v));
  }

  public getVolumes() {
    return { music: this.musicVolume, sfx: this.sfxVolume, muted: this.muted };
  }
}

export const audioManager = new AudioManagerImpl();
