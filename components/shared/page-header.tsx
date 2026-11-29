export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <header className="mb-8 border-b rule pb-6">
      {eyebrow && <p className="mb-2 text-xs font-medium uppercase tracking-[0.14em] text-teal-700">{eyebrow}</p>}
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-petrol sm:text-[32px]">{title}</h1>
      {children && <div className="mt-2 max-w-2xl text-[15px] text-ink-muted">{children}</div>}
    </header>
  );
}

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-4">
      <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-charcoal/70">{children}</h2>
      {aside}
    </div>
  );
}
