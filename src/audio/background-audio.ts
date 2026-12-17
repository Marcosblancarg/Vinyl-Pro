import { CoverArtData } from '../dsp/cover-art.ts';

// Builds a valid 2-second 8 kHz 16-bit mono WAV Blob containing inaudible +/-1 LSB dither
// (-90 dBFS) so iOS Safari promotes the tab to AVAudioSessionCategoryPlayback, keeps audio
// playing past the physical silent switch, and keeps AudioWorklet running when screen locks.
function buildKeepAliveWavUrl(): string {
  const sampleRate = 8000;
  const numSamples = sampleRate * 2;
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const dv = new DataView(buf);

  const writeAscii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(offset + i, s.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  dv.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  dv.setUint32(16, 16, true); // PCM chunk size
  dv.setUint16(20, 1, true); // PCM format
  dv.setUint16(22, 1, true); // Mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeAscii(36, 'data');
  dv.setUint32(40, dataSize, true);

  for (let i = 0; i < numSamples; i++) {
    dv.setInt16(44 + i * 2, (i & 1) === 0 ? 1 : -1, true);
  }

  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export class BackgroundAudioKeeper {
  private audioEl: HTMLAudioElement;
  private keepAliveUrl: string;
  private artworkUrl: string | null = null;

  constructor() {
    this.keepAliveUrl = buildKeepAliveWavUrl();
    this.audioEl = document.createElement('audio');
    this.audioEl.src = this.keepAliveUrl;
    this.audioEl.loop = true;
    this.audioEl.preload = 'auto';
    this.audioEl.volume = 0.01;
    this.audioEl.setAttribute('playsinline', '');
    this.audioEl.setAttribute('webkit-playsinline', '');
    this.audioEl.setAttribute('x-webkit-airplay', 'allow');
  }

  public start(): void {
    const p = this.audioEl.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Autoplay blocked until next user tap
      });
    }
  }

  public pause(): void {
    try {
      this.audioEl.pause();
    } catch {
      // Ignore
    }
  }

  public updateMetadata(title: string, albumLabel: string, coverArt?: CoverArtData | null): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }

    if (this.artworkUrl) {
      URL.revokeObjectURL(this.artworkUrl);
      this.artworkUrl = null;
    }

    const artwork: MediaImage[] = [];
    if (coverArt && coverArt.data.length > 0) {
      const blob = new Blob([coverArt.data as unknown as BlobPart], {
        type: coverArt.mime || 'image/jpeg',
      });
      this.artworkUrl = URL.createObjectURL(blob);
      artwork.push({
        src: this.artworkUrl,
        sizes: '512x512',
        type: coverArt.mime || 'image/jpeg',
      });
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || 'Vinyl-Pro Master',
      artist: 'Vinyl-Pro v1.2.0',
      album: albumLabel || 'Side A',
      artwork,
    });
  }

  public setPlaybackState(playing: boolean): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  public bindActions(handlers: {
    onPlay: () => void;
    onPause: () => void;
    onPrevTrack: () => void;
    onNextTrack: () => void;
  }): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandle = (action: MediaSessionAction, fn: () => void) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Browser does not support this action
      }
    };
    safeHandle('play', handlers.onPlay);
    safeHandle('pause', handlers.onPause);
    safeHandle('previoustrack', handlers.onPrevTrack);
    safeHandle('nexttrack', handlers.onNextTrack);
  }

  public dispose(): void {
    this.pause();
    URL.revokeObjectURL(this.keepAliveUrl);
    if (this.artworkUrl) {
      URL.revokeObjectURL(this.artworkUrl);
      this.artworkUrl = null;
    }
  }
}
