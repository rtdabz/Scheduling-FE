import type jsPDF from "jspdf";
import type { RowInput } from "jspdf-autotable";
import tccLogo from "../../../assets/logo.jpg";
import municipalLogo from "../../../assets/municipal-logo.png";
import type { ApiDepartmentRecord, ScheduleItem, ScheduleSignatories, Section, Semester, UserSummary } from "./types";
import { fetchInstitutionSettings, type InstitutionSettings } from "../../../lib/institutionSettings";
import { formatTime12h } from "../../../lib/timeGrid";
import { programName } from "../../../lib/programLabel";
import {
  buildPrintSemesterTitle,
  getFullDayName,
  groupPrintMeetings,
  type PrintMeetingGroup,
} from "./printScheduleFormat";
import { registerSystemPdfFonts } from "./fonts/systemPdfFonts";
import { buildExportFilename } from "../../../lib/exportFile";
import { loadCorsImage } from "../../../lib/loadCorsImage";

export interface SchedulePdfInput {
  sections: Section[];
  allSchedules: ScheduleItem[];
  selectedSectionId: string;
  departments: ApiDepartmentRecord[];
  users: UserSummary[];
  activeSemester: Semester | null;
  printAllSections?: boolean;
  courseAddition?: boolean;
  deanOnlyApproval?: boolean;
  /**
   * The officials recorded for this exact document (a submission or a history entry). When omitted, each
   * printed row signs with the officials recorded on its own submission, and unsigned drafts with the
   * officials in office now.
   */
  signatories?: ScheduleSignatories | null;
  /** History must never substitute today's officials for missing recorded names. */
  historicalDocument?: boolean;
  historyVersionLabel?: string;
}

export const getSchedulePdfFilename = (input: SchedulePdfInput): string => {
  const activeSection = input.sections.find((section) => section.id === input.selectedSectionId);
  const sections = input.activeSemester
    ? input.sections.filter((section) => Number(section.semesterId) === Number(input.activeSemester?.id))
    : input.sections;
  const departmentIds = !input.printAllSections && activeSection
    ? [activeSection.departmentId]
    : [...new Set(sections.map((section) => section.departmentId))];
  const department = departmentIds.length === 1
    ? input.departments.find((entry) => Number(entry.id) === Number(departmentIds[0]))
    : null;
  return buildExportFilename('pdf', input.courseAddition ? 'course-addition' : 'class-schedule', input.historyVersionLabel,
    department?.department_code || department?.department_name || (departmentIds.length > 1 ? 'all-departments' : 'department'),
    input.activeSemester?.academic_year, input.activeSemester?.semester);
};

interface AutoTableDocument extends jsPDF {
  lastAutoTable: {
    finalY: number;
  };
}

interface JsPdfDocumentWithPageInfo extends jsPDF {
  internal: jsPDF["internal"] & {
    getNumberOfPages: () => number;
  };
}

const PAGE_TOP_Y = 15;
const PAGE_FOOTER_Y = 192;
const CONTENT_BOTTOM_Y = 185;
const MIN_SECTION_START_SPACE = 28;
const PREPARED_TITLE = "Schedule preparer";
const REVIEWED_TITLE = "Dean";
const RECOMMENDED_TITLE = "Vice-President for Academic Affairs";

type SignatorySlot = { name: string; title: string };

/** Distinct names in print order, joined the way the signature block shows shared slots. */
const joinNames = (names: string[], uppercase = true): string =>
  [...new Set(names.map((name) => (uppercase ? name.trim().toUpperCase() : name.trim())).filter(Boolean))].join(" / ");

const slotFrom = (slots: Array<SignatorySlot | null | undefined>, fallbackTitle: string, uppercase = true): SignatorySlot => {
  const present = slots.filter((slot): slot is SignatorySlot => Boolean(slot));
  return { name: joinNames(present.map((slot) => slot.name), uppercase), title: present.find((slot) => slot.title)?.title ?? fallbackTitle };
};

