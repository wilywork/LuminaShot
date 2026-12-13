import { Panel } from "../../../components/Panel";
import { StatusBadge } from "../../../components/StatusBadge";
import type { CaptureModeCard } from "../../../types/bootstrap";
import { toneFromStatus } from "../../../utils/badges";

interface CaptureModesPanelProps {
  captureModes: CaptureModeCard[];
}

export function CaptureModesPanel({ captureModes }: CaptureModesPanelProps) {
  return (
    <Panel
      className="panel--span-7"
      description="Os modos ja estao descritos como contratos de produto para orientar o backend de captura e a UX do overlay."
      eyebrow="Captura"
      title="MVP de screenshot"
    >
      <div className="capture-grid">
        {captureModes.map((mode) => (
          <article className="capture-card" key={mode.id}>
            <div className="capture-card-header">
              <h3>{mode.title}</h3>
              <StatusBadge tone={toneFromStatus(mode.status)}>
                {mode.status === "scaffolded" ? "Scaffolded" : "Planejado"}
              </StatusBadge>
            </div>
            <p className="capture-description">{mode.description}</p>
            <span className="mode-trigger">{mode.trigger}</span>
          </article>
        ))}
      </div>
      <p className="panel-note">
        A regiao selecionada segue como eixo principal do produto e puxa a maior
        parte das decisoes de UX.
      </p>
    </Panel>
  );
}
