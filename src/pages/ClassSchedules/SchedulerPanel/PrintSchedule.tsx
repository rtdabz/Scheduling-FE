import { useEffect, useRef } from "react";
import type { ApiDepartmentRecord, ScheduleItem, ScheduleSignatories, Section, Semester, UserSummary } from "./types";
import { buildSchedulePdf, getSchedulePdfFilename } from "./schedulePdf";
import { openPdfPreview, type PdfDelivery } from "../../../lib/pdfPreview";
import { useToast } from "../../../context/ToastContext";

interface PrintScheduleProps {
  sections: Section[];
  isPrintModalOpen: boolean;
  setIsPrintModalOpen: (value: boolean) => void;
  allSchedules: ScheduleItem[];
  selectedSectionId: string;
  departments: ApiDepartmentRecord[];
  users: UserSummary[];
  activeSemester: Semester | null;
  printAllSections?: boolean;
  signatories?: ScheduleSignatories | null;
  historicalDocument?: boolean;
  historyVersionLabel?: string;
  onPdfReady?: (delivery: PdfDelivery) => void;
}

export default function PrintSchedule({
  sections,
  isPrintModalOpen,
  setIsPrintModalOpen,
  allSchedules,
  selectedSectionId,
  departments,
  users,
  activeSemester,
  printAllSections = false,
  signatories = null,
  historicalDocument = false,
  historyVersionLabel,
  onPdfReady,
}: PrintScheduleProps) {
  const { toast } = useToast();
  const started = useRef(false);
  useEffect(() => {
    if (!isPrintModalOpen) started.current = false;
    if (isPrintModalOpen && !started.current) {
      started.current = true;
      const preview = openPdfPreview();
      const input = {
        sections,
        allSchedules,
        selectedSectionId,
        departments,
        users,
        activeSemester,
        printAllSections,
        signatories,
        historicalDocument,
        historyVersionLabel,
      };
      void buildSchedulePdf(input).then(async (blob) => {
        const delivery = await preview.show(blob, getSchedulePdfFilename(input));
        if (delivery) onPdfReady?.(delivery);
      }).catch(() => {
        preview.close();
        toast.error("Print Failed", "Could not generate class schedule PDF.");
      });
      setIsPrintModalOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPrintModalOpen, setIsPrintModalOpen]);

  return null;
}
