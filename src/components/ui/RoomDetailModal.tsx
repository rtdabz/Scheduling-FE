import { useState, useEffect, useRef } from 'react';
import api from '../../lib/api';
import RoomDetailContent from './RoomDetailContent';
import type { LinkedSlot } from '../../lib/notificationLink';
import Modal from './Modal';
import { isVpaaApproved } from '../../lib/scheduleStatus';

interface Department {
  id: number;
  department_name: string;
  department_code: string;
  logo?: string | null;
}

interface Room {
  id: number;
  room_code: string;
  building: string;
  room_type: 'lecture' | 'laboratory' | 'online' | 'field';
  allow_lecture_usage?: boolean;
  status: 'available' | 'not available';
  department_id: number | null;
  department: Department | null;
}

interface Schedule {
  id: number;
  semester_id: number;
  section_id: number;
  course_id: number;
  faculty_id: number | null;
  room_id: number;
  department_id: number;
  day: 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
  start_time: string;
  end_time: string;
  mode: string;
  status: string;
  section?: {
    id: number;
    section_name: string;
  } | null;
  course?: {
    id: number;
    course_code: string;
    course_name: string;
  } | null;
  faculty?: {
    id: number;
    first_name: string;
    last_name: string;
    middle_name?: string | null;
  } | null;
}

interface RoomDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomId: number | null;
  semesterId: number | null;
  initialViewMode?: 'list' | 'grid';
  onPrint?: () => void;
  isPrinting?: boolean;
  className?: string;
  initialRoom?: Room | null;
  initialSchedules?: Schedule[];
  initialSchedulesComplete?: boolean;
  highlightSlots?: LinkedSlot[];
}

const EMPTY_SCHEDULES: Schedule[] = [];

export default function RoomDetailModal(props: RoomDetailModalProps) {
  if (!props.isOpen || props.roomId === null) return null;
  return <RoomDetail key={`${props.semesterId}:${props.roomId}`} {...props} roomId={props.roomId} />;
}

function RoomDetail({ isOpen, onClose, roomId, semesterId, initialViewMode = 'grid', onPrint, isPrinting = false, className = '', initialRoom = null, initialSchedules = EMPTY_SCHEDULES, initialSchedulesComplete = true, highlightSlots }: RoomDetailModalProps & { roomId: number }) {
  const [snapshot, setSnapshot] = useState<{ room: Room; schedules: Schedule[] } | null>(null);
  const supplied = initialRoom?.id === roomId && initialSchedulesComplete;
  const room = supplied ? initialRoom : snapshot?.room ?? initialRoom;
  const schedules = supplied ? initialSchedules : snapshot?.schedules ?? EMPTY_SCHEDULES;
  const isLoading = !supplied && snapshot === null;
  const publishedSchedules = schedules.filter(schedule => Number(schedule.semester_id) === semesterId && isVpaaApproved(schedule.status));

  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (supplied) return;
    let active = true;
    const roomRequest = initialRoom?.id === roomId ? Promise.resolve(initialRoom)
      : api.get<Room>(`/rooms/${roomId}`).then(({ data }) => data);
    const schedulesRequest = semesterId === null ? Promise.resolve(EMPTY_SCHEDULES)
      : api.get<Schedule[]>('/schedules', {
        params: { view: 'published', room_id: roomId, semester_id: semesterId, per_page: 1000 },
      }).then(({ data }) => data);
    void Promise.all([roomRequest, schedulesRequest]).then(([room, schedules]) => {
      if (active) setSnapshot({ room, schedules });
    }).catch(() => {
      if (active) onCloseRef.current();
    });
    return () => { active = false; };
  }, [roomId, semesterId, initialRoom, supplied]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Classroom Details"
      description="Weekly schedule and room information"
      size="xl"
      className={`max-h-[95vh] ${className}`}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-6">
        <RoomDetailContent room={room} semesterId={semesterId} schedules={publishedSchedules} isLoading={isLoading} initialViewMode={initialViewMode} onPrint={onPrint} isPrinting={isPrinting} highlightSlots={highlightSlots} />
      </div>
    </Modal>
  );
}
