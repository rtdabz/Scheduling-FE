import type { ApprovalScheduleItem } from './ScheduleApprovalList';

const formatHybridMeeting = <T extends ApprovalScheduleItem>(items: T[], formatTime: (value: string) => string) => {
  const meetings = [...items].sort((left, right) => (left.meeting_index ?? 99) - (right.meeting_index ?? 99));
  const days = meetings.map((item) => item.day).join('-');
  const times = meetings.map((item) => `${formatTime(item.start_time)} - ${formatTime(item.end_time)}`).join(' | ');
  return `${days}, ${times}`;
};

export function formatApprovalScheduleTime<T extends ApprovalScheduleItem>(items: T[], formatTime: (value: string) => string) {
  if (items.length === 1) {
    const [item] = items;
    return `${item.day}, ${formatTime(item.start_time)} - ${formatTime(item.end_time)}`;
  }
  return formatHybridMeeting(items, formatTime);
}
