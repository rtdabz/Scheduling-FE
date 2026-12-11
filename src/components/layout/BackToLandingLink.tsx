import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PRIMARY_LANDING_URL } from '../../lib/demoAccess';

export default function BackToLandingLink({ className = '' }: { className?: string }) {
  return (
    <Link
      to={PRIMARY_LANDING_URL}
      className={`inline-flex min-h-9 items-center gap-2 text-sm font-semibold no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${className}`}
    >
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      Back to landing page
    </Link>
  );
}
