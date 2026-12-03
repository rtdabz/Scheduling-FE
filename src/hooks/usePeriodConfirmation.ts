import { useCallback } from 'react';
import { useToast, type ConfirmOptions } from '../context/ToastContext';
import { useActiveSemester } from './useActiveSemester';

export function usePeriodConfirmation() {
  const { confirm } = useToast();
  const { signal } = useActiveSemester();
  return useCallback((options: ConfirmOptions) => confirm(signal ? { ...options, signal } : options), [confirm, signal]);
}
