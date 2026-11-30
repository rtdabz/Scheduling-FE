import { StrictMode } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrintSchedule from './PrintSchedule';
import { buildSchedulePdf } from './schedulePdf';

const { show, close, error } = vi.hoisted(() => ({ show: vi.fn(), close: vi.fn(), error: vi.fn() }));
vi.mock('../../../lib/pdfPreview', () => ({ openPdfPreview: () => ({ show, close }) }));
vi.mock('../../../context/ToastContext', () => ({ useToast: () => ({ toast: { error } }) }));
vi.mock('./schedulePdf', () => ({ buildSchedulePdf: vi.fn(), getSchedulePdfFilename: () => 'schedule.pdf' }));

const props = {
  sections: [], allSchedules: [], departments: [], users: [], selectedSectionId: '', activeSemester: null,
  isPrintModalOpen: true, setIsPrintModalOpen: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('class schedule PDF delivery', () => {
  it('reports one ready preview even when React replays the effect', async () => {
    const ready = vi.fn();
    vi.mocked(buildSchedulePdf).mockResolvedValue(new Blob());
    show.mockResolvedValue('preview');
    render(<StrictMode><PrintSchedule {...props} onPdfReady={ready} /></StrictMode>);
    await waitFor(() => expect(ready).toHaveBeenCalledWith('preview'));
    expect(ready).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
  });

  it('closes the preview and omits the ready event after a failed build', async () => {
    const ready = vi.fn();
    vi.mocked(buildSchedulePdf).mockRejectedValue(new Error('PDF failure'));
    render(<PrintSchedule {...props} onPdfReady={ready} />);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(error).toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });
});
