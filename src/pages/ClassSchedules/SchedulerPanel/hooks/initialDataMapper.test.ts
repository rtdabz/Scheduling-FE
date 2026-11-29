import { describe, expect, it } from "vitest";
import { generatedScheduleSectionId, mapApiScheduleToItem, mapApiSchedulesWithSignatories, mapInitialData, type InitialDataResponse } from "./initialDataMapper";
import type { ApiCourseRecord, ApiScheduleRecord } from "../types";
import { coursesForSection } from "../sectionCourses";

const course = (overrides: Partial<ApiCourseRecord> = {}): ApiCourseRecord => ({
  id: 10,
  course_code: "GEC 101",
  course_name: "Understanding the Self",
  units: 3,
  course_category: "minor",
  semester: "1st",
  department_id: 1,
  department: { department_code: "IT", department_name: "Information Technology" },
  year_level: 1,
  room_type_required: "lecture",
  status: "active",
  ...overrides
});

const payload = (courses: ApiCourseRecord[]): InitialDataResponse => ({
  active_semester: null,
  rooms: [],
  courses,
  faculties: [],
  sections: [],
  schedules: [],
  departments: [],
  users: [],
  time_grid: null
});

const mapCourse = (record: ApiCourseRecord) =>
  mapInitialData(payload([record]), { isVpaa: true }).subjects[0];

describe("delegated course visibility", () => {
  it('preserves the offering section program independently of course ownership', () => {
    const record = {
      id: 1, semester_id: 1, department_id: 1, program_id: 8, course_id: 128, section_id: 9,
      room_id: null, day: 'Monday', start_time: '08:00', end_time: '09:30', status: 'approved',
      section: { section_name: 'BSCD 1A', program_id: 9 },
    } as ApiScheduleRecord;
    expect(mapApiScheduleToItem(record).programId).toBe(9);
    expect(mapApiScheduleToItem({ ...record, section: null }).programId).toBe(8);
  });

  it("keeps retained timetable metadata out of scheduling choices and preserves explicit instructor visibility", () => {
    const data = payload([]);
    data.active_semester = { id: 1, semester: '1st', academic_year: '2026-2027', is_active: true };
    data.schedule_course_references = [course()];
    data.schedules = [{
      id: 7, semester_id: 1, department_id: 1, course_id: 10, section_id: 1, room_id: null,
      day: "Monday", start_time: "08:00", end_time: "11:00", status: "faculty_assignment",
      instructor_assignment_visible: false,
    }];
    const mapped = mapInitialData(data, { isVpaa: false, userDepartmentId: 1 });
    expect(mapped.subjects[0]).toMatchObject({ id: "10", delegatedOnly: true });
    expect(mapped.schedules[0]).toMatchObject({ id: "7", instructorAssignmentVisible: false });
    expect(coursesForSection({ id: "1", name: "BAS 1A", departmentId: 1, programId: 8, yearLevel: 1, semester: "1st", semesterId: 1, status: "active" }, mapped.subjects)).toEqual([]);
  });

  it('ignores timetable rows when the response has no active semester', () => {
    const data = payload([]);
    data.schedules = [{
      id: 7, semester_id: 1, department_id: 1, course_id: 10, section_id: 1, room_id: null,
      day: 'Monday', start_time: '08:00', end_time: '09:00', status: 'draft',
    }];
    data.schedule_occupancy = data.schedules;
    const mapped = mapInitialData(data, { isVpaa: false, userDepartmentId: 1 });

    expect(mapped.schedules).toEqual([]);
    expect(mapped.occupancy).toEqual([]);
  });

  it("replaces read-only references with offered courses after the missing-head exception restores visibility", () => {
    const data = payload([course()]);
    data.schedule_course_references = [course({ delegated_only: true })];
    const mapped = mapInitialData(data, { isVpaa: false, userDepartmentId: 1 });
    expect(mapped.subjects).toHaveLength(1);
    expect(mapped.subjects[0].delegatedOnly).toBe(false);
  });
});

describe("mapInitialData curriculum placements", () => {
  it("keeps every curriculum's placement so each section reads its own", () => {
    const subject = mapCourse(course({
      curriculum_placements: [
        { curriculum_id: 19, year_level: "1", semester: "1st" },
        { curriculum_id: "23", year_level: 2, semester: "1st" },
      ],
    }));

    expect(subject.curriculumPlacements).toEqual([
      { curriculumId: 19, yearLevel: 1, semester: "1st" },
      { curriculumId: 23, yearLevel: 2, semester: "1st" },
    ]);
  });

  it("leaves placements unknown when the payload has none", () => {
    expect(mapCourse(course()).curriculumPlacements).toBeUndefined();
  });
});

