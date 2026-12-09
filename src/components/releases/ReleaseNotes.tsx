import { releaseCategoryLabels, releaseDate, type ReleaseCategory, type ReleaseDetails } from '../../lib/systemReleases';
import { modalBody } from '../ui/modalStyles';
import './releaseNotes.css';

const categoryHighlights: Record<ReleaseCategory, string> = {
  new: 'bg-emerald-100 text-emerald-950',
  improved: 'bg-sky-100 text-sky-950',
  fixed: 'bg-amber-100 text-amber-950',
  changed: 'bg-violet-100 text-violet-950',
};

export function ReleaseNotesContent({ release }: { release: ReleaseDetails }) {
  return (
    <div className={modalBody}>
      <header>
        <h3 className="break-words text-lg font-bold text-primary">Here's What's New!</h3>
        <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-600">
          <span className="font-semibold [overflow-wrap:anywhere]">{release.version}</span>
          <time dateTime={release.release_date}>{releaseDate(release.release_date)}</time>
        </p>
        {release.summary && (
          <div className="mt-4 border-l-2 border-accent pl-3">
            <h4 className="text-sm font-bold text-primary">Highlights</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{release.summary}</p>
          </div>
        )}
      </header>
      {release.modules.map((module) => (
        <section key={module.name}>
          <h4 className="break-words text-sm font-bold text-primary">{module.name}</h4>
          <ul className="mt-2 space-y-2">
            {module.changes.map((change, index) => (
              <li key={index} className="text-sm leading-6 text-slate-700">
                <mark className={`mr-1 px-1 font-semibold ${categoryHighlights[change.category]}`}>
                  {releaseCategoryLabels[change.category]}
                </mark>{' '}
                <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{change.description}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
