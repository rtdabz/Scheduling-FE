import { useEffect, useState } from 'react';
import api from '../../lib/api';
import { toMinutes } from '../../lib/roomRequests';
import type { RoomTransferRequest } from '../../lib/roomRecovery';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { WEEK_DAYS } from '../scheduling/WeeklyTimetableGrid';
import LoadErrorBanner from '../ui/LoadErrorBanner';
import RoomDetailContent, { type RoomDetailContentProps } from '../ui/RoomDetailContent';

type Booking = RoomDetailContentProps['schedules'][number];
type RoomPreview = {
  room: NonNullable<RoomDetailContentProps['room']>;
  schedules: (Omit<Booking, 'id' | 'department_id'> & { id: number | null; department_id: number | null })[];
  proposed_instructors?: Record<number, Booking['faculty']>;
};

export default function RoomTransferReviewTimetable({ request, onPrint }: { request: RoomTransferRequest; onPrint?: () => void }) {
  const [roomId, setRoomId] = useState<number | null>(null);
  const rooms = new Map<number, string>();
  for (const change of request.changes) {
    const proposedRoom = Number(change.preview_schedule?.room_id);
    if (change.mode === 'on-site' && proposedRoom > 0) rooms.set(proposedRoom, change.after.room);
  }

  const selectedRoom = roomId !== null && rooms.has(roomId) ? roomId : rooms.keys().next().value;
  if (selectedRoom === undefined) {
    return <p className="p-4 text-sm text-slate-600">The proposed classroom is unavailable. Open View Details to see the recorded changes.</p>;
  }

  return <>
    {rooms.size > 1 && <label className="mb-3 flex shrink-0 flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
      Proposed classroom
      <select value={selectedRoom} onChange={event => setRoomId(Number(event.target.value))}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
        {Array.from(rooms, ([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>}
    <ProposedClassroom key={selectedRoom} request={request} roomId={selectedRoom} onPrint={onPrint} />
  </>;
}

function ProposedClassroom({ request, roomId, onPrint }: { request: RoomTransferRequest; roomId: number; onPrint?: () => void }) {
  const [snapshot, setSnapshot] = useState<{ key: string; preview: RoomPreview | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const revision = useLiveRevision(['rooms', 'schedules', 'settings']);
  const loadKey = `${request.id}:${roomId}:${revision}:${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    void api.get<RoomPreview>(`/room-recovery/plans/${request.id}/rooms/${roomId}`, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (data.room?.id !== roomId || !Array.isArray(data.schedules)) throw new Error('The classroom timetable is unavailable.');
        setSnapshot({ key: loadKey, preview: data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshot({ key: loadKey, preview: null });
      });
    return () => controller.abort();
  }, [loadKey, request.id, roomId]);

  const preview = snapshot?.key === loadKey ? snapshot.preview : undefined;
  if (preview === null) {
    return <LoadErrorBanner message="The classroom timetable could not be loaded."
      onRetry={() => setAttempt(value => value + 1)} />;
  }

  const proposed = request.changes.flatMap((change): Booking[] => {
    const schedule = change.preview_schedule;
    const day = WEEK_DAYS.find(day => day === change.after.day);
    if (change.mode !== 'on-site' || !schedule || Number(schedule.room_id) !== roomId || !day) return [];
    const faculty = preview?.proposed_instructors?.[change.schedule_id] ?? null;
    return [{
      id: change.schedule_id, semester_id: request.semester_id, room_id: roomId, section_id: Number(schedule.section_id),
      course_id: Number(schedule.course_id), department_id: Number(schedule.department_id), faculty_id: faculty?.id ?? null, faculty,
      day, start_time: change.after.start_time, end_time: change.after.end_time, mode: 'on-site',
      status: schedule.status, meeting_type: schedule.meeting_type,
      section: { id: Number(schedule.section_id), section_name: change.section },
      course: {
        id: Number(schedule.course_id), course_code: change.course, course_name: schedule.course?.course_name ?? change.course,
        course_category: schedule.course?.course_category === 'minor' ? 'minor' : 'major',
        units: schedule.course?.units, lecture_hours: schedule.course?.lecture_hours, lab_hours: schedule.course?.lab_hours,
      },
    }];
  });
  const existing = preview?.schedules ?? [];
  const occupied = proposed.some(slot => existing.some(booking => booking.day === slot.day
    && toMinutes(booking.start_time) < toMinutes(slot.end_time) && toMinutes(slot.start_time) < toMinutes(booking.end_time)));
  const schedules: Booking[] = [
    ...existing.map((booking, index) => ({ ...booking, id: booking.id ?? -1 - index, department_id: booking.department_id ?? 0 })),
    ...proposed,
  ];

  return <>
    {occupied && <p role="alert" className="mb-3 shrink-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      A proposed time overlaps an existing booking. Open List View to compare both meetings.
    </p>}
    <RoomDetailContent room={preview?.room ?? null} semesterId={request.semester_id}
      schedules={schedules} isLoading={preview === undefined} highlightSlots={proposed} highlightLabel="Proposed reassignment" onPrint={onPrint} />
  </>;
}