describe("mapInitialData teaching college", () => {
  it("keeps a GEC subject with the college that owns it when nothing is delegated", () => {
    const subject = mapCourse(course());

    expect(subject.teachingDepartmentId).toBe(1);
    expect(subject.teachingDepartmentCode).toBe("IT");
  });

  it("prefers the delegated college over the owner", () => {
    // The requirement #3 case: IT owns GEC 101, CAS teaches it. The eligibility
    // check reads `teachingDepartmentId`, so the override has to land there or the
    // picker goes on offering IT staff.
    const subject = mapCourse(course({
      teaching_department_id: 3,
      teaching_department: { department_code: "CAS", department_name: "College of Arts and Sciences" }
    }));

    expect(subject.teachingDepartmentId).toBe(3);
    expect(subject.teachingDepartmentCode).toBe("CAS");
    expect(subject.teachingDepartmentName).toBe("College of Arts and Sciences");
    // The owner is still recorded — it is who offers the course, just not who teaches it.
    expect(subject.departmentId).toBe(1);
  });

  it("delegates a non-GEC minor that no college would otherwise teach", () => {
    const subject = mapCourse(course({
      course_code: "PATH FIT 1",
      department_id: null,
      department: null,
      teaching_department_id: 3,
      teaching_department: { department_code: "CAS", department_name: "College of Arts and Sciences" }
    }));

    expect(subject.teachingDepartmentId).toBe(3);
    expect(subject.teachingDepartmentCode).toBe("CAS");
  });

  it("leaves a shared minor open to every college with no delegation", () => {
    const subject = mapCourse(course({
      course_code: "PATH FIT 1",
      department_id: null,
      department: null
    }));

    expect(subject.teachingDepartmentId).toBeNull();
    expect(subject.teachingDepartmentCode).toBeUndefined();
  });

  it("carries no teaching college on a major", () => {
    // Majors are held to their own department and program instead, and the server
    // refuses to store an override on one.
    const subject = mapCourse(course({ course_code: "IT 101", course_category: "major" }));

    expect(subject.teachingDepartmentId).toBeNull();
  });
});

describe("generatedScheduleSectionId", () => {
  const schedule = (id: number, sectionId: number): ApiScheduleRecord => ({
    id,
    semester_id: 1,
    department_id: 2,
    course_id: id + 20,
    section_id: sectionId,
    room_id: 3,
    day: "Monday",
    start_time: "07:00:00",
    end_time: "10:00:00",
    status: "draft",
  });
  const generated = [
    mapApiScheduleToItem(schedule(1, 10)),
    mapApiScheduleToItem(schedule(2, 11)),
  ];

  it("shows a revoked grant's roomless online meeting as Online with its status unchanged", () => {
    const mapped = mapApiScheduleToItem({ ...schedule(1, 10), room_id: null, room: null, mode: "online", status: "finalized" });

    expect(mapped).toMatchObject({ roomId: "online", roomName: "Online", mode: "online", status: "finalized" });
  });

  it("keeps inline approval evidence when the response has no submission lookup", () => {
    const signatories = {
      prepared: [{ name: "Former Secretary", title: "Department Secretary" }],
      reviewed: { name: "Former Dean", title: "Dean" },
      recommended: { name: "Former VPAA", title: "VPAA" },
      approved: { name: "Former President", title: "College President" },
      frozen: true,
    };
    const creatorIdentity = { id: 17, name: "Original Creator", role: "secretary" };
    const record = { ...schedule(1, 10), signatories, created_by: 17, creator_identity: creatorIdentity };

    expect(mapApiScheduleToItem(record)).toMatchObject({ signatories, createdById: 17, creatorIdentity });
    expect(mapApiSchedulesWithSignatories([record], undefined)[0].signatories).toEqual(signatories);
    expect(mapApiScheduleToItem({ ...record, signatories: null }).signatories).toBeNull();
    expect(mapApiScheduleToItem(schedule(2, 10)).signatories).toBeUndefined();
    expect(mapApiScheduleToItem({ ...record, created_by: null, creator_identity: null })).toMatchObject({ createdById: null, creatorIdentity: null });
    expect(mapApiScheduleToItem(schedule(2, 10)).creatorIdentity).toBeUndefined();
    expect(mapApiScheduleToItem(schedule(2, 10)).createdById).toBeUndefined();
  });

  it("keeps a selected section included in the generated result", () => {
    expect(generatedScheduleSectionId("11", generated)).toBe("11");
  });

  it("selects the first generated section when the current timetable is outside the result", () => {
    expect(generatedScheduleSectionId("99", generated)).toBe("10");
  });
});
