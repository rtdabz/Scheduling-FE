import { Navigate, useLocation } from 'react-router-dom';

export default function InstructorAssignmentRedirect({ base }: { base: string }) {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const departmentId = Number(params.get('department'));
  if (Number.isSafeInteger(departmentId) && departmentId > 0) {
    return <Navigate replace to={{ pathname: `${base}/cross-department-assignments`, search, hash }} />;
  }

  params.delete('department');
  params.set('assign', 'instructors');
  return <Navigate replace to={{ pathname: `${base}/schedule-management`, search: `?${params}`, hash }} />;
}
