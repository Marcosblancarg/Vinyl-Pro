import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('rp8000API', {
  isElectron: true,
  openAudioFile: (): Promise<{ name: string; data: ArrayBuffer } | null> =>
    ipcRenderer.invoke('dialog:openAudio'),
  saveWavFile: (defaultName: string, data: Uint8Array): Promise<{ canceled: boolean; filePath?: string }> =>
    ipcRenderer.invoke('dialog:saveWav', { defaultName, data }),
  pickFolder: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickFolder'),
  saveWavToFolder: (folder: string, fileName: string, data: Uint8Array): Promise<{ filePath: string }> =>
    ipcRenderer.invoke('fs:saveWavToFolder', { folder, fileName, data }),
});
