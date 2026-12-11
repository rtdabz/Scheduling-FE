import { ArrowLeft } from 'lucide-react';
import { PRIMARY_LANDING_URL } from '../../lib/demoAccess';

export default function BackToLandingLink() {
  return (
    <a
      href={PRIMARY_LANDING_URL}
      className="absolute left-6 top-6 z-30 inline-flex min-h-11 items-center gap-2 rounded-full border border-[#D8C9BA] bg-white px-4 text-sm font-semibold text-[#5A1220] no-underline hover:border-[#5A1220] hover:bg-[#FAF5EE] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-4px] motion-safe:transition-colors"
    >
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      Back
    </a>
  );
}
