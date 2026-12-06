import api from '../../lib/api';
import type { ImportPayload } from '../../lib/curriculumImport/draft';
import type { ImportResult, ImportSettings, ValidationResult } from '../../lib/curriculumImport/types';

export const curriculumImportService = {
  async getSettings(): Promise<ImportSettings> {
    const res = await api.get<ImportSettings>('/curriculum-import-settings');
    return res.data;
  },

  /** The blank curriculum workbook, branded server-side with the TCC, municipal, and the user's department logos. */
  async downloadTemplate(): Promise<{ blob: Blob; filename: string }> {
    const res = await api.get<Blob>('/curriculum-import-template', { responseType: 'blob' });
    const disposition = String(res.headers?.['content-disposition'] ?? '');
    const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? 'curriculum-import-template.xlsx';
    return { blob: res.data, filename };
  },

  async validate(payload: ImportPayload): Promise<ValidationResult> {
    const res = await api.post<ValidationResult>('/curriculum-imports/validate', payload);
    return res.data;
  },

  async commit(payload: ImportPayload): Promise<ImportResult> {
    const res = await api.post<ImportResult>('/curriculum-imports', payload);
    return res.data;
  },
};
