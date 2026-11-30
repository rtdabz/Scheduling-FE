export type EmploymentType = "full-time" | "part-time" | null | undefined;

export const employmentLabel = (type: EmploymentType): string | null =>
  type === "part-time" ? "Part-Time" : type === "full-time" ? "Full-Time" : null;

export const instructorOptionLabel = (name: string, type: EmploymentType, conflict = false): string => {
  const label = employmentLabel(type);
  return `${name}${label ? ` (${label})` : ""}${conflict ? " - Conflict" : ""}`;
};