const absoluteAssetUrl = (asset: string): string =>
  asset.startsWith("data:") || asset.startsWith("http:") || asset.startsWith("https:")
    ? asset
    : `${window.location.origin}${asset.startsWith("/") ? "" : "/"}${asset}`;

const loadImgSafe = (url: string): Promise<HTMLImageElement | null> => loadCorsImage(url);

type AutoTable = typeof import("jspdf-autotable").default;
type PdfFonts = { hasSans: boolean; hasDisplay: boolean };

export async function buildSchedulePdf(input: SchedulePdfInput): Promise<Blob> {
  return buildSchedulesPdf([input]);
}

/** The sections a document prints, in print order: program, then year level, then section name. */
function orderedTargetSections({ sections, selectedSectionId, activeSemester, printAllSections = false }: SchedulePdfInput): Section[] {
  const activeSection = sections.find((section) => section.id === selectedSectionId);
  const activeSemesterSections = activeSemester
    ? sections.filter((section) => Number(section.semesterId) === Number(activeSemester.id))
    : sections;
  const unfilteredSections = printAllSections
    ? activeSemesterSections
    : activeSection
    ? activeSemesterSections.filter((section) => section.departmentId === activeSection.departmentId)
    : activeSemesterSections;

  const programSortKey = (section: Section) => (section.programCode ?? section.programName ?? "").toUpperCase();
  return [...unfilteredSections].sort((a, b) => {
    const programOrder = programSortKey(a).localeCompare(programSortKey(b));
    if (programOrder !== 0) {
      return programOrder;
    }
    const yearA = Number(a.yearLevel) || 0;
    const yearB = Number(b.yearLevel) || 0;
    if (yearA !== yearB) {
      return yearA - yearB;
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Several schedule documents in one PDF, e.g. one per department. Every section starts on a new page
 * with its own letterhead and table. Each document ends with one signature block and has its own page numbering.
 */
export async function buildSchedulesPdf(inputs: SchedulePdfInput[]): Promise<Blob> {
  const [{ default: PdfDocument }, { default: table }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new PdfDocument({ orientation: "landscape", format: "a4" });
  const fonts = registerSystemPdfFonts(doc);
  const pageCount = () => (doc as JsPdfDocumentWithPageInfo).internal.getNumberOfPages();
  const ranges: Array<{ first: number; last: number; version?: string }> = [];
  let drawnAny = false;
  for (const input of inputs) {
    const documentSections = orderedTargetSections(input);
    const sectionIds: Array<string | undefined> = documentSections.map((section) => section.id);
    if (sectionIds.length === 0) sectionIds.push(undefined);
    let first = 0;
    for (const [index, sectionId] of sectionIds.entries()) {
      if (drawnAny) doc.addPage();
      drawnAny = true;
      if (!first) first = pageCount();
      await drawSchedule(doc, table, fonts, input, sectionId, index === sectionIds.length - 1 ? documentSections : null);
    }
    ranges.push({ first, last: pageCount(), version: input.historyVersionLabel });
  }
  ranges.forEach(({ first, last, version }) => {
    for (let page = first; page <= last; page++) drawFooter(doc, fonts, page, page - first + 1, last - first + 1, version);
  });
  return doc.output("blob");
}

async function drawSchedule(doc: jsPDF, table: AutoTable, { hasSans, hasDisplay }: PdfFonts, input: SchedulePdfInput,
  pageSectionId: string | undefined, signatureSections: Section[] | null): Promise<void> {
  const {
    sections,
    allSchedules,
    selectedSectionId,
    departments,
    users,
    activeSemester,
    signatories: recordedSignatories = null,
    historicalDocument = false,
  } = input;
  const pageSection = pageSectionId ? sections.find((section) => section.id === pageSectionId) : undefined;
  // Each section's letterhead names its own department.
  const printAllSections = !pageSection && (input.printAllSections ?? false);
  const activeSection = pageSection ?? sections.find((section) => section.id === selectedSectionId);
  const activeDepartment = departments.find((department) => Number(department.id) === Number(activeSection?.departmentId));

  const targetSections = pageSection ? [pageSection] : orderedTargetSections(input);

  const programTitleOf = (section: Section): string | null => {
    if (section.programId == null) return null;
    return programName(
      { name: section.programName, major: section.programMajor },
      section.programCode ?? "",
    ).toUpperCase() || null;
  };
  const printedProgramIds = Array.from(new Set(targetSections.map((section) => section.programId ?? null)));
  const singleProgramId = printedProgramIds.length === 1 ? printedProgramIds[0] : null;
  const singleProgramTitle = singleProgramId !== null && targetSections[0] ? programTitleOf(targetSections[0]) : null;
  // Signatories of a submitted schedule are the officials recorded by the approval workflow, so replacing
  // an official or renaming their account never rewrites a past schedule. Only rows not yet submitted
  // (drafts, or a recalled schedule back in revision) sign with the officials in office now.
  const sectionProgramIds = new Map((signatureSections ?? []).map((section) => [section.id, section.programId ?? null]));
  const printedSchedules = allSchedules.filter((schedule) => sectionProgramIds.has(schedule.sectionId));
  const recordedFor = (schedule: ScheduleItem): ScheduleSignatories | null => recordedSignatories ?? schedule.signatories ?? null;
  const unsignedSchedules = historicalDocument ? [] : printedSchedules.filter((schedule) => !recordedFor(schedule) && ["draft", "completed", "revision"].includes(schedule.status));
  const missingHistory = printedSchedules.some((schedule) => !recordedFor(schedule) && !unsignedSchedules.includes(schedule));
  const unknownSlot: SignatorySlot | null = missingHistory ? { name: "Not recorded", title: "" } : null;
  const signedSets = recordedSignatories
    ? [recordedSignatories]
    : [...new Set(printedSchedules.map(recordedFor).filter((set): set is ScheduleSignatories => Boolean(set)))];
  // Current officials stand in only when something printed has no recorded signatories.
  const needsCurrentOfficials = signatureSections !== null && !historicalDocument && (printedSchedules.length === 0 || unsignedSchedules.length > 0);
  // Creation snapshots remain usable after the creator is deactivated or changes roles.
  const currentPreparersOf = (programId: number | null): string[] => {
    return unsignedSchedules
      .filter((schedule) => sectionProgramIds.get(schedule.sectionId) === programId)
      .map((schedule) => schedule.creatorIdentity?.name?.trim() || "Not recorded");
  };
  const recordedPreparersOf = (programId: number | null): string[] => signedSets.flatMap((set) => {
    const forProgram = set.prepared.filter((entry) => (entry.program_id ?? null) === programId);
    return (forProgram.length ? forProgram : recordedSignatories ? set.prepared : []).map((entry) => entry.name);
  });
  const preparedByName = joinNames([...new Set(sectionProgramIds.values())].flatMap((programId) => {
    const recorded = recordedPreparersOf(programId);
    if (printedSchedules.some((schedule) => sectionProgramIds.get(schedule.sectionId) === programId && !recordedFor(schedule) && !unsignedSchedules.includes(schedule))) recorded.push("Not recorded");
    const hasUnsigned = unsignedSchedules.some((schedule) => sectionProgramIds.get(schedule.sectionId) === programId);
    return hasUnsigned || (printedSchedules.length === 0 && needsCurrentOfficials)
      ? [...recorded, ...currentPreparersOf(programId)] : recorded;
  }));
  const creatorTitles: Record<string, string> = { secretary: "Program Head/Secretary", director: "Director", program_head: "Program Head", dean: "Dean", vpaa: "Vice-President for Academic Affairs" };
  const preparedByTitle = [...new Set([
    ...signedSets.flatMap((set) => set.prepared).map((entry) => entry.title),
    ...unsignedSchedules.map((schedule) => creatorTitles[schedule.creatorIdentity?.role ?? ""]),
  ].filter(Boolean))].join(" / ") || PREPARED_TITLE;
  const departmentLogoUrl = activeDepartment?.logo || null;
  const departmentTitle = (() => {
    const name = printAllSections ? "ALL DEPARTMENTS" : (activeDepartment?.department_name?.trim() || "INFORMATION TECHNOLOGY");
    return /^college\s+of\s+/i.test(name) ? name.toUpperCase() : `COLLEGE OF ${name.toUpperCase()}`;
  })();

  const [logoImg, muniImg, departmentImg, settings] = await Promise.all([
    loadImgSafe(absoluteAssetUrl(tccLogo)),
    loadImgSafe(absoluteAssetUrl(municipalLogo)),
    departmentLogoUrl ? loadImgSafe(departmentLogoUrl) : Promise.resolve(null),
    needsCurrentOfficials ? fetchInstitutionSettings() : Promise.resolve<InstitutionSettings | null>(null),
  ]);

  const signatureDepartments = new Set((signatureSections ?? []).map((section) => Number(section.departmentId)));
  const currentDean = joinNames(users.filter((user) => user.is_active !== false && user.is_active !== 0
    && user.role?.toLowerCase() === "dean" && signatureDepartments.has(Number(user.department_id))).map((user) => user.name ?? ""));
  const currentVpaa = users.find((user) => user.is_active !== false && user.is_active !== 0 && user.role?.toLowerCase() === "vpaa")?.name?.trim();
  const current = (name: string | null | undefined, title: string): SignatorySlot | null =>
    needsCurrentOfficials && name ? { name, title } : null;
  // A printout carrying any unsubmitted edit is not an approved document yet, so the Dean, VPAA and
  // President sign as they are now. Only a fully submitted printout keeps the officials it recorded.
  const officialSets = unsignedSchedules.length > 0 ? [] : signedSets;
  const unknownOfficial = unsignedSchedules.length > 0 ? null : unknownSlot;
  const reviewed = slotFrom([...officialSets.map((set) => set.reviewed), unknownOfficial, current(currentDean, REVIEWED_TITLE)], REVIEWED_TITLE);
  const recommended = slotFrom([...officialSets.map((set) => set.recommended), unknownOfficial, current(currentVpaa, RECOMMENDED_TITLE)], RECOMMENDED_TITLE);
  const approved = slotFrom(
    [...officialSets.map((set) => set.approved), unknownOfficial, needsCurrentOfficials && settings ? { name: settings.president_name, title: settings.president_title } : null],
    officialSets.find((set) => set.approved?.title)?.approved?.title ?? (needsCurrentOfficials ? settings?.president_title ?? "" : "College President"),
    // The President is printed exactly as entered in Document Signatories.
    false,
  );
  const signatories = [
    { label: "Prepared by:", name: preparedByName, role: preparedByTitle },
    ...(input.deanOnlyApproval
      ? [{ label: "Approved by:", name: reviewed.name, role: reviewed.title }]
      : [
          { label: "Reviewed by:", name: reviewed.name, role: reviewed.title },
          { label: "Recommended by:", name: recommended.name, role: recommended.title },
          { label: "Approved by:", name: approved.name, role: approved.title },
        ]),
  ].map((slot) => ({ ...slot, name: slot.name || (needsCurrentOfficials ? "" : "Not recorded") }));
  const setFont = (style: "normal" | "bold" | "italic", family: "sans" | "display" = "sans") => {
    const target = family === "display" && hasDisplay
      ? "PlayfairDisplay"
      : hasSans
      ? "DMSans"
      : "Helvetica";
    try {
      doc.setFont(target, style);
    } catch {
      doc.setFont("Helvetica", style);
    }
  };

  let logoWidth = 22;
  let logoHeight = 22;
  if (logoImg) {
    const ar = logoImg.naturalWidth / logoImg.naturalHeight;
    if (ar > 1) {
      logoWidth = 22 * ar;
    } else {
      logoHeight = 22 / ar;
    }
    doc.addImage(logoImg, "JPEG", 25, 13, logoWidth, logoHeight);
  }

  let muniWidth = 32;
  let muniHeight = 32;
  if (muniImg) {
    const ar = muniImg.naturalWidth / muniImg.naturalHeight;
    if (ar > 1) {
      muniWidth = 32 * ar;
    } else {
      muniHeight = 32 / ar;
    }
    const muniY = 24 - muniHeight / 2;
    doc.addImage(muniImg, "PNG", 246 - muniWidth, muniY, muniWidth, muniHeight);
  }

  setFont("normal", "sans");
  doc.setFontSize(9);
  doc.setTextColor(85, 85, 85);
  doc.text("Republic of the Philippines", 148.5, 14, { align: "center" });
  doc.text("Province of Misamis Oriental", 148.5, 17.5, { align: "center" });

  setFont("bold", "sans");
  doc.text("Municipality of Tagoloan", 148.5, 21, { align: "center" });

  setFont("bold", "display");
  doc.setFontSize(13);
  doc.setTextColor(123, 12, 23);
  doc.text("TAGOLOAN COMMUNITY COLLEGE", 148.5, 26.5, { align: "center" });

  setFont("bold", "sans");
  doc.setFontSize(9);
  doc.setTextColor(51, 51, 51);
  doc.text("Baluarte, Tagoloan, Misamis Oriental", 148.5, 31.5, { align: "center" });

  setFont("italic", "sans");
  doc.setFontSize(10);
  doc.setTextColor(26, 86, 219);
  doc.text("tccadmin@tcc.edu.ph", 148.5, 35.5, { align: "center" });

  const linkWidth = doc.getTextWidth("tccadmin@tcc.edu.ph");
  doc.setDrawColor(26, 86, 219);
  doc.setLineWidth(0.2);
  doc.line(148.5 - linkWidth / 2, 36.2, 148.5 + linkWidth / 2, 36.2);

  setFont("normal", "sans");
  doc.setFontSize(8);
  doc.setTextColor(85, 85, 85);
  doc.text("Member: Association of Local Colleges & Universities (ALCU)", 148.5, 39.5, { align: "center" });

  const fullText = "Member: Association of Local Colleges & Universities Commission on Accreditation";
  doc.text(fullText, 148.5, 43, { align: "center" });

  const totalWidth = doc.getTextWidth(fullText);
  const memberLabelWidth = doc.getTextWidth("Member: ");
  const underlineWidth = totalWidth - memberLabelWidth;
  const underlineStartX = 148.5 - totalWidth / 2 + memberLabelWidth;

  doc.setDrawColor(85, 85, 85);
  doc.setLineWidth(0.2);
  doc.line(underlineStartX, 43.7, underlineStartX + underlineWidth, 43.7);

  if (departmentImg) {
    const maxSize = 24;
    const aspectRatio = departmentImg.naturalWidth / departmentImg.naturalHeight;
    const departmentWidth = aspectRatio >= 1 ? maxSize : maxSize * aspectRatio;
    const departmentHeight = aspectRatio >= 1 ? maxSize / aspectRatio : maxSize;
    doc.addImage(
      departmentImg,
      departmentLogoUrl?.match(/image\/jpe?g|\.jpe?g(?:$|\?)/i) ? "JPEG" : "PNG",
      261 - departmentWidth / 2,
      24 - departmentHeight / 2,
      departmentWidth,
      departmentHeight,
    );
  } else {
    doc.setDrawColor(204, 204, 204);
    doc.setLineWidth(0.4);
    doc.setLineDashPattern([2, 2], 0);
    doc.ellipse(261, 24, 11, 11, "S");
    doc.setLineDashPattern([], 0);
    doc.setFont("Helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(187, 187, 187);
    doc.text("Dept\nLogo", 261, 22.5, { align: "center" });
  }

  doc.setDrawColor(123, 12, 23);
  doc.setLineWidth(0.8);
  doc.line(15, 46, 282, 46);

  let currentY = 49;

  doc.setFillColor(123, 12, 23);
  doc.rect(15, currentY, 267, 7, "F");

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.line(15, currentY, 15, currentY + 7);
  doc.line(282, currentY, 282, currentY + 7);

  setFont("bold", "display");
  doc.setFontSize(13);
  doc.setTextColor(255, 255, 255);
  doc.setDrawColor(201, 149, 42);
  doc.setLineWidth(0.15);
  doc.text(departmentTitle, 148.5, currentY + 5, { align: "center" });
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  currentY += 7;

  if (singleProgramTitle) {
    doc.setFillColor(255, 255, 255);
    doc.rect(15, currentY, 267, 6);
    setFont("bold", "sans");
    doc.setFontSize(10);
    doc.setTextColor(123, 12, 23);
    doc.text(singleProgramTitle, 148.5, currentY + 4.5, { align: "center" });
    currentY += 6;
  }

  doc.setFillColor(255, 255, 255);
  doc.rect(15, currentY, 267, 6);
  setFont("bold", "sans");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text(buildPrintSemesterTitle(activeSemester), 148.5, currentY + 4.5, { align: "center" });

  currentY += 6;

  if (input.courseAddition) {
    setFont("bold", "sans");
    doc.setFontSize(10);
    doc.setTextColor(123, 12, 23);
    doc.text("COURSE ADDITION", 148.5, currentY + 4.5, { align: "center" });
    currentY += 6;
  }

  let previousProgramId: number | null | undefined;
  targetSections.forEach((section) => {
    const sectionProgramId = section.programId ?? null;
    const startsProgramGroup = printedProgramIds.length > 1 && sectionProgramId !== previousProgramId;
    previousProgramId = sectionProgramId;

    if (currentY + MIN_SECTION_START_SPACE + (startsProgramGroup ? 6 : 0) > CONTENT_BOTTOM_Y) {
      doc.addPage();
      currentY = PAGE_TOP_Y;
    }

    if (startsProgramGroup) {
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.4);
      doc.setFillColor(123, 12, 23);
      doc.rect(15, currentY, 267, 6, "FD");
      setFont("bold", "sans");
      doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      doc.text(programTitleOf(section) ?? "NO PROGRAM", 148.5, currentY + 4.5, { align: "center" });
      currentY += 6;
    }

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    doc.setFillColor(255, 255, 255);
    doc.rect(15, currentY, 267, 6);
    setFont("bold", "sans");
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    doc.text(section.name, 148.5, currentY + 4.5, { align: "center" });

    currentY += 6;

    const sectionSchedules = allSchedules.filter((s) => s.sectionId === section.id);
    const schedulesBySubject = new Map<string, ScheduleItem[]>();

    sectionSchedules.forEach((schedule) => {
      const key = schedule.courseId ?? schedule.subjectId ?? "";
      const subjectSchedules = schedulesBySubject.get(key) ?? [];
      subjectSchedules.push(schedule);
      schedulesBySubject.set(key, subjectSchedules);
    });

    const sortedSubjects = Array.from(schedulesBySubject.values()).sort((subjectA, subjectB) => {
      const firstA = subjectA[0];
      const firstB = subjectB[0];
      
      const catA = (firstA?.courseType || firstA?.subjectType || "minor").toLowerCase();
      const catB = (firstB?.courseType || firstB?.subjectType || "minor").toLowerCase();
      
      if (catA !== catB) {
        return catA === "major" ? -1 : 1;
      }
      
      const codeA = firstA?.courseCode || firstA?.subjectCode || "";
      const codeB = firstB?.courseCode || firstB?.subjectCode || "";
      return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    });

    const groupsBySubject = new Map<string, PrintMeetingGroup[]>();
    for (const [key, subjectSchedules] of schedulesBySubject) {
      groupsBySubject.set(
        key,
        groupPrintMeetings(subjectSchedules, formatTime12h, getFullDayName),
      );
    }

    const filledRows = sortedSubjects.flatMap((subjectSchedules) => {
      const key = subjectSchedules[0]?.courseId ?? subjectSchedules[0]?.subjectId ?? "";

      return (groupsBySubject.get(key) ?? []).map((group) => ({ key, group }));
    });

    const head: RowInput[] = [
      [
        { content: "COURSE CODE", rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
        { content: "COURSE DESCRIPTION", rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
        { content: "UNITS", colSpan: 3, styles: { halign: 'center' as const } },
        { content: "DAY", rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
        { content: "TIME", rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } },
        { content: "ROOM", rowSpan: 2, styles: { halign: 'center' as const, valign: 'middle' as const } }
      ],
      [
        { content: "LEC", styles: { halign: 'center' as const } },
        { content: "LAB", styles: { halign: 'center' as const } },
        { content: "TOTAL", styles: { halign: 'center' as const } }
      ]
    ];

    const body: RowInput[] = filledRows.map(({ key: itemKey, group }, index) => {
      const item = group.first;
      const isAdditionalMeeting = filledRows[index - 1]?.key === itemKey;
      const subjectMeetingCount = groupsBySubject.get(itemKey)?.length ?? 1;

      return [
        ...(isAdditionalMeeting ? [] : [
          {
            content: item.subjectCode,
            rowSpan: subjectMeetingCount,
            styles: { halign: "center" as const, valign: "middle" as const }
          },
          {
            content: item.subjectName,
            rowSpan: subjectMeetingCount,
            styles: { halign: "center" as const, valign: "middle" as const }
          },
          {
            content: item.lectureUnits.toString(),
            rowSpan: subjectMeetingCount,
            styles: { halign: "center" as const, valign: "middle" as const }
          },
          {
            content: item.laboratoryUnits.toString(),
            rowSpan: subjectMeetingCount,
            styles: { halign: "center" as const, valign: "middle" as const }
          },
          {
            content: item.totalUnits.toString(),
            rowSpan: subjectMeetingCount,
            styles: { halign: "center" as const, valign: "middle" as const }
          }
        ]),
        group.dayLabel,
        group.timeLabel,
        {
          content: group.room,
          styles: { halign: "center" as const, valign: "middle" as const }
        }
      ];
    });


    table(doc, {
      startY: currentY,
      margin: { left: 15, right: 15, top: PAGE_TOP_Y, bottom: 25 },
      tableWidth: 267,
      theme: 'grid',
      head: head,
      body: body,
      rowPageBreak: 'avoid',
      showHead: 'firstPage',
      styles: {
        font: hasSans ? "DMSans" : "helvetica",
        fontSize: 9,
        textColor: [0, 0, 0],
        lineColor: [0, 0, 0],
        lineWidth: 0.4,
        cellPadding: 1.5,
        valign: 'middle',
        overflow: 'ellipsize'
      },
      headStyles: {
        font: hasSans ? "DMSans" : "helvetica",
        fillColor: [255, 255, 255],
        textColor: [0, 0, 0],
        fontStyle: 'bold',
        lineWidth: 0.4,
        lineColor: [0, 0, 0]
      },
      columnStyles: {
        // Course code and description wrap onto extra lines instead of being cut off with "...".
        0: { cellWidth: 267 * 0.11, overflow: 'linebreak' },
        1: { cellWidth: 267 * 0.295, overflow: 'linebreak' },
        2: { cellWidth: 267 * 0.045, halign: 'center' },
        3: { cellWidth: 267 * 0.045, halign: 'center' },
        4: { cellWidth: 267 * 0.06, halign: 'center' },
        5: { cellWidth: 267 * 0.11, halign: 'center' },
        6: { cellWidth: 267 * 0.20, halign: 'center' },
        7: { cellWidth: 267 * 0.135, halign: 'center' }
      }
    });

    currentY = (doc as AutoTableDocument).lastAutoTable.finalY + 4;
  });

  if (signatureSections === null) return;

  const sigWidth = 267 / signatories.length;
  // Names sit on the signature line, which is as wide as the text area. A long name is shrunk to
  // stay on one line before it is ever wrapped, so "ATTY. NADYA B. EMANO-ELIPE" is not split.
  const sigTextWidth = sigWidth - 12;
  const NAME_MAX_SIZE = 11;
  const NAME_MIN_SIZE = 8;
  const lineHeightFor = (size: number) => size * 0.3528 * 1.15;
  setFont("bold", "sans");
  const nameLayouts = signatories.map((sig) => {
    let size = NAME_MAX_SIZE;
    doc.setFontSize(size);
    while (size > NAME_MIN_SIZE && doc.getTextWidth(sig.name) > sigTextWidth) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    return { size, lines: doc.splitTextToSize(sig.name, sigTextWidth) as string[] };
  });
  setFont("italic", "sans");
  doc.setFontSize(11);
  const roleLines = signatories.map((sig) => doc.splitTextToSize(sig.role, sigTextWidth) as string[]);
  const lineHeight = 4.5;
  const nameBlockHeight = Math.max(...nameLayouts.map(({ size, lines }) => (lines.length - 1) * lineHeightFor(size)), 0);
  const signatureLineY = 15.5 + nameBlockHeight;
  const sigHeight = signatureLineY + 3 + Math.max(1, ...roleLines.map((lines) => lines.length)) * lineHeight;
  if (currentY + sigHeight > CONTENT_BOTTOM_Y) {
    doc.addPage();
    currentY = PAGE_TOP_Y;
  }

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(15, currentY, 267, sigHeight);

  for (let i = 1; i < signatories.length; i++) {
    doc.line(15 + i * sigWidth, currentY, 15 + i * sigWidth, currentY + sigHeight);
  }

  signatories.forEach((sig, idx) => {
    const colLeft = 15 + idx * sigWidth;
    const colCenter = colLeft + sigWidth / 2;

    setFont("normal", "sans");
    doc.setFontSize(8);
    doc.setTextColor(85, 85, 85);
    doc.text(sig.label, colLeft + 4, currentY + 5);

    // Bottom-align every name just above its signature line, whatever its line count.
    const { size, lines } = nameLayouts[idx];
    setFont("bold", "sans");
    doc.setFontSize(size);
    doc.setTextColor(0, 0, 0);
    const firstBaseline = currentY + signatureLineY - 2 - (lines.length - 1) * lineHeightFor(size);
    doc.text(lines, colCenter, firstBaseline, { align: "center", lineHeightFactor: 1.15 });

    doc.line(colLeft + 6, currentY + signatureLineY, colLeft + sigWidth - 6, currentY + signatureLineY);

    setFont("italic", "sans");
    doc.setFontSize(11);
    doc.setTextColor(68, 68, 68);
    doc.text(roleLines[idx], colCenter, currentY + signatureLineY + 4, { align: "center", lineHeightFactor: 1.15 });
  });
}

function drawFooter(doc: jsPDF, { hasSans }: PdfFonts, page: number, pageNumber: number, pageTotal: number, historyVersionLabel?: string): void {
  doc.setPage(page);
  const setFont = (style: "normal" | "bold" | "italic") => {
    try {
      doc.setFont(hasSans ? "DMSans" : "Helvetica", style);
    } catch {
      doc.setFont("Helvetica", style);
    }
  };

  const footerY = PAGE_FOOTER_Y;
  doc.setFillColor(123, 12, 23);
  doc.rect(15, footerY, 267, 1.5, "F");

  const tableStartY = footerY + 3.5;
  doc.setDrawColor(120, 120, 120);
  doc.setLineWidth(0.3);
  doc.rect(15, tableStartY, 48, 8);
  doc.line(15, tableStartY + 4, 15 + 48, tableStartY + 4);
  doc.line(15 + 28, tableStartY, 15 + 28, tableStartY + 8);

  setFont("bold");
  doc.setFontSize(7);
  doc.setTextColor(120, 120, 120);
  doc.text("Document No.", 15 + 2, tableStartY + 3);
  doc.text("Revision No.", 15 + 28 + 2, tableStartY + 3);

  setFont("normal");
  doc.setFontSize(8);
  doc.setTextColor(51, 51, 51);
  doc.text("TCC-VPAA-011", 15 + 2, tableStartY + 7);
  doc.text("001", 15 + 28 + 2, tableStartY + 7);

  setFont("italic");
  doc.setFontSize(8.5);
  doc.setTextColor(100, 100, 100);
  if (historyVersionLabel) doc.text(historyVersionLabel, 148.5, tableStartY + 5, { align: "center" });
  doc.text(`Page No.  ${pageNumber} of ${pageTotal}`, 282, tableStartY + 5, { align: "right" });
  }
