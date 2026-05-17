import { getStatusCopy, type StatusCopyInput, type StatusItem } from "../lib/status-copy";

export type StatusPanelProps = StatusCopyInput & {
  className?: string;
};

const toneClassName: Record<StatusItem["tone"], string> = {
  neutral: "status-panel__item--neutral",
  ready: "status-panel__item--ready",
  active: "status-panel__item--active",
  warning: "status-panel__item--warning",
  error: "status-panel__item--error",
};

export function StatusPanel({ className, ...status }: StatusPanelProps) {
  const items = getStatusCopy(status);
  const classes = ["status-panel", className].filter(Boolean).join(" ");

  return (
    <section className={classes} aria-label="Translation status" aria-live="polite">
      {items.map((item) => (
        <article key={item.id} className={`status-panel__item ${toneClassName[item.tone]}`}>
          <div className="status-panel__marker" aria-hidden="true" />
          <div className="status-panel__copy">
            <h2 className="status-panel__label">{item.label}</h2>
            <p className="status-panel__detail">{item.detail}</p>
          </div>
        </article>
      ))}
    </section>
  );
}
