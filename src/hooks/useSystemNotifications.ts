
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../lib/api';
import { isLiveConnected } from '../lib/liveSocket';
import { notificationLink } from '../lib/notificationLink';
import { getStoredUser, getStoredUserRole } from '../lib/storedUser';
import { fetchCurrentUser } from '../lib/currentUser';
import { useLiveRefresh } from './useLiveRefresh';
import type { ActivityFeedItem } from '../components/overview';

interface NotificationUser {
  id: number;
  name: string;
  role: string;
}

interface NotificationDepartment {
  id: number;
  department_name: string;
  department_code: string;
}

interface NotificationSemester {
  id: number;
  semester_name: string;
  semester: string;
  academic_year: string;
}

interface SystemNotification {
  id: number;
  type: string;
  title: string;
  message: string;
  remarks?: string | null;
  metadata?: Record<string, unknown> | null;
  read_at?: string | null;
  created_at: string | null;
  actor?: NotificationUser | null;
  department?: NotificationDepartment | null;
  semester_id?: number | null;
  academic_semester?: NotificationSemester | null;
}

interface NotificationResponse {
  data: SystemNotification[];
  unread_count: number;
  next_cursor?: string | null;
}

interface UseSystemNotificationsResult {
  feedItems: ActivityFeedItem[];
  unreadCount: number;
  isLoading: boolean;
  refresh: () => Promise<void>;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => Promise<void>;
  markAsRead: (id: number) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

const formatTimestamp = (value: string | null): string => {
  if (value === null) return 'Date unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Just now';

  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

const notificationWording = (notification: SystemNotification, text: string): string => (
  notification.type.startsWith('schedule_amendment_')
    ? text.replace(/\bschedule amendments?\b/gi, (word) => word.toLowerCase().endsWith('s') ? 'Schedule Additions' : 'Schedule Addition')
      .replace(/\ban (?=amendment\b)/gi, 'a ')
      .replace(/\bamendment\b/gi, 'Course Addition')
    : text
);

const buildActionText = (notification: SystemNotification): string => {
  const departmentName = notification.department?.department_name ?? 'the department schedule';
  const departmentCode = notification.department?.department_code;
  const department = departmentCode ? `${departmentCode} - ${departmentName}` : departmentName;
  const semester = notification.academic_semester
    ? `${notification.academic_semester.semester.toUpperCase()} semester, AY ${notification.academic_semester.academic_year}`
    : 'Active semester';
  const actor = notification.actor?.name || (notification.metadata?._actor_type === 'system' ? 'System' : 'Actor unavailable');
  const schedulesUpdated = Number(notification.metadata?.schedules_updated ?? 0);
  const scheduleText = schedulesUpdated > 0
    ? `${schedulesUpdated} schedule${schedulesUpdated === 1 ? '' : 's'}`
    : 'the schedule';

  switch (notification.type) {
    case 'incoming_cross_department_courses':
    case 'incoming_cross_department_course':
      return notification.message;
    case 'schedule_submitted':
      return `${actor} submitted ${departmentName} for ${semester}. ${scheduleText} sent for Dean review.`;
    case 'schedule_withdrawn':
      return `${actor} recalled selected section${Number(notification.metadata?.sections_unlocked ?? 0) === 1 ? '' : 's'} from ${departmentName} for revision.`;
    case 'schedule_approved_by_dean':
      return `${actor} approved and forwarded ${departmentName} for ${semester}. ${scheduleText} sent to VPAA review.`;
    case 'schedule_returned_by_dean':
      return `${actor} returned ${departmentName} for revision.`;
    case 'schedule_returned_by_vpaa':
      return `${actor} returned ${departmentName} from VPAA review.`;
    case 'schedule_approved_by_vpaa':
      return `${actor} approved ${departmentName} for ${semester}.`;
    default:
      return `${notification.message} Department: ${department}. Semester: ${semester}. Initiated by: ${actor}.`;
  }
};

export function useSystemNotifications(limit = 8, pollMs = 15000, unreadOnly = false, expanded = true): UseSystemNotificationsResult {
  const [, updateIdentity] = useState(0);
  const scope = notificationScope();
  const role = getStoredUserRole();
  const [feed, setFeed] = useState({
    scope: null as string | null,
    unreadOnly: false,
    notifications: [] as SystemNotification[],
    unreadCount: 0,
    isLoading: true,
    nextCursor: null as string | null,
  });
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const feedKey = JSON.stringify([scope, unreadOnly, limit, expanded]);
  const pageDepth = useRef({ key: feedKey, count: 1 });
  const matchesFilter = feed.scope === scope && feed.unreadOnly === unreadOnly;
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    if (notificationScope() !== scope) {
      updateIdentity(value => value + 1);
      return;
    }
    if (pageDepth.current.key !== feedKey) return;
    const version = ++requestVersion.current;
    try {
      const pages = pageDepth.current.count;
      const notifications = new Map<number, SystemNotification>();
      let nextCursor: string | null = null;
      let unreadCount = 0;

      // Refresh the loaded range from the beginning so new arrivals cannot leave a gap between pages.
      for (let page = 0; page < pages; page++) {
        const { data }: { data: NotificationResponse } = await api.get<NotificationResponse>('/notifications', {
          params: { limit, ...(unreadOnly ? { unread_only: 1 } : {}), ...(nextCursor ? { cursor: nextCursor } : {}) },
        });
        if (version !== requestVersion.current || notificationScope() !== scope) return;
        for (const notification of data.data) notifications.set(notification.id, notification);
        unreadCount = data.unread_count;
        nextCursor = data.next_cursor ?? null;
        if (nextCursor === null) break;
      }

      setFeed({ scope, unreadOnly, notifications: [...notifications.values()], unreadCount, isLoading: false, nextCursor });
    } catch (error) {
      if (version === requestVersion.current && notificationScope() === scope) {
        setFeed(previous => previous.scope === scope && previous.unreadOnly === unreadOnly
          ? { ...previous, isLoading: false }
          : { scope, unreadOnly, notifications: [], unreadCount: previous.scope === scope ? previous.unreadCount : 0, isLoading: false, nextCursor: null });
      }
      throw error;
    }
  }, [feedKey, limit, scope, setFeed, unreadOnly]);

