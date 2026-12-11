import api from './api';
import { DEMO_API_BASE_URL } from './demoAccess';
import { downloadFile } from './exportFile';

export type PdfDelivery = 'preview' | 'download';

export const createPdfPreview = async (blob: Blob, filename: string) => {
  const { data } = await api.post<{ id: string; url: string }>('/pdf-previews', blob, {
    params: { filename },
    headers: { 'Content-Type': 'application/pdf' },
  });
  let disposed = false;
  // Laravel signs the API route relative to its mount. Keep the signed path and query intact.
  const previewPath = DEMO_API_BASE_URL && data.url.startsWith('/api/')
    ? `${DEMO_API_BASE_URL.slice(0, -4)}${data.url}`
    : data.url;
  return {
    url: new URL(previewPath, new URL(api.defaults.baseURL || '/api', window.location.origin)).href,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      void api.delete(`/pdf-previews/${data.id}`).catch(() => {});
    },
  };
};

/** Open before async generation so user-initiated previews can avoid popup blocking. */
export const openPdfPreview = () => {
  const preview = window.open('', '_blank');
  let release: (() => void) | undefined;
  let closed = false;
  if (preview) {
    preview.opener = null;
    preview.document.title = 'Preparing PDF';
    preview.document.body.textContent = 'Preparing PDF…';
  }

  return {
    close: () => {
      closed = true;
      release?.();
      preview?.close();
    },
    show: async (blob: Blob, filename: string): Promise<PdfDelivery | null> => {
      if (closed) return null;
      if (!preview) {
        downloadFile(blob, filename);
        return 'download';
      }
      if (preview.closed) return null;

      const file = await createPdfPreview(blob, filename);
      if (closed || preview.closed) {
        file.dispose();
        return null;
      }
      const closedCheck = window.setInterval(() => {
        if (preview.closed) release?.();
      }, 1000);
      release = () => {
        window.clearInterval(closedCheck);
        file.dispose();
      };
      preview.location.replace(file.url);
      return 'preview';
    },
  };
};
