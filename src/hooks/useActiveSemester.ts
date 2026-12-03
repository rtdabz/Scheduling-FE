import { createContext, useContext } from 'react';

export interface ActiveSemester {
  id: number;
  academic_year: string;
  semester: string;
  is_active?: boolean;
}

export interface ActiveSemesterState {
  semester: ActiveSemester | null | undefined;
  isLoading: boolean;
  revision: number;
  signal?: AbortSignal;
}

export const ActiveSemesterContext = createContext<ActiveSemesterState>({
  semester: undefined,
  isLoading: false,
  revision: 0,
});

export function useActiveSemester(): ActiveSemesterState {
  return useContext(ActiveSemesterContext);
}

export function useActiveSemesterCacheSuffix(): string {
  const { semester } = useActiveSemester();
  if (semester === undefined) return '';
  return `:semester:${semester?.id ?? 'none'}`;
}