  const loadMore = useCallback(async () => {
    if (!matchesFilter || !feed.nextCursor || isLoadingMore) return;
    const depth = pageDepth.current.key === feedKey ? pageDepth.current.count : 1;
    const nextDepth = { key: feedKey, count: depth + 1 };
    pageDepth.current = nextDepth;
    setIsLoadingMore(true);
    try {
      await refresh();
    } catch (error) {
      if (pageDepth.current === nextDepth) pageDepth.current = { key: feedKey, count: depth };
      throw error;
    } finally {
      setIsLoadingMore(false);
    }
  }, [feed.nextCursor, feedKey, isLoadingMore, matchesFilter, refresh, setIsLoadingMore]);

  const markAsRead = useCallback(async (id: number) => {
    if (notificationScope() !== scope) return;
    await api.patch(`/notifications/${id}/read`);
    await refresh();
  }, [refresh, scope]);

  const markAllAsRead = useCallback(async () => {
    if (notificationScope() !== scope) return;
    await api.patch('/notifications/read-all');
    await refresh();
  }, [refresh, scope]);

  useEffect(() => {
    pageDepth.current = { key: feedKey, count: 1 };
    let active = true;
    let timerId: number | undefined;
    let inFlight = false;

    const load = async () => {
      if (!active || inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await refresh();
      } catch {
        if (!active) return;
      } finally {
        inFlight = false;
        if (active) {
          const baseDelay = isLiveConnected() ? pollMs * 4 : pollMs;
          const delay = document.visibilityState === 'visible' ? baseDelay : baseDelay * 4;
          timerId = window.setTimeout(load, delay);
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (timerId !== undefined) window.clearTimeout(timerId);
        void load();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    timerId = window.setTimeout(load, 0);

    return () => {
      active = false;
      pageDepth.current = { key: '', count: 1 };
      requestVersion.current += 1;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [feedKey, refresh, pollMs]);

  useEffect(() => {
    const changed = () => updateIdentity(value => value + 1);
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useLiveRefresh(['users'], () => {
    void fetchCurrentUser({ force: true }).then(() => updateIdentity(value => value + 1)).catch(() => undefined);
  });

  useLiveRefresh(['notifications'], () => {
    void refresh().catch(() => undefined);
  });

  const feedItems = useMemo<ActivityFeedItem[]>(() => {
    if (!matchesFilter) return [];
    return feed.notifications.map((notification) => ({
      id: notification.id,
      type: notification.type,
      title: notificationWording(notification, notification.title),
      action: notificationWording(notification, buildActionText(notification)),
      timestamp: formatTimestamp(notification.created_at),
      remarks: notification.remarks ?? undefined,
      isUnread: notification.read_at === null || notification.read_at === undefined,
      href: notificationLink(notification.type, role, notification.metadata, notification.semester_id ?? notification.academic_semester?.id),
    }));
  }, [feed.notifications, matchesFilter, role]);

  return {
    feedItems,
    unreadCount: feed.scope === scope ? feed.unreadCount : 0,
    isLoading: !matchesFilter || feed.isLoading,
    hasMore: matchesFilter && feed.nextCursor !== null,
    isLoadingMore,
    loadMore,
    refresh,
    markAsRead,
    markAllAsRead,
  };
}

const notificationScope = (): string => {
  const user = getStoredUser();
  return JSON.stringify([user?.id, user?.role, user?.department_id, user?.program_id]);
};
