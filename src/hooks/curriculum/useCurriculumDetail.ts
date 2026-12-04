import { useState, useEffect, useMemo, useCallback } from 'react';
import { useToast } from '../../context/ToastContext';
import { curriculumService } from '../../services/curriculum/curriculumService';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { getCachedData, hasCachedData, loadCachedData, setCachedData } from '../../lib/dataCache';
import { useLiveRefresh } from '../useLiveRefresh';
import { invalidateCacheGroups } from '../../lib/cacheGroups';
import { publishLiveTopics } from '../../lib/liveUpdates';
import type { Curriculum, CurriculumSemester, CurriculumCourse, CurriculumCourseHours, Program } from '../../types/curriculum';
import { hoursForUnits } from '../../lib/curriculumHours';
import { termsForYear, yearLevelStatsFor } from '../../lib/curriculumTerms';
import type { CourseOption } from '../../components/curriculum/AddCourseForm';
import type { CoursePayload } from '../../components/curriculum/AddCourseModal';
import type { ClassificationRule } from '../../lib/curriculumImport/types';

type FullCurriculum = Curriculum & {
  department?: { id: number; department_code: string; department_name: string };
  classification_rules?: ClassificationRule[];
};

interface CurriculumDetailCacheData {
  curriculum: FullCurriculum;
  semesters: CurriculumSemester[];
}

interface BatchCreateCourseResult {
  row_id: string;
  status: 'success' | 'error';
  message?: string;
  course?: CourseOption;
}

interface ApiErrorResponse {
  response?: {
    data?: {
      message?: string;
    };
  };
}

