export interface RP8000NativeAPI {
  isElectron: boolean;
  openAudioFile: () => Promise<{ name: string; data: ArrayBuffer | Uint8Array } | null>;
  saveWavFile: (defaultName: string, data: Uint8Array) => Promise<{ canceled: boolean; filePath?: string }>;
  pickFolder: () => Promise<string | null>;
  saveWavToFolder: (folder: string, fileName: string, data: Uint8Array) => Promise<{ filePath: string }>;
}

declare global {
  interface Window {
    rp8000API?: RP8000NativeAPI;
  }
}

export {};
