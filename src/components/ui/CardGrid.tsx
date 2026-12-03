import type { ReactNode } from 'react';

export default function CardGrid({ children, pagination, gridClassName = '' }: {
  children: ReactNode;
  pagination?: ReactNode;
  gridClassName?: string;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      <div className={`grid grid-cols-1 gap-4 p-4 font-sans md:grid-cols-2 lg:grid-cols-3 ${gridClassName}`}>
        {children}
      </div>
      {pagination && (
        <nav aria-label="Pagination" className="border-t border-gray-200 empty:hidden">
          {pagination}
        </nav>
      )}
    </section>
  );
}
