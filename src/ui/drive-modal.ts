import { VinylSideItem } from '../audio/audio-controller.ts';
import { DriveEntry, LibraryConfig, SharedDriveClient } from '../cloud/google-drive.ts';

export interface DriveModalHandlers {
  onLoadSingleTrack: (name: string, data: ArrayBuffer) => Promise<void>;
  onLoadFolder: (folderName: string, items: VinylSideItem[]) => Promise<void>;
}

function formatBytesMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export class DriveModal {
  public backdrop: HTMLDivElement;

  private client = new SharedDriveClient();
  private config: LibraryConfig | null = null;
  private breadcrumbs: { id: string; name: string }[] = [{ id: '', name: 'Cloud Crate' }];
  private entries: DriveEntry[] = [];
  private uploadOpen = false;
  private setupNeeded = false;
  private busy = false;

  private titleSpan!: HTMLSpanElement;
  private uploadToggleBtn!: HTMLButtonElement;
  private uploadBox!: HTMLDivElement;
  private fileInput!: HTMLInputElement;
  private filesMetaEl!: HTMLDivElement;
  private subfolderInput!: HTMLInputElement;
  private passwordInput!: HTMLInputElement;
  private confirmUploadBtn!: HTMLButtonElement;
  private setupBox!: HTMLDivElement;
  private browserBox!: HTMLDivElement;
  private crumbsEl!: HTMLDivElement;
  private loadFolderBtn!: HTMLButtonElement;
  private listEl!: HTMLDivElement;
  private statusEl!: HTMLDivElement;

  constructor(private handlers: DriveModalHandlers) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';
    this.backdrop.addEventListener('click', (ev) => {
      if (ev.target === this.backdrop && !this.busy) {
        this.close();
      }
    });
    this.buildModal();
  }

  private buildModal(): void {
    const modal = document.createElement('div');
    modal.className = 'export-modal drive-modal';

    // Header
    const head = document.createElement('h3');
    const titleLeft = document.createElement('div');
    titleLeft.style.display = 'flex';
    titleLeft.style.alignItems = 'center';
    titleLeft.style.gap = '8px';
    this.titleSpan = document.createElement('span');
    this.titleSpan.textContent = 'CLOUD MUSIC CRATE';
    const pill = document.createElement('span');
    pill.className = 'dsp-pill';
    pill.textContent = 'WEB LIBRARY';
    titleLeft.appendChild(this.titleSpan);
    titleLeft.appendChild(pill);

    const headBtns = document.createElement('div');
    headBtns.style.display = 'flex';
    headBtns.style.gap = '6px';

    const refreshBtn = document.createElement('button');
    refreshBtn.className = 'hw-btn';
    refreshBtn.textContent = 'REFRESH';
    refreshBtn.addEventListener('click', () => void this.loadCurrentFolder());

    this.uploadToggleBtn = document.createElement('button');
    this.uploadToggleBtn.className = 'hw-btn active-cyan';
    this.uploadToggleBtn.textContent = 'SUBIR MÚSICA';
    this.uploadToggleBtn.addEventListener('click', () => {
      this.uploadOpen = !this.uploadOpen;
      this.syncVisibility();
    });

    const closeBtn = document.createElement('button');
    closeBtn.className = 'hw-btn';
    closeBtn.textContent = 'CLOSE';
    closeBtn.addEventListener('click', () => this.close());

    headBtns.appendChild(refreshBtn);
    headBtns.appendChild(this.uploadToggleBtn);
    headBtns.appendChild(closeBtn);
    head.appendChild(titleLeft);
    head.appendChild(headBtns);
    modal.appendChild(head);

    // Inline Upload Box (Protected by Server Secret Password)
    this.uploadBox = document.createElement('div');
    this.uploadBox.className = 'drive-upload-box';
    this.uploadBox.style.display = 'none';

    const upHead = document.createElement('div');
    upHead.style.fontSize = '11px';
    upHead.style.fontWeight = '700';
    upHead.style.color = 'var(--accent-cyan)';
    upHead.textContent = 'UPLOAD TRACKS TO CLOUD CRATE (WAV / FLAC / MP3 / OGG • MAX 35 MB)';
    this.uploadBox.appendChild(upHead);

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.accept = '.wav,.flac,.mp3,.ogg,audio/*';
    this.fileInput.className = 'drive-input';
    this.fileInput.addEventListener('change', () => this.updateSelectedFilesMeta());
    this.uploadBox.appendChild(this.fileInput);

    this.filesMetaEl = document.createElement('div');
    this.filesMetaEl.className = 'drive-status';
    this.filesMetaEl.textContent = 'Elegí uno o más temas para subir a esta carpeta.';
    this.uploadBox.appendChild(this.filesMetaEl);

    const upRow = document.createElement('div');
    upRow.className = 'drive-upload-row';

    this.subfolderInput = document.createElement('input');
    this.subfolderInput.type = 'text';
    this.subfolderInput.className = 'drive-input';
    this.subfolderInput.placeholder = 'Subcarpeta / Álbum (opcional)';

    this.passwordInput = document.createElement('input');
    this.passwordInput.type = 'password';
    this.passwordInput.className = 'drive-input';
    this.passwordInput.placeholder = 'Contraseña para confirmar subida';
    this.passwordInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') void this.handleConfirmUpload();
    });

    this.confirmUploadBtn = document.createElement('button');
    this.confirmUploadBtn.className = 'hw-btn active-amber';
    this.confirmUploadBtn.textContent = 'CONFIRMAR SUBIDA';
    this.confirmUploadBtn.addEventListener('click', () => void this.handleConfirmUpload());

    upRow.appendChild(this.subfolderInput);
    upRow.appendChild(this.passwordInput);
    upRow.appendChild(this.confirmUploadBtn);
    this.uploadBox.appendChild(upRow);
    modal.appendChild(this.uploadBox);

    // Setup message if backend crate is not configured on this host
    this.setupBox = document.createElement('div');
    this.setupBox.className = 'drive-setup-box';
    this.setupBox.style.display = 'none';
    this.setupBox.innerHTML = `
      <div style="font-size:12px;font-weight:700;color:#ffd080;">Cloud Crate no configurado en este servidor</div>
      <div class="drive-status">Cargá archivos locales arrastrando sobre el plato o usando LOAD TRACK / LOAD FOLDER.</div>
    `;
    modal.appendChild(this.setupBox);

    // Browser Section
    this.browserBox = document.createElement('div');
    this.browserBox.className = 'drive-browser';

    const crumbBar = document.createElement('div');
    crumbBar.className = 'drive-crumb-bar';
    this.crumbsEl = document.createElement('div');
    this.crumbsEl.className = 'drive-breadcrumbs';

    this.loadFolderBtn = document.createElement('button');
    this.loadFolderBtn.className = 'hw-btn active-amber';
    this.loadFolderBtn.textContent = 'LOAD FOLDER AS VINYL';
    this.loadFolderBtn.disabled = true;
    this.loadFolderBtn.addEventListener('click', () => void this.handleLoadCurrentFolder());

    crumbBar.appendChild(this.crumbsEl);
    crumbBar.appendChild(this.loadFolderBtn);
    this.browserBox.appendChild(crumbBar);

    this.listEl = document.createElement('div');
    this.listEl.className = 'drive-list';
    this.browserBox.appendChild(this.listEl);

    modal.appendChild(this.browserBox);

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'drive-status';
    this.statusEl.textContent = 'Cargá temas o álbumes completos desde la nube.';
    modal.appendChild(this.statusEl);

    this.backdrop.appendChild(modal);
  }

  public async open(): Promise<void> {
    this.backdrop.classList.add('open');
    try {
      this.config = await this.client.getConfig();
      if (this.config.rootFolderName) {
        this.titleSpan.textContent = this.config.rootFolderName.toUpperCase();
      }
      if (this.breadcrumbs.length === 1 && (this.config.rootFolderId || this.config.rootFolderName)) {
        this.breadcrumbs = [
          {
            id: this.config.rootFolderId || '',
            name: this.config.rootFolderName || 'Cloud Crate',
          },
        ];
      }
    } catch {
      // Ignore config fetch failure and attempt listing directly
    }
    this.syncVisibility();
    await this.loadCurrentFolder();
  }

  public close(): void {
    this.backdrop.classList.remove('open');
  }

  private setStatus(msg: string, isError = false): void {
    this.statusEl.textContent = msg;
    this.statusEl.style.color = isError ? '#ff6b78' : 'var(--text-dim)';
  }

  private syncVisibility(): void {
    this.uploadBox.style.display = this.uploadOpen ? 'flex' : 'none';
    this.uploadToggleBtn.classList.toggle('active-cyan', this.uploadOpen);
    this.setupBox.style.display = this.setupNeeded ? 'flex' : 'none';
    this.browserBox.style.display = this.setupNeeded ? 'none' : 'flex';
  }

  private updateSelectedFilesMeta(): void {
    const files = Array.from(this.fileInput.files || []);
    if (files.length === 0) {
      this.filesMetaEl.textContent = 'Elegí uno o más temas para subir a esta carpeta.';
      return;
    }
    const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
    this.filesMetaEl.textContent = `${files.length} archivo(s) seleccionado(s) • ${formatBytesMb(totalBytes)}`;
  }

  private async handleConfirmUpload(): Promise<void> {
    if (this.busy) return;
    const files = Array.from(this.fileInput.files || []);
    if (files.length === 0) {
      this.setStatus('Seleccioná al menos un archivo de audio antes de confirmar.', true);
      return;
    }
    const password = this.passwordInput.value;
    if (!password) {
      this.setStatus('Ingresá la contraseña para confirmar la subida.', true);
      this.passwordInput.focus();
      return;
    }

    const current = this.breadcrumbs[this.breadcrumbs.length - 1];
    const subfolderName = this.subfolderInput.value.trim();

    this.busy = true;
    this.confirmUploadBtn.disabled = true;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        this.setStatus(`Subiendo ${i + 1}/${files.length}: ${f.name}...`);
        await this.client.uploadAudioFile(f, {
          password,
          parentId: current.id || this.config?.rootFolderId || '',
          subfolderName: subfolderName || undefined,
        });
      }
      this.fileInput.value = '';
      this.passwordInput.value = '';
      this.subfolderInput.value = '';
      this.updateSelectedFilesMeta();
      this.uploadOpen = false;
      this.setStatus(`${files.length} archivo(s) subido(s) correctamente.`);
      this.busy = false;
      this.syncVisibility();
      await this.loadCurrentFolder();
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      this.busy = false;
      this.confirmUploadBtn.disabled = false;
    }
  }

  private async loadCurrentFolder(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const current = this.breadcrumbs[this.breadcrumbs.length - 1];
    this.renderBreadcrumbs();
    this.setStatus(`Cargando "${current.name}"...`);

    try {
      const resp = await this.client.listFolder(current.id || undefined);
      this.setupNeeded = false;
      this.entries = resp.entries || [];
      if (resp.folderId) current.id = resp.folderId;
      if (resp.folderName) {
        current.name = resp.folderName;
        if (this.breadcrumbs.length === 1) {
          this.titleSpan.textContent = resp.folderName.toUpperCase();
        }
        this.renderBreadcrumbs();
      }
      this.renderEntries();
      const audioCount = this.entries.filter((e) => !e.isFolder).length;
      const folderCount = this.entries.length - audioCount;
      this.setStatus(`${folderCount} carpeta(s) • ${audioCount} audio(s) WAV/FLAC/MP3/OGG.`);
    } catch (err) {
      const e = err as Error & { needsSetup?: boolean };
      this.setupNeeded = !!e.needsSetup;
      this.entries = [];
      this.renderEntries();
      this.setStatus(e.message || 'No se pudo leer la librería.', true);
    } finally {
      this.busy = false;
      this.syncVisibility();
    }
  }

  private renderBreadcrumbs(): void {
    this.crumbsEl.innerHTML = '';
    this.breadcrumbs.forEach((c, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.textContent = '›';
        sep.style.color = 'var(--text-dim)';
        this.crumbsEl.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.className = 'vis-mini-btn';
      btn.textContent = c.name;
      btn.addEventListener('click', () => {
        if (this.busy) return;
        this.breadcrumbs = this.breadcrumbs.slice(0, idx + 1);
        void this.loadCurrentFolder();
      });
      this.crumbsEl.appendChild(btn);
    });
  }

  private renderEntries(): void {
    this.listEl.innerHTML = '';
    const audioFiles = this.entries.filter((e) => !e.isFolder);
    this.loadFolderBtn.disabled = audioFiles.length === 0;
    this.loadFolderBtn.textContent =
      audioFiles.length > 0
        ? `LOAD FOLDER AS VINYL (${audioFiles.length} TRACKS • SIDE A/B)`
        : 'LOAD FOLDER AS VINYL';

    if (this.entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'drive-empty';
      empty.textContent = 'No hay subcarpetas ni audios WAV/FLAC/MP3/OGG todavía acá.';
      this.listEl.appendChild(empty);
      return;
    }

    for (const entry of this.entries) {
      const row = document.createElement('button');
      row.className = entry.isFolder ? 'drive-row drive-row-folder' : 'drive-row';

      const left = document.createElement('span');
      left.className = 'drive-row-name';
      if (entry.isFolder) {
        left.textContent = `📁 ${entry.name}`;
      } else {
        const ext = entry.name.split('.').pop()?.toUpperCase() || 'AUDIO';
        const badge = document.createElement('span');
        badge.className = 'drive-ext-badge';
        badge.textContent = ext;
        const nameTxt = document.createElement('span');
        nameTxt.textContent = entry.name;
        left.appendChild(badge);
        left.appendChild(nameTxt);
      }

      const right = document.createElement('span');
      right.className = 'drive-row-meta';
      right.textContent = entry.isFolder ? 'OPEN' : formatBytesMb(entry.sizeBytes);

      row.appendChild(left);
      row.appendChild(right);

      row.addEventListener('click', () => {
        if (this.busy) return;
        if (entry.isFolder) {
          this.breadcrumbs.push({ id: entry.id, name: entry.name });
          void this.loadCurrentFolder();
        } else {
          void this.handleLoadSingleTrack(entry);
        }
      });
      this.listEl.appendChild(row);
    }
  }

  private async handleLoadSingleTrack(entry: DriveEntry): Promise<void> {
    try {
      this.busy = true;
      this.setStatus(`Descargando "${entry.name}"...`);
      const buf = await this.client.downloadFileArrayBuffer(entry.id);
      this.close();
      await this.handlers.onLoadSingleTrack(entry.name, buf);
    } catch (err) {
      this.setStatus(err instanceof Error ? err.message : String(err), true);
    } finally {
      this.busy = false;
    }
  }

  private async handleLoadCurrentFolder(): Promise<void> {
    const audioFiles = this.entries.filter((e) => !e.isFolder);
    if (audioFiles.length === 0 || this.busy) return;
    const current = this.breadcrumbs[this.breadcrumbs.length - 1];

    const items: VinylSideItem[] = audioFiles.map((f) => ({
      name: f.name,
      read: () => this.client.downloadFileArrayBuffer(f.id),
    }));

    this.close();
    await this.handlers.onLoadFolder(current.name || 'Cloud Crate', items);
  }
}
