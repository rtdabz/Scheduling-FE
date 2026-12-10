import { useEffect, useRef, useState } from 'react';
import api from '../../lib/api';
import { apiErrorStatus } from '../../lib/apiError';
import { fetchPendingRelease, RELEASE_CHECK_KEY, RELEASES_API, SYSTEM_UPDATE_TITLE, type ReleaseDetails } from '../../lib/systemReleases';
import { useToast } from '../../context/ToastContext';
import Modal from '../ui/Modal';
import { ModalButton } from '../ui/ModalForm';
import { ReleaseNotesContent } from './ReleaseNotes';

export default function WhatsNewPrompt() {
  const { dismiss: dismissToast } = useToast();
  const [release, setRelease] = useState<ReleaseDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const [nextReleasePending, setNextReleasePending] = useState(false);
  const dismissed = useRef(false);

  useEffect(() => {
    const loginToast = sessionStorage.getItem(RELEASE_CHECK_KEY);
    if (loginToast === null) return;
    const controller = new AbortController();
    fetchPendingRelease(controller.signal)
      .then((pending) => {
        if (controller.signal.aborted) return;
        sessionStorage.removeItem(RELEASE_CHECK_KEY);
        if (pending && loginToast) dismissToast(loginToast);
        setRelease(pending);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [dismissToast]);

  useEffect(() => {
    if (!closing) return;
    const timeout = window.setTimeout(() => {
      setRelease(null);
      setClosing(false);
    }, 160);
    return () => window.clearTimeout(timeout);
  }, [closing]);

  if (!release) return null;

  const dismiss = () => {
    dismissed.current = true;
    setClosing(true);
  };
  const advance = async () => {
    setSaving(true);
    setError('');
    if (!nextReleasePending) {
      try {
        await api.put(`${RELEASES_API}/${release.id}/acknowledgment`);
      } catch (failure) {
        // A release withdrawn while the dialog is open should be skipped.
        if (dismissed.current) return;
        if (apiErrorStatus(failure) !== 404) {
          setError('We couldn’t confirm your acknowledgment. Try again or close the update.');
          setSaving(false);
          return;
        }
      }
    }

    if (dismissed.current) return;
    setNextReleasePending(true);
    try {
      const next = await fetchPendingRelease();
      if (dismissed.current) return;
      setNextReleasePending(false);
      if (next) setRelease(next);
      else dismiss();
    } catch {
      if (!dismissed.current) setError('We couldn’t check for more updates. Try again or close the update.');
    } finally {
      if (!dismissed.current) setSaving(false);
    }
  };

  const actionLabel = nextReleasePending ? 'Retry' : 'Got it';
  const savingLabel = nextReleasePending ? 'Checking…' : 'Saving…';

  return (
    <Modal isOpen key={release.id} title={SYSTEM_UPDATE_TITLE} onClose={dismiss} size="form" busy={closing}
      showCloseButton={false} closeOnOverlayClick={false}
      className={`release-notes-dialog ${closing ? 'release-notes-dialog-closing' : ''}`}
      footer={<>
        <ModalButton variant="ghost" disabled={closing} onClick={dismiss}>Not now</ModalButton>
        <ModalButton variant="primary" disabled={saving || closing} onClick={() => void advance()}>
          {saving ? savingLabel : actionLabel}
        </ModalButton>
      </>}>
      {error && <p role="alert" className="px-4 pt-4 text-sm text-red-700 sm:px-5">{error}</p>}
      <ReleaseNotesContent release={release} />
    </Modal>
  );
}
