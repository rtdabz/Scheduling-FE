import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  BookPlus,
  CheckCircle2,
  Clock,
  MapPin,
  Plus,
  Search,
} from 'lucide-react';
import api from '../../lib/api';
import { apiErrorMessage } from '../../lib/apiError';
import { hoursLabel } from '../../lib/curriculumHours';
import { publishLiveTopics } from '../../lib/liveUpdates';
import { formatTime12h } from '../../lib/timeGrid';
import { useLiveRevision } from '../../hooks/useLiveRefresh';
import { useToast } from '../../context/ToastContext';
import type { DeliveryMode } from '../../pages/ClassSchedules/SchedulerPanel/types';
import Badge, { type BadgeTone } from '../ui/Badge';
import LoadErrorBanner from '../ui/LoadErrorBanner';
import Modal from '../ui/Modal';
import { ModalButton, ModalNotice, ModalState } from '../ui/ModalForm';
import { buttonClass } from '../ui/buttonStyles';
import {
  modalFormBody,
  modalFormFooter,
  modalHint,
  modalLabel,
  modalTextarea,
} from '../ui/modalStyles';

interface Meeting {
  day: string;
  start_time: string;
  end_time: string;
  mode: DeliveryMode;
  room_id: number | null;
  meeting_format?: MeetingFormat;
  meeting_type?: 'lecture' | 'laboratory' | null;
  room_name?: string | null;
}

interface Amendment {
  id: number;
  course_id: number;
  original_submission_id: number;
  semester_id: number;
  status: string;
  reason: string;
  decision_notes: string | null;
  course_snapshot: { course_code: string; course_name: string };
  meetings: Meeting[];
  section?: { section_name: string };
  department?: { department_name: string };
}

interface CourseOption {
  id: number;
  course_code: string;
  course_name: string;
  required_minutes: number;
  pending: boolean;
  meeting_formats: Partial<Record<MeetingFormat, unknown[]>>;
  delivery_modes?: Partial<Record<MeetingFormat, AdditionDelivery[]>>;
}

type MeetingFormat = 'regular' | 'split' | 'hybrid_split' | 'integrated' | 'field' | 'consecutive';
type Configuration = Exclude<MeetingFormat, 'hybrid_split'>;
type AdditionDelivery = DeliveryMode | 'hybrid';

interface PlacementOption {
  meeting_format: MeetingFormat;
  delivery_mode?: AdditionDelivery;
  meetings: Meeting[];
  section_placements?: SectionPlacement[];
}

interface SectionPlacement {
  section_id: number;
  section_name: string;
  meeting_format: MeetingFormat;
  delivery_mode?: AdditionDelivery;
  meetings: Meeting[];
}

interface PlacementResponse {
  recommendations: PlacementOption[];
  blockers: { section_id?: number; section_name?: string; meeting_format?: MeetingFormat; delivery_mode?: AdditionDelivery; message: string; details?: string[] }[];
  affected_sections?: { section_id: number; section_name: string; status: 'recommended' | 'blocked' }[];
}
interface SectionAmendments {
  available: boolean;
  blocked_reason?: string | null;
  unscheduled_courses: CourseOption[];
  amendments: Amendment[];
}

const statuses: Record<string, string> = {
  pending_dean: 'Awaiting Dean review',
  pending_vpaa: 'Awaiting VPAA review',
  approved: 'Approved',
  rejected_by_dean: 'Returned by Dean',
  rejected_by_vpaa: 'Returned by VPAA',
};

const MODE_LABELS: Record<DeliveryMode, string> = {
  'on-site': 'On-site',
  online: 'Online',
  field: 'Field',
};

const MODE_TONES: Record<DeliveryMode, BadgeTone> = {
  'on-site': 'brand',
  online: 'info',
  field: 'accent',
};

const COMPONENT_LABELS: Record<'lecture' | 'laboratory', string> = {
  lecture: 'Lecture',
  laboratory: 'Laboratory',
};

const MEETING_FORMATS: Record<MeetingFormat, string> = {
  regular: 'Regular',
  split: 'Split',
  hybrid_split: 'Hybrid Split',
  integrated: 'Integrated',
  field: 'Field',
  consecutive: 'Consecutive Days',
};

