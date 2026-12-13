import type { PropsWithChildren } from "react";

interface PanelProps extends PropsWithChildren {
  className?: string;
  description?: string;
  eyebrow: string;
  title: string;
}

export function Panel({
  children,
  className,
  description,
  eyebrow,
  title,
}: PanelProps) {
  return (
    <section className={`panel ${className ?? ""}`.trim()}>
      <header className="panel-header">
        <span className="panel-eyebrow">{eyebrow}</span>
        <div className="panel-title-row">
          <h2 className="panel-title">{title}</h2>
        </div>
        {description ? <p className="panel-description">{description}</p> : null}
      </header>
      {children}
    </section>
  );
}
