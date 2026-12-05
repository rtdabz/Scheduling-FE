import { buttonClass } from '../../components/ui/buttonStyles';
import { getPhilippineNowParts } from '../../lib/philippineTime';
import { buildExportFilename, printWithTitle } from '../../lib/exportFile';
import { TIMETABLE_PRINT_WATERMARK } from '../../components/scheduling/timetableStyles';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { ModalButton, ModalField, ModalNotice } from '../../components/ui/ModalForm';
import { modalControl, modalFormBody, modalFormFooter } from '../../components/ui/modalStyles';
import { BuildingsTable, RoomReassignBadge, RoomsTable } from '../../components/rooms/RoomListTables';
import Pager from '../../components/ui/Pager';
import { usePagedItems } from '../../components/ui/usePagedItems';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useToast } from '../../context/ToastContext';
import Skeleton from '../../components/ui/Skeleton';
import ConfirmModal from '../../components/ui/ConfirmModal';
import Modal from '../../components/ui/Modal';
import {
  Pencil,
  ArrowLeft,
  Clock,
  LayoutGrid,
  List,
  Filter,
  Plus,
  Archive,
  Ban,
  CheckCircle2,
  Eye,
  DoorOpen,
} from 'lucide-react';
import api from '../../lib/api';
import { getCachedData, hasCachedData, loadCachedData, setCachedData } from '../../lib/dataCache';
import { invalidateCacheGroups } from '../../lib/cacheGroups';
import { GRID_CARD_HOVER } from '../../lib/cardStyles';
import CardGrid from '../../components/ui/CardGrid';
import RoomDetailModal from '../../components/ui/RoomDetailModal';
import RoomRecoveryActions from '../../components/rooms/RoomRecoveryActions';
import RoomReassignmentPanel from '../../components/rooms/RoomReassignmentPanel';
import { recoveryError, type RoomReassignmentActivity } from '../../lib/roomRecovery';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { useActiveSemester, useActiveSemesterCacheSuffix } from '../../hooks/useActiveSemester';
import TruncatedDataNotice from '../../components/ui/TruncatedDataNotice';
import { getStoredUser } from '../../lib/storedUser';
import WorkflowGuideButton from '../../components/help/WorkflowGuideButton';
import { useWorkflowGuide } from '../../hooks/useWorkflowGuide';
import { parseLinkedSlots, type LinkedSlot } from '../../lib/notificationLink';
import FilterBar from '../../components/ui/FilterBar';
import { isDepartmentOfficeRole, reassignsRoomSchedulesFromFacilities } from '../../lib/roles';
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
  allow_lecture_usage: boolean;
  status: 'available' | 'not available';
  department_id: number | null;
  department: Department | null;
  home_program_id?: number | null;
  createdAt?: string;
}

interface ApiRoom {
  id: number;
  room_code: string;
  building: string;
  room_type: 'lecture' | 'laboratory' | 'online' | 'field';
  allow_lecture_usage?: boolean;
  status: 'available' | 'not available';
  department_id: number | null;
  department: Department | null;
  home_program_id?: number | null;
  created_at: string;
  updated_at: string;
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
    program_id?: number | null;
  } | null;
  course?: {
    id: number;
    course_code: string;
    course_name: string;
    units?: number | string | null;
    program_id?: number | null;
  } | null;
  faculty?: {
    id: number;
    first_name: string;
    last_name: string;
    middle_name?: string | null;
  } | null;
}

interface RoomsPageData {
  rooms: Room[];
  departments: Department[];
  schedules?: Schedule[];
  activeSemester?: unknown;
  schedulesTruncated?: boolean;
}

const UNASSIGNED_BUILDING = 'Other/Unassigned';

/** Matches the server: names that differ only in case or spacing are one building. */
const normalizeBuilding = (name: string | null | undefined) => (name || '').trim().replace(/\s+/g, ' ');
const buildingKey = (name: string | null | undefined) => normalizeBuilding(name).toLowerCase();
const buildingOf = (room: { building: string }) => normalizeBuilding(room.building) || UNASSIGNED_BUILDING;

const SCHEDULE_LIMIT = 2000;
/** Grids are three cards wide, so their page sizes are multiples of three. */
const GRID_PAGE_SIZES = [12, 24, 48];

const mapApiRoom = (r: ApiRoom): Room => ({
  id: r.id,
  room_code: r.room_code,
  building: r.building || '',
  room_type: r.room_type,
  allow_lecture_usage: !!r.allow_lecture_usage,
  status: r.status,
  department_id: r.department_id,
  department: r.department,
  home_program_id: r.home_program_id ?? null,
  createdAt: r.created_at
});

