import { Fragment, type ReactNode } from 'react';
import { useActiveSemester } from '../../hooks/useActiveSemester';
import RouteLoadingBar from '../ui/RouteLoadingBar';

/** Recreate live workspace state on a verified period switch. Historical views stay mounted. */
export default function ActiveSemesterWorkspace({ children }: { children: ReactNode }) {
  const { isLoading, revision } = useActiveSemester();
  if (isLoading) return <RouteLoadingBar />;
  return <Fragment key={revision}>{children}</Fragment>;
}