const CONFIGURATIONS: Configuration[] = ['regular', 'split', 'integrated', 'field', 'consecutive'];
const ADDITION_DELIVERY_LABELS: Record<AdditionDelivery, string> = {
  'on-site': MODE_LABELS['on-site'], hybrid: 'Hybrid', online: MODE_LABELS.online, field: MODE_LABELS.field,
};

function deliveryChoices(course: CourseOption | null, configuration: Configuration | ''): AdditionDelivery[] {
  if (!configuration || !course) return [];
  const supported = course.delivery_modes?.[configuration] ?? [];
  const hasHybridSplit = configuration === 'split' && course.delivery_modes?.hybrid_split?.includes('hybrid');
  return (Object.keys(ADDITION_DELIVERY_LABELS) as AdditionDelivery[])
    .filter((mode) => supported.includes(mode) || (mode === 'hybrid' && hasHybridSplit));
}

function placementLabel(format: MeetingFormat, delivery?: AdditionDelivery): string {
  if (format === 'integrated' && delivery === 'hybrid') return 'Integrated Hybrid';
  const label = MEETING_FORMATS[format];
  return delivery && format !== 'field' && format !== 'hybrid_split' ? `${label} · ${ADDITION_DELIVERY_LABELS[delivery]}` : label;
}

const sectionCardClass = 'rounded-xl border border-[#E2D9D0] bg-white p-4';
const headerPillClass = '!bg-[#39060b] !text-amber-100 !ring-[#C9952A]/50';
const secondary = buttonClass({ variant: 'secondary', size: 'sm' });
const choiceClass = 'flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold has-[:checked]:border-[#C9952A] has-[:checked]:bg-amber-50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50';

function extractErrors(error: unknown, fallback: string): string[] {
  const violations = (error as { response?: { data?: { violations?: { message: string }[] } } })?.response?.data?.violations;
  if (violations?.length) {
    const messages = Array.from(new Set(violations.map((item) => item.message).filter(Boolean)));
    if (messages.length > 0) return messages;
  }
  return [apiErrorMessage(error, fallback)];
}

/** Displays validation and API conflict violations in a consistent alert container. */
function ErrorAlertList({ messages }: { messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <ModalNotice tone="error" role="alert">
      <p className="font-semibold">{messages[0]}</p>
      {messages.length > 1 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs font-normal">
          {messages.slice(1).map((message, index) => (
            <li key={`${index}-${message}`}>{message}</li>
          ))}
        </ul>
      )}
    </ModalNotice>
  );
}

/** Structured summary card for a proposed meeting entry in review mode. */
function MeetingSummaryCard({ meeting, index }: { meeting: Meeting; index: number }) {
  const locationText = meeting.mode === 'online'
    ? 'Online / Virtual'
    : meeting.room_name || (meeting.mode === 'field' ? 'Field venue' : 'Room not assigned');

  return (
    <div className="rounded-xl border border-[#E2D9D0] bg-white px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-[#4e0a10]/[0.08] px-1.5 text-[11px] font-bold text-[#4e0a10] tabular-nums">
            {index + 1}
          </span>
          <span className="text-sm font-bold text-slate-900">{meeting.day}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {meeting.meeting_type && (
            <Badge tone="neutral" shape="tag">
              {COMPONENT_LABELS[meeting.meeting_type] ?? meeting.meeting_type}
            </Badge>
          )}
          <Badge tone={MODE_TONES[meeting.mode]} shape="pill">
            {MODE_LABELS[meeting.mode] ?? meeting.mode}
          </Badge>
        </div>
      </div>
      <div className="mt-2 grid gap-1.5 text-xs text-slate-600 sm:grid-cols-2">
        <div className="flex items-center gap-1.5">
          <Clock size={13} className="shrink-0 text-[#C9952A]" aria-hidden="true" />
          <span className="font-semibold text-slate-800 tabular-nums">
            {formatTime12h(meeting.start_time)} – {formatTime12h(meeting.end_time)}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <MapPin size={13} className="shrink-0 text-slate-400" aria-hidden="true" />
          <span className="truncate font-medium text-slate-700" title={locationText}>
            {locationText}
          </span>
        </div>
      </div>
    </div>
  );
}

