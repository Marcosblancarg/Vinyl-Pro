import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('rp8000API', {
  isElectron: true,
  openAudioFile: (): Promise<{ name: string; data: ArrayBuffer | Uint8Array } | null> =>
    ipcRenderer.invoke('dialog:openAudio'),
  openAudioFolder: (): Promise<{ folderName: string; files: { name: string; filePath: string }[] } | null> =>
    ipcRenderer.invoke('dialog:openAudioFolder'),
  readAudioFile: (filePath: string): Promise<{ name: string; data: ArrayBuffer | Uint8Array }> =>
    ipcRenderer.invoke('fs:readAudioFile', filePath),
  saveWavFile: (defaultName: string, data: Uint8Array): Promise<{ canceled: boolean; filePath?: string }> =>
    ipcRenderer.invoke('dialog:saveWav', { defaultName, data }),
  pickFolder: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickFolder'),
  saveWavToFolder: (folder: string, fileName: string, data: Uint8Array): Promise<{ filePath: string }> =>
    ipcRenderer.invoke('fs:saveWavToFolder', { folder, fileName, data }),
});
