const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 16 * 1024 * 1024;
const MAX_LOCAL_TEXT_BYTES = 256 * 1024;

const BINARY_DOC_EXTS = new Set(['pdf', 'docx', 'doc', 'rtf', 'odt', 'pages']);

export interface FileIngestHandlers {
  onAddImage: (name: string, dataUrl: string) => void;
  onAddFile: (path: string, content?: string) => void;
}

export function ingestFiles(files: FileList | File[], handlers: FileIngestHandlers): boolean {
  const list = Array.from(files);
  if (list.length === 0) {
    return false;
  }
  for (const file of list) {
    if (file.type.startsWith('image/')) {
      readImageFile(file, handlers.onAddImage);
      continue;
    }
    const nativePath = (file as File & { path?: string }).path;
    if (nativePath && !isBinaryDoc(file.name)) {
      handlers.onAddFile(nativePath);
      continue;
    }
    void ingestDocumentFile(file, handlers.onAddFile);
  }
  return true;
}

function isBinaryDoc(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return BINARY_DOC_EXTS.has(ext);
}

function readImageFile(file: File, onAddImage: (name: string, dataUrl: string) => void): void {
  if (file.size > MAX_IMAGE_BYTES) {
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      onAddImage(file.name || 'pasted-image.png', reader.result);
    }
  };
  reader.readAsDataURL(file);
}

async function ingestDocumentFile(
  file: File,
  onAddFile: (path: string, content?: string) => void
): Promise<void> {
  const name = file.name || 'attachment';
  if (file.size > MAX_UPLOAD_BYTES) {
    onAddFile(name, `[文件 ${name} 超过 16 MB 大小限制，无法直接读取]`);
    return;
  }
  if (!isBinaryDoc(name) && file.size <= MAX_LOCAL_TEXT_BYTES) {
    const text = await readAsText(file);
    if (text !== null && !text.includes('\u0000')) {
      onAddFile(name, text);
      return;
    }
  }
  const base64 = await readAsBase64(file);
  if (!base64) {
    onAddFile(name, `[无法读取文件 ${name}]`);
    return;
  }
  try {
    const resp = await fetch('/api/attachments/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, data_base64: base64 }),
    });
    const payload = (await resp.json().catch(() => ({}))) as {
      content?: string;
      error?: string;
      message?: string;
    };
    if (!resp.ok || typeof payload.content !== 'string') {
      const reason = payload.error || payload.message || `HTTP ${resp.status}`;
      onAddFile(name, `[未能解析文件 ${name}：${reason}]`);
      return;
    }
    onAddFile(name, payload.content);
  } catch (err) {
    const reason = err instanceof Error ? err.message : '网络请求失败';
    onAddFile(name, `[未能解析文件 ${name}：${reason}]`);
  }
}

function readAsText(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsText(file);
  });
}

function readAsBase64(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        resolve(null);
        return;
      }
      const comma = reader.result.indexOf(',');
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}