export function CourseAdditionAction({
  sectionId,
  semesterId,
  hideRequestButton = false,
}: {
  sectionId: string;
  semesterId: number;
  hideRequestButton?: boolean;
}) {
  const { toast } = useToast();
  const endpoint = `/sections/${sectionId}/schedule-amendments`;
  const revision = useLiveRevision(['approvals', 'schedules', 'courses', 'curriculum'], true);
  const [data, setData] = useState<SectionAmendments | null>(null);
  const [error, setError] = useState('');
  const [course, setCourse] = useState<CourseOption | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [configuration, setConfiguration] = useState<Configuration | ''>('');
  const [preferredDelivery, setPreferredDelivery] = useState<AdditionDelivery | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [placement, setPlacement] = useState<PlacementResponse | null>(null);
  const [placementError, setPlacementError] = useState('');
  const [selectedOption, setSelectedOption] = useState<PlacementOption | null>(null);
  const [searchRevision, setSearchRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const sectionRequest = useRef<AbortController | null>(null);
  const [attempt, setAttempt] = useState(0);
  const formIds = useId();
  const reasonId = `${formIds}-reason`;
  const courseId = course?.id;
  const availableDelivery = deliveryChoices(course, configuration);
  const delivery = preferredDelivery && availableDelivery.includes(preferredDelivery) ? preferredDelivery : availableDelivery[0];
  const meetingFormat = configuration === 'split' && delivery === 'hybrid' ? 'hybrid_split' : configuration;

  useEffect(() => {
    const controller = new AbortController();
    sectionRequest.current = controller;
    api.get<SectionAmendments>(endpoint, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setData(data);
        setError('');
      }).catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(failure, 'Schedule Additions could not be loaded.'));
      });
    return () => controller.abort();
  }, [endpoint, revision, attempt]);

  useEffect(() => {
    if (courseId === undefined) return;
    const controller = new AbortController();
    api.get<PlacementResponse>(`${endpoint}/recommendations`, {
      signal: controller.signal,
      params: {
        course_id: courseId,
        cohort: 1,
        expected_active_semester_id: semesterId,
        meeting_format: meetingFormat || undefined,
        ...(delivery ? { delivery_mode: delivery } : {}),
      },
    }).then(({ data }) => {
      if (!controller.signal.aborted) setPlacement(data);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setPlacementError(apiErrorMessage(failure, 'Recommendations could not be loaded.'));
    });
    return () => controller.abort();
  }, [courseId, delivery, endpoint, meetingFormat, searchRevision, semesterId]);

  const resetSearch = () => {
    setPlacement(null);
    setPlacementError('');
    setSelectedOption(null);
    setFormErrors([]);
    setSearchRevision((value) => value + 1);
  };

  const open = (selected: CourseOption) => {
    setPickerOpen(false);
    setCourse(selected);
    setConfiguration(CONFIGURATIONS.find((format) => selected.meeting_formats[format]) ?? '');
    setPreferredDelivery(null);
    setReason('');
    resetSearch();
  };
  const closeForm = () => {
    if (!busy) {
      setPickerOpen(false);
      setCourse(null);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!course || !selectedOption || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFormErrors([]);
    try {
      const meetingInputs = (meetings: Meeting[]) => meetings.map(({ day, start_time, end_time, mode, room_id, meeting_type }) => (
        { day, start_time, end_time, mode, room_id, meeting_type }
      ));
      const { data: submitted } = await api.post<Amendment>(endpoint, {
        course_id: course.id,
        expected_active_semester_id: semesterId,
        reason,
        ...(selectedOption.section_placements ? {
          section_placements: selectedOption.section_placements.map((section) => ({
            section_id: section.section_id,
            meeting_format: section.meeting_format,
            meetings: meetingInputs(section.meetings),
          })),
        } : { meeting_format: selectedOption.meeting_format, meetings: meetingInputs(selectedOption.meetings) }),
      });
      sectionRequest.current?.abort();
      setData((current) => current && ({
        ...current,
        unscheduled_courses: current.unscheduled_courses.map((option) => option.id === course.id ? { ...option, pending: true } : option),
        amendments: [submitted, ...current.amendments.filter((addition) => addition.id !== submitted.id)],
      }));
      setError('');
      setCourse(null);
      setAttempt((value) => value + 1);
      toast.success('Submitted to Dean', `${course.course_code} is awaiting Dean approval.`);
      publishLiveTopics(['approvals']);
    } catch (failure) {
      setFormErrors(extractErrors(failure, 'The Course Addition could not be submitted.'));
      setSelectedOption(null);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const requestable = data?.available ? data.unscheduled_courses.filter((option) => !option.pending) : [];
  const pending = data?.amendments.find((addition) => addition.status === 'pending_dean' || addition.status === 'pending_vpaa');
  const returned = course && data?.amendments.find((addition) => addition.course_id === course.id && addition.status.startsWith('rejected_'));
  const loadError = error && <LoadErrorBanner message={error} onRetry={() => setAttempt((value) => value + 1)} />;

  return (
    <>
      {!hideRequestButton && requestable.length > 0 && (
        <button type="button" className={buttonClass({ variant: 'accentSoft', size: 'sm', className: 'ws-icon-button' })}
          aria-label={requestable.length === 1 ? `Request Course Addition for ${requestable[0].course_code}` : undefined}
          onClick={() => requestable.length === 1 ? open(requestable[0]) : setPickerOpen(true)}
        >
          <Plus size={15} aria-hidden="true" /> Request Course Addition
        </button>
      )}
      {pending && (
        <Badge tone="warning" shape="pill" dot title="Course Addition under review">
          {pending.course_snapshot.course_code} · {statuses[pending.status]}
        </Badge>
      )}
      {data?.blocked_reason && <Badge tone="warning" title={data.blocked_reason}>Course Addition unavailable</Badge>}
      {loadError}
      <Modal
        isOpen={course !== null || pickerOpen}
        title="Request Course Addition"
        description="Choose a placement for all affected sections and submit it for review."
        size="lg"
        busy={busy}
        icon={<BookPlus size={18} />}
        headerActions={(
          <Badge tone="accent" shape="pill" className={headerPillClass}>
            Course Addition
          </Badge>
        )}
        bodyClassName="flex flex-col !overflow-hidden"
        onClose={closeForm}
      >
        {pickerOpen && !course && (
          <div className={modalFormBody}>
            {requestable.map((option) => (
              <button key={option.id} type="button" onClick={() => open(option)}
                className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm font-semibold hover:border-[#C9952A]">
                {option.course_code} · {option.course_name}
              </button>
            ))}
          </div>
        )}
        {course && <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className={modalFormBody}>
            {returned?.decision_notes && <ModalNotice tone="warning">{returned.decision_notes}</ModalNotice>}
            {course && (
              <div className={`${sectionCardClass} flex flex-wrap items-start justify-between gap-3`}>
                <div className="min-w-0 flex-1 space-y-1">
                  <Badge tone="brand" shape="tag">{course.course_code}</Badge>
                  <h3 className="break-words text-base font-bold leading-snug text-slate-900">{course.course_name}</h3>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <Clock size={13} className="text-[#C9952A]" aria-hidden="true" />
                  {course.required_minutes} minutes per week ({hoursLabel(course.required_minutes)})
                </span>
              </div>
            )}

            <div className={`${sectionCardClass} space-y-3.5`}>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#4e0a10]">
                Request information
              </h3>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor={reasonId} className={`${modalLabel} !mb-0`}>Reason</label>
                  <span className="text-[11px] font-medium text-slate-400 tabular-nums">
                    Required · {reason.length}/2000
                  </span>
                </div>
                <textarea
                  id={reasonId}
                  required
                  rows={3}
                  maxLength={2000}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Explain why this course needs to be added after approval (e.g. newly opened enrollment demand or curriculum requirement)."
                  className={modalTextarea(false)}
                />
                <p className={modalHint}>
                  Shared with Dean and VPAA reviewers to evaluate this addition against the approved schedule.
                </p>
              </div>

              {course && configuration && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <fieldset disabled={busy}>
                    <legend className={modalLabel}>Meeting format</legend>
                    <div className="flex flex-wrap gap-2">
                      {CONFIGURATIONS.filter((format) => course.meeting_formats[format]).map((format) => (
                        <label key={format} className={choiceClass}>
                          <input type="radio" name={`${formIds}-format`} value={format} checked={configuration === format}
                            className="accent-[#5A1220]"
                            onChange={() => {
                              setConfiguration(format);
                              setPreferredDelivery(delivery && deliveryChoices(course, format).includes(delivery) ? delivery : null);
                              resetSearch();
                            }}
                          />
                          {MEETING_FORMATS[format]}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  {availableDelivery.length > 0 && (
                    <fieldset disabled={busy}>
                      <legend className={modalLabel}>Delivery mode</legend>
                      <div className="flex flex-wrap gap-2">
                        {availableDelivery.map((mode) => (
                          <label key={mode} className={choiceClass}>
                            <input type="radio" name={`${formIds}-delivery`} value={mode} checked={delivery === mode}
                              className="accent-[#5A1220]"
                              onChange={() => { setPreferredDelivery(mode); resetSearch(); }}
                            />
                            {ADDITION_DELIVERY_LABELS[mode]}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>
              )}
            </div>

            {course && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#4e0a10]">Recommended placements</h3>
                  <button type="button" className={secondary} disabled={busy || (!placement && !placementError)} onClick={resetSearch}>
                    <Search size={14} aria-hidden="true" />
                    Refresh placements
                  </button>
                </div>
                {placementError && <ErrorAlertList messages={[placementError]} />}
                {!placement && !placementError && <ModalState loading title="Finding available meetings…" />}
                {!!placement?.affected_sections?.length && (
                  <ul aria-label="Affected sections" className="flex flex-wrap gap-2">
                    {placement.affected_sections.map((section) => (
                      <li key={section.section_id}>
                        <Badge tone={section.status === 'blocked' ? 'warning' : 'success'}>
                          {section.section_name} · {section.status === 'blocked' ? 'Blocked' : 'Placement found'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
                {placement?.recommendations.length === 0 && (
                  <ModalNotice tone="warning" role="status">
                    <div>
                      <p className="font-semibold">No placement found for this course.</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        {placement.blockers.map(({ section_id, section_name, meeting_format: format, delivery_mode: mode, message, details }) => (
                          <li key={`${section_id ?? ''}-${format ?? ''}-${mode ?? ''}-${message}`}>
                            {section_name && <strong className="mr-1">{section_name}</strong>}
                            {format && `${placementLabel(format, mode)}. `}{message}
                            {details?.length ? <p>{details.join(' ')}</p> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </ModalNotice>
                )}
                {placement && placement.recommendations.length > 0 && (
                  <fieldset className="space-y-2" disabled={busy}>
                    <legend className="sr-only">Select a placement</legend>
                    {placement.recommendations.map((option, index) => (
                      <div key={index} className={`rounded-xl border p-3 ${selectedOption === option ? 'border-[#C9952A] bg-amber-50/40' : 'border-[#E2D9D0] bg-white'}`}>
                        <label className="mb-2 flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-900">
                          <input
                            type="radio"
                            name={`${formIds}-placement`}
                            aria-label={`${placementLabel(option.meeting_format, option.delivery_mode)} option ${index + 1}`}
                            aria-describedby={`${formIds}-placement-details-${index}`}
                            checked={selectedOption === option}
                            onChange={() => setSelectedOption(option)}
                          />
                          {placementLabel(option.meeting_format, option.delivery_mode)}
                        </label>
                        <div id={`${formIds}-placement-details-${index}`} className="space-y-3">
                          {(option.section_placements ?? [{ ...option, section_id: 0, section_name: '' }]).map((section) => (
                            <div key={section.section_id}>
                              {section.section_name && (
                                <h4 className="mb-1.5 text-sm font-bold text-[#4e0a10]">
                                  {section.section_name} · {placementLabel(section.meeting_format, section.delivery_mode)}
                                </h4>
                              )}
                              <div className={`grid gap-2 ${section.meetings.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                                {section.meetings.map((meeting, meetingIndex) => (
                                  <MeetingSummaryCard key={meetingIndex} meeting={meeting} index={meetingIndex} />
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </fieldset>
                )}
              </div>
            )}
          </div>
          {formErrors.length > 0 && (
            <div className="shrink-0 border-t border-black/5 bg-[#F7F4F0] px-4 pt-3 sm:px-5">
              <ErrorAlertList messages={formErrors} />
            </div>
          )}

          <div className={modalFormFooter}>
            <div className="flex flex-wrap items-center gap-2.5">
              <ModalButton variant="secondary" disabled={busy} onClick={closeForm}>
                Cancel
              </ModalButton>
              <ModalButton type="submit" variant="primary" disabled={busy || !selectedOption} loading={busy}>
                <CheckCircle2 size={15} aria-hidden="true" />
                {busy ? 'Submitting…' : 'Submit to Dean'}
              </ModalButton>
            </div>
          </div>
        </form>}
      </Modal>
    </>
  );
}
