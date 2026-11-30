import type { WorklistMeeting } from "./AssignmentWorklist";

const DAY_ABBREVIATIONS: Record<string, string> = {
  Monday: "M",
  Tuesday: "T",
  Wednesday: "W",
  Thursday: "Th",
  Friday: "F",
  Saturday: "Sa",
  Sunday: "Su",
};

const DAY_ORDER = Object.keys(DAY_ABBREVIATIONS);

export const meetingPatterns = (meetings: WorklistMeeting[]): string[] => {
  const byTime = new Map<string, string[]>();
  for (const meeting of meetings) {
    const timeKey = `${meeting.startTime} - ${meeting.endTime}`;
    byTime.set(timeKey, [...(byTime.get(timeKey) ?? []), meeting.day]);
  }

  return [...byTime.entries()].map(([time, days]) => {
    const abbreviated = [...days]
      .sort((left, right) => DAY_ORDER.indexOf(left) - DAY_ORDER.indexOf(right))
      .map((day) => DAY_ABBREVIATIONS[day] ?? day)
      .join("");
    return `${abbreviated} ${time}`;
  });
};