export function useCurriculumDetail(id: string | undefined) {
  const { toast } = useToast();
  const cacheKey = id ? `curriculum:detail:${id}` : '';
  const cachedData = cacheKey ? getCachedData<CurriculumDetailCacheData>(cacheKey) : undefined;

  const [curriculum, setCurriculum] = useState<FullCurriculum | null>(
    cachedData?.curriculum ?? null
  );
  const [semesters, setSemesters] = useState<CurriculumSemester[]>(cachedData?.semesters ?? []);
  const [isLoading, setIsLoading] = useState<boolean>(!cachedData && Boolean(id));
  const [isActivating, setIsActivating] = useState(false);

  const [allCourses, setAllCourses] = useState<CourseOption[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [selectedYear, setSelectedYear] = useState<number>(1);
  const [removingCourseId, setRemovingCourseId] = useState<number | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [highlightedCourseId, setHighlightedCourseId] = useState<number | null>(null);

  const fetchCurriculum = useCallback(
    async (silent = false) => {
      if (!id || !cacheKey) return;
      const isCached = hasCachedData(cacheKey);
      if (!silent && !isCached) {
        setIsLoading(true);
      }
      try {
        const data = await loadCachedData<CurriculumDetailCacheData>(
          cacheKey,
          async () => {
            const res = await curriculumService.getCurriculumFull(id);
            return {
              curriculum: res.curriculum as FullCurriculum,
              semesters: res.semesters || [],
            };
          },
          silent
        );
        setCurriculum(data.curriculum);
        setSemesters(data.semesters || []);
      } catch {
        toast.error('Error', 'Failed to load curriculum details.');
      } finally {
        setIsLoading(false);
      }
    },
    [id, cacheKey, toast]
  );

  const fetchCourses = useCallback(async (departmentId?: number | null, programId?: number | null) => {
    try {
      const params = new URLSearchParams({ all: 'true' });
      if (departmentId) {
        params.set('department_id', String(departmentId));
      }
      const res = await api.get(`/courses?${params.toString()}`);
      const data: CourseOption[] = Array.isArray(res.data) ? res.data : res.data?.data ?? [];
      setAllCourses(data.filter((course) => (course.program_id ?? null) === (programId ?? null)));
    } catch {
      setAllCourses([]);
    }
  }, []);

  const fetchPrograms = useCallback(async (departmentId?: number | null) => {
    try {
      const params = departmentId ? `?department_id=${departmentId}` : '';
      const res = await api.get(`/programs${params}`);
      const data = Array.isArray(res.data) ? res.data : res.data?.data ?? [];
      setPrograms(data);
    } catch {
      setPrograms([]);
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    const task = window.setTimeout(() => { void fetchCurriculum(); }, 0);
    return () => window.clearTimeout(task);
  }, [id, fetchCurriculum]);

  useLiveRefresh(['curriculum', 'courses'], () => {
    if (id) void fetchCurriculum(true);
  });

  useEffect(() => {
    if (!curriculum) return;
    const task = window.setTimeout(() => {
      void fetchCourses(curriculum.department_id, curriculum.program_id);
      void fetchPrograms(curriculum.department_id);
    }, 0);
    return () => window.clearTimeout(task);
  }, [curriculum, fetchCourses, fetchPrograms]);

  useEffect(() => {
    if (highlightedCourseId) {
      const timer = setTimeout(() => setHighlightedCourseId(null), 2000);
      return () => clearTimeout(timer);
    }
  }, [highlightedCourseId]);

  const addedCourseIds = useMemo(() => {
    const ids = new Set<number>();
    semesters.forEach((t) => t.courses.forEach((c) => ids.add(c.id)));
    return ids;
  }, [semesters]);

  const availableCourses = useMemo(() => {
    return allCourses.filter((c) => !addedCourseIds.has(c.id));
  }, [allCourses, addedCourseIds]);

  const overallStats = useMemo(() => {
    let totalCourses = 0;
    let totalLec = 0;
    let totalLab = 0;
    let totalUnits = 0;
    semesters.forEach((t) => {
      totalCourses += t.courses.length;
      totalLec += t.totals.lec;
      totalLab += t.totals.lab;
      totalUnits += t.totals.tu;
    });
    return { totalCourses, totalLec, totalLab, totalUnits };
  }, [semesters]);

  const yearLevelStats = useMemo(() => yearLevelStatsFor(semesters), [semesters]);

  const currentYearSemesters = useMemo(() => termsForYear(semesters, selectedYear), [semesters, selectedYear]);

  const handleActivate = async () => {
    if (!id) return;
    setIsActivating(true);
    try {
      await curriculumService.updateStatus(Number(id), 'active');
      setCurriculum((prev) => (prev ? { ...prev, status: 'active' } : prev));
      invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
      toast.success('Activated', 'Curriculum is now active.');
    } catch {
      toast.error('Error', 'Failed to activate curriculum.');
    } finally {
      setIsActivating(false);
    }
  };

  const handleAddCourseToSemester = useCallback(
    async (
      coursesInput: CoursePayload[],
      yearLevel: number,
      semester: number,
      onProgress?: (rowId: string, status: 'saving' | 'success' | 'error', errorMsg?: string) => void
    ) => {
      if (!id || !coursesInput || coursesInput.length === 0) return;

      const normalizeCode = (code: string) => code.trim().replace(/\s+/g, ' ').toUpperCase();
      const takenCodes = new Set(
        semesters.flatMap((t) => t.courses.map((c) => normalizeCode(c.code))),
      );

      const candidateRows = coursesInput
        .map((item) => ({
          ...item,
          trimmedCode: item.courseCode.trim(),
          trimmedName: item.courseName.trim(),
        }))
        .filter((item) => item.trimmedCode && item.trimmedName);

      const validRows = candidateRows.filter((item) => {
        const code = normalizeCode(item.trimmedCode);
        if (takenCodes.has(code)) {
          onProgress?.(item.rowId, 'error', `${item.trimmedCode} is already in this curriculum.`);
          return false;
        }
        takenCodes.add(code);
        return true;
      });

      if (validRows.length === 0) return;

      if (onProgress) {
        for (const item of validRows) {
          onProgress(item.rowId, 'saving');
        }
      }

      try {
        const payload = validRows.map((item) => ({
          units: (item.lecUnits ?? 0) + (item.labUnits ?? 0),
          row_id: item.rowId,
          course_code: item.trimmedCode,
          course_name: item.trimmedName,
          course_category: item.courseCategory,
          lecture_hours: item.lecUnits ?? 0,
          lab_hours: item.labUnits ?? 0,
          year_level: yearLevel,
          semester: semester,
        }));

        const res = await api.post(`/curriculum/${id}/courses/batch-create`, {
          courses: payload,
        });

        const results: BatchCreateCourseResult[] = res.data.results || [];
        const successfulNewCourses: CurriculumCourse[] = [];

        for (const resItem of results) {
          const rowId = resItem.row_id;
          const status = resItem.status;
          const errMsg = resItem.message;
          const courseData = resItem.course;

          if (status === 'success') {
            if (onProgress) {
              onProgress(rowId, 'success');
            }
            if (courseData) {
              const exists = allCourses.some((c) => c.id === courseData.id);
              if (!exists) {
                setAllCourses((prev) => [...prev, courseData]);
              }

              const payloadItem = validRows.find((item) => item.rowId === rowId);

              successfulNewCourses.push({
                id: courseData.id,
                code: courseData.course_code,
                title: courseData.course_name,
                category: (courseData.course_category || payloadItem?.courseCategory || 'major') as 'major' | 'minor',
                lec_units: courseData.lecture_hours,
                lab_units: courseData.lab_hours,
                total_units: courseData.units,
                department_id: courseData.department_id ?? null,
              });
            }
          } else {
            if (onProgress) {
              onProgress(rowId, 'error', errMsg || 'Failed to save course.');
            }
          }
        }

        const allFailed = results.length > 0 && results.every((r) => r.status === 'error');
        if (allFailed) {
          toast.error('Error', 'Failed to save courses. Please review individual row errors.');
        } else if (successfulNewCourses.length > 0) {
          setSemesters((prev) => {
            let next: CurriculumSemester[];
            const existingIndex = prev.findIndex((t) => t.year_level === yearLevel && t.semester === semester);
            if (existingIndex >= 0) {
              next = prev.map((t, idx) => {
                if (idx === existingIndex) {
                  const updatedCourses = [...t.courses, ...successfulNewCourses];
                  return {
                    ...t,
                    courses: updatedCourses,
                    totals: {
                      lec: updatedCourses.reduce((sum, c) => sum + c.lec_units, 0),
                      lab: updatedCourses.reduce((sum, c) => sum + c.lab_units, 0),
                      tu: updatedCourses.reduce((sum, c) => sum + c.total_units, 0),
                    },
                  };
                }
                return t;
              });
            } else {
              const newSemester: CurriculumSemester = {
                year_level: yearLevel,
                semester,
                courses: successfulNewCourses,
                totals: {
                  lec: successfulNewCourses.reduce((sum, c) => sum + c.lec_units, 0),
                  lab: successfulNewCourses.reduce((sum, c) => sum + c.lab_units, 0),
                  tu: successfulNewCourses.reduce((sum, c) => sum + c.total_units, 0),
                },
              };
              next = [...prev, newSemester];
            }
            if (cacheKey && curriculum) {
              setCachedData(cacheKey, { curriculum, semesters: next });
            }
            return next;
          });

          setHighlightedCourseId(successfulNewCourses[0].id);
          publishLiveTopics(['curriculum', 'courses', 'schedules']);
          toast.success(
            'Courses Saved',
            `${successfulNewCourses.length} course${successfulNewCourses.length > 1 ? 's' : ''} saved successfully.`
          );
        }
      } catch (err: unknown) {
        const apiError = err as ApiErrorResponse;
        const globalErrMsg = apiError.response?.data?.message || 'Failed to save courses.';
        toast.error('Error', globalErrMsg);
        if (onProgress) {
          for (const item of validRows) {
            onProgress(item.rowId, 'error', globalErrMsg);
          }
        }
      }
    },
    [id, cacheKey, allCourses, curriculum, semesters, toast]
  );

  const handleRemoveCourse = useCallback(
    async (courseId: number, courseCode: string) => {
      if (!id) return;
      setIsRemoving(true);

      setSemesters((prev) => {
        const next = prev
          .map((t) => {
            const updatedCourses = t.courses.filter((c) => c.id !== courseId);
            return {
              ...t,
              courses: updatedCourses,
              totals: {
                lec: updatedCourses.reduce((sum, c) => sum + c.lec_units, 0),
                lab: updatedCourses.reduce((sum, c) => sum + c.lab_units, 0),
                tu: updatedCourses.reduce((sum, c) => sum + c.total_units, 0),
              },
            };
          })
          .filter((t) => t.courses.length > 0 || t.year_level === selectedYear);

        if (cacheKey && curriculum) {
          setCachedData(cacheKey, { curriculum, semesters: next });
        }
        return next;
      });

      setRemovingCourseId(null);

      try {
        await curriculumService.detachCourse(id, courseId);
        invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
        toast.success('Course Removed', `${courseCode} removed from curriculum.`);
      } catch (error) {
        toast.error('Error', apiErrorMessage(error, 'Failed to remove course.'));
        fetchCurriculum(true);
      } finally {
        setIsRemoving(false);
      }
    },
    [id, selectedYear, cacheKey, curriculum, toast, fetchCurriculum]
  );

  const handleEditCourse = useCallback(
    async (data: {
      courseId: number;
      courseCode: string;
      courseName: string;
      courseCategory: 'major' | 'minor';
      lecUnits: number;
      labUnits: number;
      programId?: number | null;
    }) => {
      if (!id) return;
      const { courseId, courseCode, courseName, courseCategory, lecUnits, labUnits } = data;
      const programId = data.programId ?? null;
      const totalUnits = lecUnits + labUnits;
      const normalizeCode = (code: string) => code.replace(/\s+/g, ' ').trim().toUpperCase();
      const normalizedCode = normalizeCode(courseCode);
      const currentSemester = semesters.find((t) => t.courses.some((c) => c.id === courseId));
      const currentCourse = currentSemester?.courses.find((course) => course.id === courseId);
      const codeIsAlreadyAdded = semesters.some((semester) => semester.courses.some(
        (course) => course.id !== courseId && normalizeCode(course.code) === normalizedCode,
      ));
      if (codeIsAlreadyAdded) {
        toast.error('Error', `${normalizedCode} is already added to this curriculum.`);
        return;
      }

      const existingCourse = currentCourse && normalizeCode(currentCourse.code) === normalizedCode
        ? undefined
        : allCourses.find((course) => course.id !== courseId && normalizeCode(course.course_code) === normalizedCode);
      if (existingCourse && currentSemester) {
        setSemesters((prev) => {
          const next = prev.map((semester) => {
            if (!semester.courses.some((course) => course.id === courseId)) {
              return semester;
            }

            const updatedCourses = semester.courses.map((course) =>
              course.id === courseId
                ? {
                    id: existingCourse.id,
                    code: existingCourse.course_code,
                    title: existingCourse.course_name,
                    category: (existingCourse.course_category || 'major') as 'major' | 'minor',
                    lec_units: existingCourse.lecture_hours,
                    lab_units: existingCourse.lab_hours,
                    total_units: existingCourse.units,
                    department_id: existingCourse.department_id ?? null,
                    program_id: existingCourse.program_id ?? null,
                  }
                : course
            );

            return {
              ...semester,
              courses: updatedCourses,
              totals: {
                lec: updatedCourses.reduce((sum, course) => sum + course.lec_units, 0),
                lab: updatedCourses.reduce((sum, course) => sum + course.lab_units, 0),
                tu: updatedCourses.reduce((sum, course) => sum + course.total_units, 0),
              },
            };
          });

          if (cacheKey && curriculum) {
            setCachedData(cacheKey, { curriculum, semesters: next });
          }

          return next;
        });

        try {
          await curriculumService.attachCourse(id, existingCourse.id, currentSemester.year_level, currentSemester.semester, courseId);
          invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
          toast.success('Course Updated', `${normalizedCode} linked successfully.`);
        } catch (error) {
          toast.error('Error', apiErrorMessage(error, 'Failed to update course.'));
          fetchCurriculum(true);
        }

        return;
      }

      setSemesters((prev) => {
        const next = prev.map((t) => {
          const courseIdx = t.courses.findIndex((c) => c.id === courseId);
          if (courseIdx >= 0) {
            const updatedCourses = t.courses.map((c) =>
              c.id === courseId
                ? {
                    ...c,
                    code: courseCode,
                    title: courseName,
                    category: courseCategory,
                    lec_units: lecUnits,
                    lab_units: labUnits,
                    total_units: totalUnits,
                    program_id: programId,
                    // The server keeps the placement's hours per unit and recalculates its minutes.
                    hours: hoursForUnits(c.hours, lecUnits, labUnits),
                  }
                : c
            );
            return {
              ...t,
              courses: updatedCourses,
              totals: {
                lec: updatedCourses.reduce((sum, c) => sum + c.lec_units, 0),
                lab: updatedCourses.reduce((sum, c) => sum + c.lab_units, 0),
                tu: updatedCourses.reduce((sum, c) => sum + c.total_units, 0),
              },
            };
          }
          return t;
        });

        if (cacheKey && curriculum) {
          setCachedData(cacheKey, { curriculum, semesters: next });
        }
        return next;
      });

      setAllCourses((prev) =>
        prev.map((c) =>
          c.id === courseId
            ? {
                ...c,
                course_code: courseCode,
                course_name: courseName,
                lecture_hours: lecUnits,
                lab_hours: labUnits,
                units: totalUnits,
                program_id: programId,
              }
            : c
        )
      );

      try {
        await api.put(`/courses/${courseId}`, {
          course_code: normalizedCode,
          course_name: courseName,
          course_category: courseCategory,
          lecture_hours: lecUnits,
          lab_hours: labUnits,
          units: totalUnits,
          room_type_required: labUnits > 0 ? 'laboratory' : 'lecture',
          program_id: programId,
        });
        invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
        toast.success('Course Updated', `${courseCode} updated successfully.`);
      } catch (error) {
        toast.error('Error', apiErrorMessage(error, 'Failed to update course.'));
        fetchCurriculum(true);
      }
    },
    [id, cacheKey, curriculum, semesters, allCourses, toast, fetchCurriculum]
  );

  const handleCourseHoursSaved = useCallback(
    (courseId: number, hours: CurriculumCourseHours) => {
      setSemesters((prev) => {
        const next = prev.map((semester) =>
          semester.courses.some((course) => course.id === courseId)
            ? { ...semester, courses: semester.courses.map((course) => (course.id === courseId ? { ...course, hours } : course)) }
            : semester
        );
        if (cacheKey && curriculum) {
          setCachedData(cacheKey, { curriculum, semesters: next });
        }
        return next;
      });
      setHighlightedCourseId(courseId);
      invalidateCacheGroups('curriculum', 'courses', 'schedules', 'dashboards');
    },
    [cacheKey, curriculum]
  );

  return {
    curriculum,
    semesters,
    isLoading,
    isActivating,
    availableCourses,
    programs,
    selectedYear,
    setSelectedYear,
    removingCourseId,
    setRemovingCourseId,
    isRemoving,
    highlightedCourseId,
    overallStats,
    yearLevelStats,
    currentYearSemesters,
    handleActivate,
    handleAddCourseToSemester,
    handleEditCourse,
    handleRemoveCourse,
    handleCourseHoursSaved,
  };
}
