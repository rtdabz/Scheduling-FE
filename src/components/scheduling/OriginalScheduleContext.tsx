import { useEffect, useState } from 'react';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { mapApiScheduleToItem } from '../../pages/ClassSchedules/SchedulerPanel/hooks/initialDataMapper';
import type { ApiScheduleRecord, ScheduleItem } from '../../pages/ClassSchedules/SchedulerPanel/types';
import LoadErrorBanner from '../ui/LoadErrorBanner';
import { DetailsMeetingsTable } from './ScheduleApprovalDetailsModal';

interface OriginalApproval {
  submissionId: number;
  sectionId: string;
  sectionName: string;
}

export default function OriginalScheduleContext({ approvals }: { approvals: OriginalApproval[] }) {
  const [schedules, setSchedules] = useState<ScheduleItem[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const submissionIds = [...new Set(approvals.map((approval) => approval.submissionId))];
    void Promise.all(submissionIds.map(async (submissionId) => {
      const { data: { data } } = await api.get<{ data: { available: boolean; schedules: ApiScheduleRecord[] } }>(
        `/schedule-submissions/${submissionId}/snapshot`, { params: { stage: 'approved' }, signal: controller.signal },
      );
      const sectionIds = new Set(approvals.filter((approval) => approval.submissionId === submissionId).map((approval) => approval.sectionId));
      return data.available ? data.schedules.filter((meeting) => sectionIds.has(String(meeting.section_id))) : [];
    })).then((groups) => {
      if (controller.signal.aborted) return;
      const original = groups.flat();
      const sectionIds = new Set(original.map((meeting) => String(meeting.section_id)));
      const missing = approvals.filter((approval) => !sectionIds.has(approval.sectionId));
      setError(missing.length ? `Original approved timetable unavailable for ${missing.map((approval) => approval.sectionName).join(', ')}.` : '');
      setSchedules(original.map(mapApiScheduleToItem));
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(apiErrorMessage(failure, 'The original approved timetable could not be loaded.'));
    });
    return () => controller.abort();
  }, [approvals, attempt]);

  return (
    <div className="space-y-2">
      {error && <LoadErrorBanner message={error} onRetry={() => { setError(''); setAttempt((value) => value + 1); }} />}
      {(!error || !!schedules?.length) && (
        <DetailsMeetingsTable meetings={{
          schedules,
          sections: approvals.map(({ sectionId, sectionName }) => ({ id: sectionId, name: sectionName })),
          conflicts: { status: 'not-checked' },
          sourceLabel: 'Original VPAA-approved meetings',
        }} />
      )}
    </div>
  );
}
