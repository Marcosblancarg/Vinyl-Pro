// Cloud crate client talking to same-origin backend endpoints (/api/library/*)

export interface DriveEntry {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  sizeBytes: number;
}

export interface LibraryConfig {
  version: string;
  rootFolderId: string;
  rootFolderName: string;
  canBrowse: boolean;
  canUpload: boolean;
  uploadProtected: boolean;
}

export interface LibraryListResponse {
  ok: boolean;
  folderId: string;
  folderName: string;
  entries: DriveEntry[];
  needsSetup?: boolean;
  error?: string;
}

export class SharedDriveClient {
  public async getConfig(): Promise<LibraryConfig> {
    const res = await fetch('/api/config', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Error reading library config (${res.status})`);
    }
    return (await res.json()) as LibraryConfig;
  }

  public async listFolder(folderId?: string): Promise<LibraryListResponse> {
    const qs = folderId ? `?folder=${encodeURIComponent(folderId)}` : '';
    const res = await fetch(`/api/library${qs}`, { cache: 'no-store' });
    const data = (await res.json()) as LibraryListResponse;
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || `Error listing library (${res.status})`) as Error & {
        needsSetup?: boolean;
      };
      err.needsSetup = !!data.needsSetup;
      throw err;
    }
    return data;
  }

  public async downloadFileArrayBuffer(fileId: string): Promise<ArrayBuffer> {
    const res = await fetch(`/api/library/file/${encodeURIComponent(fileId)}`);
    if (!res.ok) {
      const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(errJson?.error || `Error downloading track (${res.status})`);
    }
    return await res.arrayBuffer();
  }

  public async uploadAudioFile(
    file: File,
    opts: { password: string; parentId: string; subfolderName?: string }
  ): Promise<{ id: string; name: string }> {
    const headers: Record<string, string> = {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Upload-Password': opts.password,
      'X-File-Name': encodeURIComponent(file.name),
    };
    if (opts.parentId) {
      headers['X-Parent-Id'] = opts.parentId;
    }
    if (opts.subfolderName?.trim()) {
      headers['X-Subfolder-Name'] = encodeURIComponent(opts.subfolderName.trim());
    }

    const res = await fetch('/api/library/upload', {
      method: 'POST',
      headers,
      body: file,
    });
    const data = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as {
      ok?: boolean;
      id?: string;
      name?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Upload failed (${res.status})`);
    }
    return { id: data.id || '', name: data.name || file.name };
  }
}