export default function Rooms() {
  const roomRevision = useLiveRevision(['rooms', 'schedules']);
  const { semester: verifiedSemester, isLoading: checkingSemester, revision: periodRevision } = useActiveSemester();
  const semesterCacheSuffix = useActiveSemesterCacheSuffix();
  const { toast } = useToast();
  const user = getStoredUser();
  const roomsCacheKey = `page:rooms:${user?.role ?? 'user'}:${user?.department_id ?? 'all'}:${user?.program_id ?? 'all'}:published${semesterCacheSuffix}`;
  const cachedRoomsData = getCachedData<RoomsPageData>(roomsCacheKey);
  const [rooms, setRooms] = useState<Room[]>(cachedRoomsData?.rooms ?? []);
  const [departments, setDepartments] = useState<Department[]>(cachedRoomsData?.departments ?? []);
  const [loadedSchedules, setSchedules] = useState<Schedule[]>(cachedRoomsData?.schedules ?? []);
  const [activeSemester, setActiveSemester] = useState<unknown>(cachedRoomsData?.activeSemester ?? null);
  const [schedulesTruncated, setSchedulesTruncated] = useState(cachedRoomsData?.schedulesTruncated ?? false);
  const loadedSemesterId = Number((activeSemester as { id?: number | string } | null)?.id) || undefined;
  const activeSemesterId = verifiedSemester === undefined ? loadedSemesterId : verifiedSemester?.id;
  const schedules = useMemo(() => loadedSchedules.filter(schedule =>
    Number(schedule.semester_id) === activeSemesterId && isVpaaApproved(schedule.status)), [activeSemesterId, loadedSchedules]);
  const [loading, setIsLoading] = useState(!hasCachedData(roomsCacheKey));
  const [settledKey, setSettledKey] = useState(roomsCacheKey);
  const isLoading = checkingSemester || settledKey !== roomsCacheKey || loading;
  const [loadError, setLoadError] = useState(false);
  const [selectedRoomIdForDetail, setSelectedRoomIdForDetail] = useState<number | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [printOrigin, setPrintOrigin] = useState<'table' | 'details' | null>(null);
  const [linkedHighlight, setLinkedHighlight] = useState<{ roomId: number; slots: LinkedSlot[]; seq: number } | null>(null);

  const role = user?.role?.toLowerCase() ?? '';
  const isVpaa = role === 'vpaa';
  const userDepartmentId = user?.department_id;
  const canManageRooms = isVpaa;
  const showGuide = isDepartmentOfficeRole(role);
  const canReassignRoomSchedules = reassignsRoomSchedulesFromFacilities(role);
  const [pendingReassignmentCount, setPendingReassignmentCount] = useState(0);
  const [reassignActivity, setReassignActivity] = useState<Record<string, RoomReassignmentActivity>>({});
  const [hiddenRoomIds, setHiddenRoomIds] = useState<Set<number> | null>(null);
  const [recoveryRoomId, setRecoveryRoomId] = useState('');
  const [previousPeriod, setPreviousPeriod] = useState(periodRevision);
  if (previousPeriod !== periodRevision) {
    setPreviousPeriod(periodRevision);
    setSelectedRoomIdForDetail(null);
    setIsDetailModalOpen(false);
    setPrintOrigin(null);
    setPendingReassignmentCount(0);
    setReassignActivity({});
    setHiddenRoomIds(null);
    setRecoveryRoomId('');
    setLinkedHighlight(null);
  }

  const isProgramHead = role === 'program_head';
  const userProgramId = user?.program_id ?? null;

  const location = useLocation();
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [roomTypeFilter, setRoomTypeFilter] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedBuilding, setSelectedBuilding] = useState<string | null>(
    location.state?.selectedBuilding ?? null
  );

  useEffect(() => {
    if (!isProgramHead || checkingSemester) return;
    let cancelled = false;
    api.get<{ data?: { rooms?: { id: number; home_program_id: number | null; days: Record<string, { program_id: number | null }> | null }[] } }>('/program-rooms')
      .then((res) => {
        if (cancelled) return;
        const hidden = new Set<number>();
        for (const room of res.data?.data?.rooms ?? []) {
          const mine = room.home_program_id === null
            || Number(room.home_program_id) === Number(userProgramId)
            || Object.values(room.days ?? {}).some((d) => d.program_id !== null && Number(d.program_id) === Number(userProgramId));
          if (!mine) hidden.add(Number(room.id));
        }
        setHiddenRoomIds(hidden);
      })
      .catch(() => {
        if (!cancelled) toast.error('Error', 'Failed to load the rooms assigned to your program.');
      });
    return () => { cancelled = true; };
  }, [isProgramHead, userProgramId, toast, checkingSemester, periodRevision]);

  const filteredRooms = useMemo(() => {
    if (isVpaa) return rooms;
    if (!userDepartmentId) return [];
    if (isProgramHead && hiddenRoomIds === null) return [];
    return rooms.filter(r => r.department_id !== null
      && Number(r.department_id) === Number(userDepartmentId)
      && !(isProgramHead && hiddenRoomIds?.has(Number(r.id))));
  }, [rooms, isVpaa, userDepartmentId, isProgramHead, hiddenRoomIds]);

  const openBuilding = (name: string | null) => {
    setSelectedBuilding(name);
  };

  const [searchParams, setSearchParams] = useSearchParams();
  const linkedRoomId = Number(searchParams.get('room')) || null;
  const [handledRoomLink, setHandledRoomLink] = useState<number | null>(null);
  if (linkedRoomId === null && handledRoomLink !== null) setHandledRoomLink(null);
  if (!checkingSemester && linkedRoomId !== null && linkedRoomId !== handledRoomLink && filteredRooms.length > 0) {
    setHandledRoomLink(linkedRoomId);
    const room = filteredRooms.find(r => r.id === linkedRoomId);
    if (room) {
      setSelectedBuilding(buildingOf(room));
      setSelectedRoomIdForDetail(room.id);
      setIsDetailModalOpen(true);
      setLinkedHighlight((current) => ({ roomId: room.id, slots: parseLinkedSlots(searchParams.get('slots')), seq: (current?.seq ?? 0) + 1 }));
    }
  }
  useEffect(() => {
    if (handledRoomLink === null || linkedRoomId !== handledRoomLink) return;
    setSearchParams((params) => {
      params.delete('room');
      params.delete('slots');
      return params;
    }, { replace: true });
  }, [handledRoomLink, linkedRoomId, setSearchParams]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saveError, setSaveError] = useState('');

  const [roomCode, setRoomCode] = useState('');
  const [building, setBuilding] = useState('');
  const [roomType, setRoomType] = useState<'lecture' | 'laboratory' | 'online' | 'field'>('lecture');
  const [allowLectureUsage, setAllowLectureUsage] = useState(false);
  const [status, setStatus] = useState<'available' | 'not available'>('available');
  const [departmentId, setDepartmentId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [codeError, setCodeError] = useState('');
  const [buildingError, setBuildingError] = useState('');

  const [buildingToEdit, setBuildingToEdit] = useState<string | null>(null);
  const [buildingName, setBuildingName] = useState('');
  const [buildingNameError, setBuildingNameError] = useState('');
  const [isRenamingBuilding, setIsRenamingBuilding] = useState(false);
  const [buildingToArchive, setBuildingToArchive] = useState<string | null>(null);

  const liveRoomCodeDuplicate = useMemo(() => {
    const trimmed = roomCode.trim().toUpperCase();
    if (!trimmed) return null;
    return rooms.find((r) => (!isEditMode || r.id !== editingId) && r.room_code.trim().toUpperCase() === trimmed) || null;
  }, [roomCode, rooms, isEditMode, editingId]);

  const liveBuildingDuplicate = useMemo(() => {
    if (selectedBuilding || isEditMode) return null;
    const key = buildingKey(building);
    if (!key) return null;
    const match = rooms.find((r) => buildingKey(r.building) === key);
    return match ? normalizeBuilding(match.building) : null;
  }, [selectedBuilding, isEditMode, building, rooms]);

  useEffect(() => {
    if (checkingSemester) return;
    let active = true;
    const fetchData = async () => {
      try {
        const data = await loadCachedData<RoomsPageData>(roomsCacheKey, async () => {
          const initialDataRes = await api.get<{ rooms?: ApiRoom[]; departments?: Department[]; schedules?: Schedule[]; active_semester?: unknown; schedules_truncated?: boolean }>('/initial-data', {
            params: { include: 'rooms,departments,schedules', view: 'published', schedule_limit: SCHEDULE_LIMIT },
          });
          const rawRooms = Array.isArray(initialDataRes.data?.rooms) ? initialDataRes.data.rooms : [];
          const rawDepts = Array.isArray(initialDataRes.data?.departments) ? initialDataRes.data.departments : [];
          const rawSchedules = (Array.isArray(initialDataRes.data?.schedules) ? initialDataRes.data.schedules : [])
            .filter(schedule => isVpaaApproved(schedule.status));
          const activeSemester = initialDataRes.data?.active_semester || null;

          return {
            rooms: rawRooms.map(mapApiRoom),
            departments: rawDepts,
            schedules: rawSchedules,
            activeSemester: activeSemester,
            schedulesTruncated: initialDataRes.data?.schedules_truncated === true,
          };
        });
        if (!active) return;
        setRooms(data.rooms);
        setDepartments(data.departments);
        setSchedules((data.schedules ?? []).filter(schedule => isVpaaApproved(schedule.status)));
        setActiveSemester(data.activeSemester || null);
        setSchedulesTruncated(data.schedulesTruncated === true);
        setLoadError(false);
      } catch {
        if (!active) return;
        setLoadError(true);
        toast.error('Error', 'Failed to load rooms and schedules data.');
      } finally {
        if (active) {
          setSettledKey(roomsCacheKey);
          setIsLoading(false);
        }
      }
    };
    void fetchData();
    return () => { active = false; };
  }, [checkingSemester, roomsCacheKey, toast, roomRevision, periodRevision]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSaveError('');

    let hasError = false;
    const trimmedBuilding = normalizeBuilding(building);
    const addingBuilding = !selectedBuilding && !isEditMode;
    const sameText = (a: string, b: string) =>
      a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

    const trimmedCode = roomCode.trim().replace(/\s+/g, ' ');

    if (!trimmedCode) {
      setCodeError('Room code is required');
      hasError = true;
    } else if (trimmedCode.length > 50) {
      setCodeError('Room code must not exceed 50 characters');
      hasError = true;
    } else {
      setCodeError('');
    }

    if (!trimmedBuilding) {
      setBuildingError('Building is required');
      hasError = true;
    } else if (addingBuilding && rooms.some((r) => buildingKey(r.building) === buildingKey(trimmedBuilding))) {
      setBuildingError('This building already exists. Open it to add rooms.');
      hasError = true;
    } else {
      setBuildingError('');
    }

    if (addingBuilding && liveBuildingDuplicate) {
      setBuildingError(`A building named "${liveBuildingDuplicate}" already exists.`);
      toast.error('Duplicate Building', `A building named "${liveBuildingDuplicate}" already exists.`);
      hasError = true;
    }

    if (liveRoomCodeDuplicate || rooms.some((r) => r.id !== editingId && sameText(r.room_code, trimmedCode))) {
      const codeMsg = liveRoomCodeDuplicate
        ? `Room code "${liveRoomCodeDuplicate.room_code}" already exists.`
        : 'This room code is already used by another room.';
      setCodeError(codeMsg);
      toast.error('Duplicate Room Code', codeMsg);
      hasError = true;
    }

    if (hasError) return;

    setIsSubmitting(true);

    try {
      const payload = {
        room_code: trimmedCode,
        building: trimmedBuilding,
        room_type: roomType,
        allow_lecture_usage: roomType === 'laboratory' && allowLectureUsage,
        ...(!isEditMode ? { status } : {}),
        department_id: isVpaa ? (departmentId ? parseInt(departmentId) : null) : (departmentId ? parseInt(departmentId) : (user?.department_id ? Number(user.department_id) : null))
      };

      if (isEditMode && editingId !== null) {
        const res = await api.put<{ room: ApiRoom }>(`/rooms/${editingId}`, payload);
        const updatedRoom = mapApiRoom(res.data.room);
        setRooms(prev => {
          const nextRooms = prev.map(r => r.id === editingId ? updatedRoom : r);
          invalidateCacheGroups('rooms', 'schedules', 'dashboards');
          setCachedData<RoomsPageData>(roomsCacheKey, { rooms: nextRooms, departments, schedules, activeSemester, schedulesTruncated });
          return nextRooms;
        });
        toast.success('Success', 'Room updated successfully');
      } else {
        const res = await api.post<{ room: ApiRoom }>('/rooms', payload);
        const createdRoom = mapApiRoom(res.data.room);
        setRooms(prev => {
          const nextRooms = [createdRoom, ...prev];
          invalidateCacheGroups('rooms', 'schedules', 'dashboards');
          setCachedData<RoomsPageData>(roomsCacheKey, { rooms: nextRooms, departments, schedules, activeSemester, schedulesTruncated });
          return nextRooms;
        });
        toast.success('Success', addingBuilding ? 'Building and first room created successfully' : 'Room created successfully');
      }

      setRoomCode('');
      setBuilding('');
      setRoomType('lecture');
      setAllowLectureUsage(false);
      setStatus('available');
      setDepartmentId(isVpaa ? '' : (user?.department_id?.toString() || ''));
      setIsModalOpen(false);
      setIsEditMode(false);
      setEditingId(null);
    } catch (error: unknown) {
      const err = error as { response?: { status?: number } };
      if (err.response?.status === 422) {
        setSaveError(recoveryError(error));
      } else {
        toast.error('Error', recoveryError(error));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEditClick = (room: Room) => {
    setSaveError('');
    setRoomCode(room.room_code);
    setBuilding(room.building || '');
    setRoomType(room.room_type);
    setAllowLectureUsage(room.room_type === 'laboratory' && room.allow_lecture_usage);
    setDepartmentId(room.department_id ? room.department_id.toString() : '');
    setCodeError('');
    setBuildingError('');
    setEditingId(room.id);
    setIsEditMode(true);
    setIsModalOpen(true);
  };

  const openBuildingEdit = useCallback((name: string) => {
    if (name === UNASSIGNED_BUILDING) return;
    setBuildingToEdit(name);
    setBuildingName(name);
    setBuildingNameError('');
  }, []);

  const openBuildingArchive = useCallback((name: string) => {
    if (name === UNASSIGNED_BUILDING) return;
    setBuildingToArchive(name);
  }, []);

  const handleRenameBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRenamingBuilding || buildingToEdit === null) return;

    const from = buildingToEdit;
    const to = buildingName.trim().replace(/\s+/g, ' ');
    if (!to) {
      setBuildingNameError('Building name is required');
      return;
    }
    if (to.length > 100) {
      setBuildingNameError('Building name must not exceed 100 characters');
      return;
    }
    if (rooms.some((r) => buildingKey(r.building) !== buildingKey(from) && buildingKey(r.building) === buildingKey(to))) {
      setBuildingNameError(`A building named "${to}" already exists.`);
      return;
    }
    if (to === from) {
      setBuildingToEdit(null);
      return;
    }

    setIsRenamingBuilding(true);
    try {
      const res = await api.put<{ building: string; rooms: ApiRoom[] }>('/buildings', { building: from, name: to });
      const updated = new Map(res.data.rooms.map((r) => [r.id, mapApiRoom(r)]));
      setRooms(prev => {
        const nextRooms = prev.map(r => updated.get(r.id) ?? r);
        invalidateCacheGroups('rooms', 'schedules', 'dashboards');
        setCachedData<RoomsPageData>(roomsCacheKey, { rooms: nextRooms, departments, schedules, activeSemester, schedulesTruncated });
        return nextRooms;
      });
      if (selectedBuilding === from) setSelectedBuilding(res.data.building);
      setBuildingToEdit(null);
      toast.success('Success', 'Building renamed successfully');
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string } } };
      const message = err?.response?.data?.message || 'Failed to rename building';
      setBuildingNameError(message);
      toast.error('Error', message);
    } finally {
      setIsRenamingBuilding(false);
    }
  };

  const confirmArchiveBuilding = async () => {
    if (buildingToArchive === null) return;
    const name = buildingToArchive;
    try {
      const res = await api.post<{ archived_room_ids: number[] }>('/buildings/archive', { building: name });
      const archived = new Set(res.data.archived_room_ids);
      setRooms(prev => {
        const nextRooms = prev.filter(r => !archived.has(r.id));
        invalidateCacheGroups('rooms', 'schedules', 'dashboards');
        setCachedData<RoomsPageData>(roomsCacheKey, { rooms: nextRooms, departments, schedules, activeSemester, schedulesTruncated });
        return nextRooms;
      });
      if (selectedBuilding !== null && buildingKey(selectedBuilding) === buildingKey(name)) setSelectedBuilding(null);
      toast.success('Archived', 'Building archived successfully');
    } catch (error: unknown) {
      const err = error as { response?: { data?: { message?: string } } };
      toast.error('Error', err?.response?.data?.message || 'Failed to archive building');
    } finally {
      setBuildingToArchive(null);
    }
  };

  const formatTime = (timeStr: string) => {
    if (!timeStr) return '';
    const parts = timeStr.split(':');
    let hour = parseInt(parts[0], 10);
    const minute = parts[1];
    const ampm = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12;
    hour = hour ? hour : 12;
    return `${hour}:${minute} ${ampm}`;
  };

  const getMinutes = (timeStr: string) => {
    if (!timeStr) return 0;
    const parts = timeStr.split(':');
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  };

  const getRoomStatusToday = (roomId: number) => {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const { weekdayIndex, hour, minute } = getPhilippineNowParts();
    const todayName = days[weekdayIndex];
    
    const todaySchedules = schedules.filter(s => s.room_id === roomId && s.day === todayName);
    
    if (todaySchedules.length === 0) {
      return { status: 'free-all-day', text: 'Free all day' };
    }
    
    const currentMinutes = hour * 60 + minute;
    
    const activeClass = todaySchedules.find(s => {
      const start = getMinutes(s.start_time);
      const end = getMinutes(s.end_time);
      return currentMinutes >= start && currentMinutes <= end;
    });
    
    if (activeClass) {
      const code = activeClass.course?.course_code || 'Class';
      const section = activeClass.section?.section_name || '';
      return { 
        status: 'occupied', 
        text: `Ongoing Class: ${code} - ${section} (${formatTime(activeClass.start_time)} - ${formatTime(activeClass.end_time)})`,
        class: activeClass
      };
    }
    
    const upcomingClasses = todaySchedules
      .filter(s => getMinutes(s.start_time) > currentMinutes)
      .sort((a, b) => getMinutes(a.start_time) - getMinutes(b.start_time));
      
    if (upcomingClasses.length > 0) {
      const nextClass = upcomingClasses[0];
      const code = nextClass.course?.course_code || 'Class';
      return {
        status: 'upcoming',
        text: `Next: ${code} at ${formatTime(nextClass.start_time)}`,
        class: nextClass
      };
    }
    
    return { status: 'no-more-classes', text: 'No more classes today' };
  };

  const searchedRooms = useMemo(() => {
    let result = filteredRooms;

    if (departmentFilter) {
      result = result.filter(r => r.department_id !== null && Number(r.department_id) === Number(departmentFilter));
    }

    if (roomTypeFilter) {
      result = result.filter(r => r.room_type === roomTypeFilter);
    }

    return result;
  }, [filteredRooms, departmentFilter, roomTypeFilter]);

  const buildings = useMemo(() => {
    const map = new Map<string, { name: string; rooms: Room[] }>();
    searchedRooms.forEach(room => {
      const name = buildingOf(room);
      const key = name === UNASSIGNED_BUILDING ? '' : buildingKey(name);
      if (!map.has(key)) {
        map.set(key, { name, rooms: [] });
      }
      map.get(key)!.rooms.push(room);
    });
    
    return Array.from(map.values())
      .map(({ name, rooms: roomsInBuilding }) => {
        const total = roomsInBuilding.length;
        const available = roomsInBuilding.filter(r => r.status === 'available').length;
        return {
          name,
          rooms: roomsInBuilding,
          totalCount: total,
          availableCount: available,
        };
      })
      .sort((a, b) => {
        if (a.name === UNASSIGNED_BUILDING) return 1;
        if (b.name === UNASSIGNED_BUILDING) return -1;
        return a.name.localeCompare(b.name);
      });
  }, [searchedRooms]);

  const roomsInSelectedBuilding = useMemo(() => {
    if (!selectedBuilding) return [];
    return searchedRooms
      .filter(r => selectedBuilding === UNASSIGNED_BUILDING
        ? buildingOf(r) === UNASSIGNED_BUILDING
        : buildingKey(r.building) === buildingKey(selectedBuilding))
      .sort((a, b) => a.room_code.localeCompare(b.room_code, undefined, { numeric: true, sensitivity: 'base' }));
  }, [searchedRooms, selectedBuilding]);

  const buildingPager = usePagedItems(buildings, GRID_PAGE_SIZES[0]);
  const roomPager = usePagedItems(roomsInSelectedBuilding, GRID_PAGE_SIZES[0], selectedBuilding);

  const detailRoom = useMemo(() => {
    const room = rooms.find((entry) => entry.id === selectedRoomIdForDetail);
    if (!room) return null;

    // Initial data sends logo URLs in the department directory.
    const department = departments.find((entry) => entry.id === room.department_id);
    return department ? { ...room, department } : room;
  }, [rooms, selectedRoomIdForDetail, departments]);

  const handlePrintRoom = (room: Room) => {
    setSelectedRoomIdForDetail(room.id);
    setPrintOrigin('table');
    setIsDetailModalOpen(true);
    document.body.classList.add('room-timetable-printing', 'room-timetable-print-only');
  };

  useEffect(() => {
    if (!isDetailModalOpen || !printOrigin) return;
    const startedAt = performance.now();
    let frameId = 0;
    const printWhenReady = () => {
      const modal = document.querySelector('.room-timetable-modal');
      const grid = modal?.querySelector('.timetable-grid-root');
      const logo = modal?.querySelector<HTMLImageElement>('.room-print-title img');
      const watermark = grid?.querySelector<HTMLImageElement>('.room-print-watermark');
      if (grid && (!logo || (logo.complete && logo.naturalWidth > 0)) && watermark?.complete !== false) {
        document.body.classList.add('room-timetable-printing');
        const room = rooms.find((entry) => entry.id === selectedRoomIdForDetail);
        try {
          printWithTitle(buildExportFilename('pdf', 'room-timetable', room?.room_code || selectedRoomIdForDetail));
        } catch {
          setPrintOrigin(null);
          toast.error('Print Failed', 'Could not open the print dialog. Please try again.');
        }
        return;
      }
      if (performance.now() - startedAt >= 15000) {
        setPrintOrigin(null);
        toast.error('Print Failed', 'The room timetable is not ready. Try opening the room again.');
        return;
      }
      frameId = window.requestAnimationFrame(printWhenReady);
    };
    frameId = window.requestAnimationFrame(printWhenReady);
    const afterPrint = () => {
      document.body.classList.remove('room-timetable-printing', 'room-timetable-print-only');
      setPrintOrigin(null);
      if (printOrigin === 'table') {
        setIsDetailModalOpen(false);
        setSelectedRoomIdForDetail(null);
      }
    };
    window.addEventListener('afterprint', afterPrint);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('afterprint', afterPrint);
      document.body.classList.remove('room-timetable-printing', 'room-timetable-print-only');
    };
  }, [isDetailModalOpen, printOrigin, rooms, selectedRoomIdForDetail, toast]);

  useWorkflowGuide({
    id: 'rooms', isReady: showGuide && !isLoading, mission: 'Browse Rooms',
    variant: isDetailModalOpen ? 'room-details' : selectedBuilding !== null ? 'building' : loadError ? 'unavailable' : 'buildings',
    steps: () => {
      if (isDetailModalOpen) return [{ id: 'room-details', element: '.room-timetable-modal', title: 'Review this room', description: 'Check the room information and weekly schedule. Close the details when you are ready to browse other rooms.' }];
      if (loadError) return [{ id: 'unavailable', element: '#rooms-workspace', title: 'Rooms could not be refreshed', description: 'Room information may be unavailable or outdated. Reload the page to retry before relying on room availability.' }];
      return [
        { id: 'room-type', element: '#rooms-type-filter', title: 'Find a room', description: 'Lecture and Laboratory narrow the list by room type. Press an active type again to show both types.' },
        ...(selectedBuilding === null && buildings.length > 0 ? [{ id: 'open-building', element: '[data-tour="building-card"]', action: 'click' as const, isSatisfied: () => document.querySelector('#rooms-workspace')?.getAttribute('data-building-open') === 'true', title: 'Open a building', taskHint: 'Select a building to view its rooms.', description: 'Choose a building from the current list or grid to see its rooms.' }] : []),
        { id: 'room-list', element: '#rooms-workspace', title: selectedBuilding !== null || buildings.length > 0 ? 'Browse the rooms' : 'No buildings match', description: selectedBuilding !== null || buildings.length > 0 ? 'Open a room to review its details and timetable. Use the back arrow to return to buildings; type filters remain in effect. Reviewing this guide does not check or reserve availability.' : 'There are no buildings in the current results. Press an active type filter again to show both types. If the list stays empty, room data must be added before you can browse it.' },
      ];
    },
  });

  return (
    <div id="rooms-page" className="space-y-6">
      <RoomRecoveryActions key={recoveryRoomId} rooms={rooms} room={recoveryRoomId} onRoomChange={setRecoveryRoomId} onAvailabilityChanged={(id, nextStatus, message) => {
        const nextRooms = rooms.map(room => room.id === id ? { ...room, status: nextStatus } : room);
        setRooms(nextRooms);
        // Closing a room moves its classes online and reopening it changes room options, so the scheduler and dashboards must reload.
        invalidateCacheGroups('rooms', 'schedules', 'dashboards');
        setCachedData<RoomsPageData>(roomsCacheKey, { rooms: nextRooms, departments, schedules, activeSemester, schedulesTruncated });
        toast.success(nextStatus === 'available' ? 'Room available' : 'Room unavailable', message);
      }} />
      {canReassignRoomSchedules && (
        <RoomReassignmentPanel
          semesterId={activeSemesterId}
          onPendingCountChange={setPendingReassignmentCount}
          onActivityChange={setReassignActivity}
          onTransferred={() => invalidateCacheGroups('rooms', 'schedules', 'dashboards')}
        />
      )}
      <FilterBar id="rooms-filters">
        <div id="rooms-type-filter" role="group" aria-label="Filter by Room Type" className="flex items-center gap-2">
          {([['lecture', 'Lecture'], ['laboratory', 'Laboratory']] as const).map(([value, label]) => {
            const active = roomTypeFilter === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => setRoomTypeFilter(active ? '' : value)}
                className={`selection-indicator px-4 py-2.5 rounded-xl border text-xs font-bold font-sans transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'shadow-sm'
                    : 'bg-white border-gray-300 text-gray-700 hover:border-gray-400 hover:bg-gray-50'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isVpaa && (
            <div className="flex items-center gap-1.5">
              <Filter size={13} className="text-gray-400" />
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                className="px-3 py-2.5 border border-gray-300 rounded-xl outline-none text-xs bg-white text-gray-800 font-sans font-bold focus:ring-1 focus:ring-[#5A1220] focus:border-[#5A1220] cursor-pointer hover:border-gray-400 transition-colors"
              >
                <option value="">All Departments</option>
                {departments.map(d => (
                  <option key={d.id} value={d.id}>{d.department_code}</option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center bg-gray-100/90 border border-gray-200 rounded-xl p-1">
            <button
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              className={`selection-indicator p-2 rounded-lg transition-all duration-200 cursor-pointer ${
                viewMode === 'grid' ? 'shadow-sm font-bold' : 'text-gray-500 hover:text-gray-800'
              }`}
              title="Grid View"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={`selection-indicator p-2 rounded-lg transition-all duration-200 cursor-pointer ${
                viewMode === 'list' ? 'shadow-sm font-bold' : 'text-gray-500 hover:text-gray-800'
              }`}
              title="List View"
            >
              <List size={15} />
            </button>
          </div>

          {canReassignRoomSchedules && (
            <button
              id="rooms-reassign-schedule"
              type="button"
              onClick={() => {
                setSearchParams(current => {
                  const next = new URLSearchParams(current);
                  next.set('recovery', 'open');
                  if (activeSemesterId) next.set('recovery_semester', String(activeSemesterId));
                  next.delete('recovery_room');
                  return next;
                });
              }}
              aria-haspopup="dialog"
              aria-describedby={pendingReassignmentCount > 0 ? 'rooms-reassign-schedule-count' : undefined}
              title="Review schedules needing a room and reassign them to suitable rooms"
              className="border border-gray-300 bg-white text-gray-700 px-4 py-2.5 rounded-xl hover:bg-gray-50 transition-colors flex items-center justify-center gap-1.5 font-bold text-xs shadow-sm cursor-pointer ml-auto whitespace-nowrap"
            >
              <DoorOpen size={15} />
              <span>Reassign Room Schedule</span>
              {pendingReassignmentCount > 0 && <span id="rooms-reassign-schedule-count" role="status" aria-label="Pending room schedule reassignments" className="inline-flex min-w-5 items-center justify-center rounded-full bg-[#5A1220] px-1.5 py-0.5 text-[11px] font-bold leading-4 text-white">{pendingReassignmentCount}</span>}
            </button>
          )}

          {canManageRooms && (
            <button
              id="rooms-add-button"
              onClick={() => {
                setIsEditMode(false);
                setSaveError('');
                setEditingId(null);
                setRoomCode('');
                setBuilding(selectedBuilding || '');
                setRoomType('lecture');
                setAllowLectureUsage(false);
                setStatus('available');
                setDepartmentId(isVpaa ? '' : (user?.department_id?.toString() || ''));
                setCodeError('');
                setBuildingError('');
                setIsModalOpen(true);
              }}
              className="bg-[#5A1220] text-white px-5 py-2.5 rounded-xl hover:bg-[#410b15] hover:scale-[1.02] transition-all duration-200 flex items-center justify-center gap-1.5 font-bold text-xs shadow-md cursor-pointer ml-auto whitespace-nowrap"
            >
              <Plus size={15} />
              <span>{selectedBuilding ? 'Add Room' : 'Add Building'}</span>
            </button>
          )}
        </div>
      </FilterBar>

      {schedulesTruncated && (
        <TruncatedDataNotice>
          More than {SCHEDULE_LIMIT.toLocaleString()} class meetings are scheduled, so “Today’s Status” may miss some classes. Opening a room always loads its full week.
        </TruncatedDataNotice>
      )}

      {showGuide && <WorkflowGuideButton guideId="rooms" />}
      <div id="rooms-workspace" data-building-open={selectedBuilding !== null}>
      {isLoading ? (
        viewMode === 'grid' ? (
          <CardGrid>
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="grid-card-accent bg-white border border-gray-200 rounded-2xl p-6 space-y-4 shadow-sm animate-pulse">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="h-1.5 w-full rounded" />
                <div className="flex justify-between items-center">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </div>
            ))}
          </CardGrid>
        ) : (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden font-sans">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-5 w-24" />
            </div>
            <div className="divide-y divide-gray-100">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="p-4 flex items-center justify-between gap-4 animate-pulse">
                  <div className="space-y-1.5">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                  <Skeleton className="h-6 w-20 rounded-full" />
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-8 w-24 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        )
      ) : selectedBuilding === null ? (
        <div className="space-y-4">
          {buildings.length === 0 ? (
            <div className="py-16 text-center text-gray-400 border border-dashed border-gray-200 rounded-2xl bg-white font-sans">
              <p className="text-base font-semibold">No buildings found.</p>
              <p className="text-xs">Try adjusting your search criteria or add a room.</p>
            </div>
          ) : viewMode === 'grid' ? (
            <CardGrid pagination={<Pager {...buildingPager.pagerProps} totalLabel="buildings" pageSizeOptions={GRID_PAGE_SIZES} />}>
              {buildingPager.pageItems.map((building) => {
                const percent = Math.round((building.availableCount / building.totalCount) * 100);
                return (
                  <div
                    key={building.name}
                    data-tour="building-card"
                    role={!canManageRooms ? 'button' : undefined}
                    tabIndex={!canManageRooms ? 0 : undefined}
                    onClick={() => openBuilding(building.name)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        openBuilding(building.name);
                      }
                    }}
                    className={`grid-card-accent bg-white border border-gray-200 rounded-2xl p-6 shadow-sm hover:shadow-md cursor-pointer flex flex-col justify-between space-y-4 group font-sans ${GRID_CARD_HOVER}`}
                  >
                    <div className="flex items-center justify-end relative z-10">
                      <span className="text-[11px] font-bold uppercase tracking-wider bg-gray-50 text-gray-500 border border-gray-150 px-2 py-0.5 rounded-full">
                        {building.totalCount} {building.totalCount === 1 ? 'room' : 'rooms'}
                      </span>
                    </div>

                    <div className="relative z-10">
                      <h3 className="text-base font-bold text-gray-800 font-sans leading-tight">
                        {building.name}
                      </h3>
                      <p className="text-xs text-gray-400 mt-1 font-semibold">
                        {building.availableCount} Available • {building.totalCount - building.availableCount} Unavailable
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 relative z-10">
                      <div className="flex justify-between text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                        <span>Availability</span>
                        <span>{percent}%</span>
                      </div>
                      <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#4e0a10] rounded-full transition-all duration-500"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>

                    {canManageRooms && building.name !== UNASSIGNED_BUILDING && (
                      <div className="flex justify-end gap-2 border-t border-gray-100 pt-3 relative z-10" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => openBuildingEdit(building.name)}
                          className={buttonClass({ variant: 'accentSoft', size: 'sm' })}
                        >
                          <Pencil size={13} />
                          <span>Edit</span>
                        </button>
                        <button
                          onClick={() => openBuildingArchive(building.name)}
                          className="flex items-center gap-1 rounded-xl border border-stone-300 bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-700 transition-colors hover:bg-stone-200"
                        >
                          <Archive size={13} />
                          <span>Archive</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </CardGrid>
          ) : (
            <BuildingsTable
              buildings={buildings}
              onSelect={(building) => openBuilding(building.name)}
              onEdit={canManageRooms ? (building) => openBuildingEdit(building.name) : undefined}
              onArchive={canManageRooms ? (building) => openBuildingArchive(building.name) : undefined}
              rowTourId="building-card"
            />
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                onClick={() => openBuilding(null)}
                className="p-2 text-gray-500 hover:text-gray-800 bg-white border border-gray-200 hover:border-gray-300 rounded-xl transition-all shadow-sm flex items-center justify-center cursor-pointer"
              >
                <ArrowLeft size={16} />
              </button>
              <div>
                <h2 className="text-lg font-bold text-gray-855 font-sans">
                  {selectedBuilding} Rooms
                </h2>
                <p className="text-xs text-gray-400 font-sans font-semibold">
                  Viewing rooms in {selectedBuilding}
                </p>
              </div>
            </div>
            
            <span className="text-xs font-bold uppercase tracking-wider bg-[#4e0a10]/5 text-[#4e0a10] border border-[#4e0a10]/15 px-3 py-1 rounded-full w-max font-sans">
              {roomsInSelectedBuilding.length} {roomsInSelectedBuilding.length === 1 ? 'Room' : 'Rooms'} Total
            </span>
          </div>

          {roomsInSelectedBuilding.length === 0 ? (
            <div className="py-16 text-center text-gray-400 border border-dashed border-gray-200 rounded-2xl bg-white font-sans">
              <p className="text-base font-semibold">No rooms match your search in this building.</p>
              <p className="text-xs">Adjust search parameters or check another building.</p>
            </div>
          ) : viewMode === 'grid' ? (
            <CardGrid pagination={<Pager {...roomPager.pagerProps} totalLabel="rooms" pageSizeOptions={GRID_PAGE_SIZES} />}>
              {roomPager.pageItems.map((room) => {
                const liveStatus = getRoomStatusToday(room.id);
                
                let badgeColor = 'bg-blue-50 text-blue-700 border-blue-200';
                if (room.room_type === 'laboratory') {
                  badgeColor = 'bg-purple-50 text-purple-700 border-purple-200';
                } else if (room.room_type === 'online') {
                  badgeColor = 'bg-green-50 text-green-700 border-green-200';
                } else if (room.room_type === 'field') {
                  badgeColor = 'bg-amber-50 text-amber-700 border-amber-200';
                }
                
                return (
                  <div
                    key={room.id}
                    onClick={() => {
                      setSelectedRoomIdForDetail(room.id);
                      setIsDetailModalOpen(true);
                    }}
                    className={`grid-card-accent bg-white border border-gray-200 rounded-2xl p-5 shadow-sm hover:shadow-md cursor-pointer flex flex-col justify-between space-y-4 group font-sans ${GRID_CARD_HOVER}`}
                  >
                    <div className="flex items-start justify-between relative z-10">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-mono font-bold text-gray-800 bg-[#C9952A]/10 text-[#C9952A] px-2.5 py-1 rounded-lg uppercase border border-[#C9952A]/20">
                            {room.room_code}
                          </span>
                          <RoomReassignBadge activity={reassignActivity[room.room_code]} />
                        </div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider pt-1.5 font-semibold">
                          {room.department ? `${room.department.department_code} Department` : 'General / All'}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1.5">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${badgeColor}`}>
                          {room.room_type}
                        </span>
                      </div>
                    </div>

                    <div className="bg-gray-50/50 border border-gray-100 rounded-xl p-3.5 flex items-center gap-3 relative z-10">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400 font-semibold mb-1">
                          <Clock size={12} />
                          <span>Today's Status</span>
                        </div>
                        {room.status === 'not available' ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                            Unavailable
                          </span>
                        ) : liveStatus.status === 'occupied' ? (
                          <div className="flex items-center gap-2">
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                            </span>
                            <p className="text-xs font-bold text-emerald-600 truncate" title={liveStatus.text}>
                              {liveStatus.text}
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs font-bold text-gray-500 truncate">
                            Vacant
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="relative z-10 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        aria-label={`View details of ${room.room_code}`}
                        title="View Room Details"
                        onClick={() => {
                          setSelectedRoomIdForDetail(room.id);
                          setIsDetailModalOpen(true);
                        }}
                        className={buttonClass({ variant: 'secondary', size: 'sm' })}
                      >
                        <Eye size={13} />
                        <span>Details</span>
                      </button>
                    {canManageRooms && (
                      <>
                        <button
                          onClick={() => handleEditClick(room)}
                          className={buttonClass({ variant: 'accentSoft', size: 'sm' })}
                        >
                          <Pencil size={13} />
                          <span>Edit</span>
                        </button>
                        {!['online', 'field'].includes(room.room_type) && (
                          <button
                            title={room.status === 'available' ? 'Mark Unavailable' : 'Mark Available'}
                            aria-label={room.status === 'available' ? 'Mark Unavailable' : 'Mark Available'}
                            onClick={() => setRecoveryRoomId(String(room.id))}
                            className={buttonClass({ variant: room.status === 'available' ? 'dangerSoft' : 'successSoft', size: 'sm', className: 'min-w-0' })}
                          >
                            {room.status === 'available' ? <Ban size={13} className="shrink-0" /> : <CheckCircle2 size={13} className="shrink-0" />}
                            <span className="truncate">{room.status === 'available' ? 'Mark Unavailable' : 'Mark Available'}</span>
                          </button>
                        )}
                      </>
                    )}
                    </div>
                  </div>
                );
              })}
            </CardGrid>
          ) : (
            <RoomsTable
              rooms={roomsInSelectedBuilding}
              reassignActivity={reassignActivity}
              getRoomStatusToday={getRoomStatusToday}
              canManage={canManageRooms}
              onOpen={(room) => {
                setSelectedRoomIdForDetail(room.id);
                setIsDetailModalOpen(true);
              }}
              onEdit={handleEditClick}
              onPrint={handlePrintRoom}
              onAvailabilityChange={(room) => setRecoveryRoomId(String(room.id))}
            />
          )}
        </div>
      )}
      </div>

      {isModalOpen && (
        <Modal
          isOpen
          onClose={() => setIsModalOpen(false)}
          title={isEditMode
            ? 'Edit Room Details'
            : (selectedBuilding ? 'Add New Room' : 'Add New Building')}
          description={isEditMode
            ? 'Update the room code, type, and department.'
            : selectedBuilding
              ? `Add a room to ${selectedBuilding}.`
              : 'Name the building and add its first room.'}
          closeOnOverlayClick={false}
          closeOnEscape={!isSubmitting}
          bodyClassName="flex flex-col"
        >
          <form id="room-form" onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className={modalFormBody}>
              {saveError && <ModalNotice tone="error" role="alert">{saveError}</ModalNotice>}
              {liveRoomCodeDuplicate && (
                <ModalNotice tone="error">
                  Duplicate detected: A room with code &ldquo;{liveRoomCodeDuplicate.room_code}&rdquo; already exists{liveRoomCodeDuplicate.building ? ` in ${liveRoomCodeDuplicate.building}` : ''}.
                </ModalNotice>
              )}

              {liveBuildingDuplicate && !selectedBuilding && !isEditMode && (
                <ModalNotice tone="error">
                  Duplicate detected: A building named &ldquo;{liveBuildingDuplicate}&rdquo; already exists.
                </ModalNotice>
              )}

              {!selectedBuilding && (
                <ModalField
                  label="Building Name"
                  htmlFor="room-building-name"
                  required
                  error={buildingError || (liveBuildingDuplicate && !selectedBuilding && !isEditMode)
                    ? (buildingError || `Building "${liveBuildingDuplicate}" already exists.`)
                    : undefined}
                  hint={!isEditMode ? "Enter the details of the building's first room. More rooms can be added after the building is created." : undefined}
                >
                  <input
                    id="room-building-name"
                    type="text"
                    value={building}
                    onChange={(e) => {
                      setBuilding(e.target.value);
                      setBuildingError('');
                    }}
                    placeholder="e.g. NEE Building, Building 1"
                    className={modalControl(Boolean(buildingError || (liveBuildingDuplicate && !selectedBuilding && !isEditMode)))}
                  />
                </ModalField>
              )}

              <ModalField
                label={!selectedBuilding && !isEditMode ? 'First Room Code' : 'Room Code'}
                htmlFor="room-code"
                required
                error={codeError || liveRoomCodeDuplicate
                  ? (codeError || `Room code "${liveRoomCodeDuplicate?.room_code}" is already in use.`)
                  : undefined}
              >
                <input
                  id="room-code"
                  type="text"
                  value={roomCode}
                  onChange={(e) => {
                    setRoomCode(e.target.value.toUpperCase());
                    setCodeError('');
                  }}
                  placeholder="e.g. CCS-LAB1"
                  className={modalControl(Boolean(codeError || liveRoomCodeDuplicate))}
                />
              </ModalField>

              <div className={`grid gap-4 ${isEditMode ? 'grid-cols-1' : 'grid-cols-2'}`}>
                <ModalField label="Room Type" htmlFor="room-type" required>
                  <select
                    id="room-type"
                    value={roomType}
                    onChange={(e) => {
                      const nextRoomType = e.target.value as 'lecture' | 'laboratory' | 'online' | 'field';
                      setRoomType(nextRoomType);
                      if (nextRoomType !== 'laboratory') {
                        setAllowLectureUsage(false);
                      }
                    }}
                    className={modalControl()}
                  >
                    <option value="lecture">Lecture</option>
                    <option value="laboratory">Laboratory</option>
                  </select>
                </ModalField>

                {!isEditMode && (
                  <ModalField label="Status" required>
                    <select
                      aria-label="Room status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as 'available' | 'not available')}
                      className={modalControl()}
                    >
                      <option value="available">Available</option>
                      <option value="not available">Not Available</option>
                    </select>
                  </ModalField>
                )}
              </div>

              {roomType === 'laboratory' && (
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={allowLectureUsage}
                    onChange={(e) => setAllowLectureUsage(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#4e0a10]"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">Lecture fallback capable</span>
                    <span className="mt-0.5 block text-xs leading-5 text-slate-500">
                      Allows major full-lecture courses to use this lab only when it is vacant.
                    </span>
                  </span>
                </label>
              )}

              {isVpaa ? (
                <ModalField label="Assigned Department" htmlFor="room-department">
                  <select
                    id="room-department"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className={modalControl()}
                  >
                    <option value="">General / All Departments</option>
                    {departments.map(dept => (
                      <option key={dept.id} value={dept.id.toString()}>
                        {dept.department_code} - {dept.department_name}
                      </option>
                    ))}
                  </select>
                </ModalField>
              ) : (
                <ModalField label="Department" htmlFor="room-department">
                  <input
                    id="room-department"
                    type="text"
                    disabled
                    value={
                      departments.find(d => d.id === user?.department_id)
                        ? `${departments.find(d => d.id === user?.department_id)?.department_code} - ${departments.find(d => d.id === user?.department_id)?.department_name}`
                        : 'Your Department'
                    }
                    className={modalControl()}
                  />
                </ModalField>
              )}
            </div>

            <footer className={modalFormFooter}>
              <ModalButton onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>Cancel</ModalButton>
              <ModalButton type="submit" variant="primary" loading={isSubmitting}>
                {isSubmitting
                  ? (isEditMode ? 'Saving...' : 'Creating...')
                  : (isEditMode ? 'Save Changes' : (selectedBuilding ? 'Create Room' : 'Create Building'))
                }
              </ModalButton>
            </footer>
          </form>
        </Modal>
      )}

      {buildingToEdit !== null && (
        <Modal
          isOpen
          onClose={() => setBuildingToEdit(null)}
          title="Edit Building"
          description={buildingToEdit}
          closeOnOverlayClick={false}
          closeOnEscape={!isRenamingBuilding}
          bodyClassName="flex flex-col"
        >
          <form onSubmit={handleRenameBuilding} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className={modalFormBody}>
              <ModalField
                label="Building Name"
                htmlFor="building-rename"
                required
                error={buildingNameError}
                hint={`Every room in ${buildingToEdit} moves to the new name.`}
              >
                <input
                  id="building-rename"
                  type="text"
                  value={buildingName}
                  data-autofocus
                  onChange={(e) => {
                    setBuildingName(e.target.value);
                    setBuildingNameError('');
                  }}
                  aria-invalid={buildingNameError ? true : undefined}
                  className={modalControl(!!buildingNameError)}
                />
              </ModalField>
            </div>
            <footer className={modalFormFooter}>
              <ModalButton onClick={() => setBuildingToEdit(null)} disabled={isRenamingBuilding}>Cancel</ModalButton>
              <ModalButton type="submit" variant="primary" loading={isRenamingBuilding}>
                {isRenamingBuilding ? 'Saving...' : 'Save Changes'}
              </ModalButton>
            </footer>
          </form>
        </Modal>
      )}

      <ConfirmModal
        isOpen={buildingToArchive !== null}
        eyebrow="Archive Record"
        title="Archive Building"
        message={`Every room in ${buildingToArchive ?? 'this building'} will be hidden from active lists; each can be restored from the Archive. A building with classes scheduled in any of its rooms cannot be archived.`}
        confirmLabel="Archive"
        variant="danger"
        onCancel={() => setBuildingToArchive(null)}
        onConfirm={confirmArchiveBuilding}
      />

      <RoomDetailModal
        key={linkedHighlight?.seq ?? 0}
        isOpen={isDetailModalOpen}
        onClose={() => {
          setPrintOrigin(null);
          setIsDetailModalOpen(false);
          setSelectedRoomIdForDetail(null);
        }}
        roomId={selectedRoomIdForDetail}
        semesterId={activeSemesterId ?? null}
        highlightSlots={linkedHighlight?.roomId === selectedRoomIdForDetail ? linkedHighlight.slots : undefined}
        initialViewMode="grid"
        onPrint={() => setPrintOrigin('details')}
        isPrinting={printOrigin !== null}
        className="room-timetable-modal"
        initialRoom={detailRoom}
        initialSchedules={schedules}
        initialSchedulesComplete={!isLoading && loadedSemesterId === activeSemesterId && !schedulesTruncated}
      />
      <style>{`body.room-timetable-print-only > div[role="presentation"] { visibility: hidden; }
      @page room-timetable { size: A4 landscape; margin: 0.35in; }
      @media print {
        body.room-timetable-printing { page: room-timetable; margin: 0 !important; }
        body.room-timetable-printing #root { display: none !important; }
        body.room-timetable-printing > div[role="presentation"] { display: flex !important; position: static !important; inset: auto !important; overflow: visible !important; padding: 0 !important; background: white !important; visibility: visible !important; }
        body.room-timetable-printing > div[role="presentation"] > section.room-timetable-modal { display: flex !important; width: 100% !important; max-width: none !important; max-height: none !important; border: 0 !important; box-shadow: none !important; overflow: visible !important; }
        body.room-timetable-printing > div[role="presentation"] > section.room-timetable-modal > header { display: none !important; }
        body.room-timetable-printing .room-detail-print-info,
        body.room-timetable-printing .room-detail-print-toolbar { display: none !important; }
        body.room-timetable-printing [data-wicars-guide-help] { display: none !important; }
        body.room-timetable-printing .room-print-title { display: block !important; margin: 0 0 12px !important; }
        body.room-timetable-printing .room-print-title,
        body.room-timetable-printing .room-print-title * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body.room-timetable-printing .room-print-footer { display: flex !important; }
        body.room-timetable-printing .room-screen-card { display: none !important; }
        body.room-timetable-printing .room-print-card { display: flex !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body.room-timetable-printing .room-detail-print-grid .timetable-grid-root { border-radius: 8px 8px 0 0 !important; overflow: hidden !important; isolation: isolate; }
        body.room-timetable-printing .timetable-grid-cell { background-color: transparent !important; }
        body.room-timetable-printing .room-print-watermark {
          display: block !important;
          place-self: center;
          width: auto;
          height: min(${TIMETABLE_PRINT_WATERMARK.maxSizeMm}mm, ${TIMETABLE_PRINT_WATERMARK.heightRatio * 100}%);
          object-fit: contain;
          opacity: ${TIMETABLE_PRINT_WATERMARK.opacity};
          z-index: -1;
          pointer-events: none;
        }
        body.room-timetable-printing .room-print-legend { border: 1px solid #cbd5e1 !important; border-top: 0 !important; border-radius: 0 0 8px 8px !important; background: #faf7f3 !important; padding: 6px 12px !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body.room-timetable-printing > div[role="presentation"],
        body.room-timetable-printing > div[role="presentation"] > section.room-timetable-modal,
        body.room-timetable-printing section.room-timetable-modal > div,
        body.room-timetable-printing section.room-timetable-modal > div > div,
        body.room-timetable-printing section.room-timetable-modal > div > div > div { display: block !important; height: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; border-radius: 0 !important; background: white !important; }
        /* Reserve a small rounding allowance inside the A4 landscape page's printable height. */
        body.room-timetable-printing .room-detail-print-grid { display: flex !important; flex-direction: column !important; height: calc(210mm - 0.7in - 2mm) !important; zoom: 1; margin: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; overflow: visible !important; break-inside: avoid; }
        body.room-timetable-printing .room-detail-print-grid > div:last-child { display: flex !important; flex: 1 1 0% !important; flex-direction: column !important; min-height: 0 !important; overflow: visible !important; padding: 0 !important; }
        body.room-timetable-printing .room-detail-print-scroll { flex: 1 1 0% !important; min-height: 0 !important; overflow: visible !important; }
        body.room-timetable-printing .timetable-grid-root { width: 100% !important; height: 100% !important; min-height: 0 !important; grid-template-rows: 32px repeat(var(--room-timetable-slots), minmax(0, 1fr)) !important; border: 1px solid #cbd5e1 !important; box-shadow: none !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body.room-timetable-printing .timetable-grid-root,
        body.room-timetable-printing .timetable-grid-root * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        body.room-timetable-printing .timetable-grid-root > div:last-child { border-left: 1px solid #cbd5e1 !important; border-bottom: 1px solid #cbd5e1 !important; }
        body.room-timetable-printing .timetable-grid-root [style*="grid-column: 1"] { border-left: 1px solid #cbd5e1 !important; border-right: 1px solid #cbd5e1 !important; }
        body.room-timetable-printing .timetable-grid-root { border: 1px solid #cbd5e1 !important; border-left: 1px solid #cbd5e1 !important; min-width: 0 !important; width: 100% !important; }
        body.room-timetable-printing .timetable-grid-header { background: #4e0a10 !important; background-color: #4e0a10 !important; background-image: none !important; box-shadow: inset 0 0 0 1000px #4e0a10 !important; color: #ffffff !important; border-color: #c9952a !important; }
        body.room-timetable-printing .timetable-grid-root > [style*="grid-column: 1"] { border-left: 1px solid #cbd5e1 !important; }
      }
      `}</style>
    </div>
  );
};

