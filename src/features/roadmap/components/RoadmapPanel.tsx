import { Panel } from "../../../components/Panel";
import { StatusBadge } from "../../../components/StatusBadge";
import type { ChecklistItem, RoadmapPhase } from "../../../types/bootstrap";
import { toneFromStatus } from "../../../utils/badges";

interface RoadmapPanelProps {
  acceptanceChecklist: ChecklistItem[];
  roadmap: RoadmapPhase[];
}

export function RoadmapPanel({
  acceptanceChecklist,
  roadmap,
}: RoadmapPanelProps) {
  return (
    <Panel
      className="panel--span-12"
      description="Roadmap e criterios de aceite ficam visiveis desde o bootstrap para orientar o que entra no MVP e o que ainda e futuro."
      eyebrow="Planejamento"
      title="Roadmap e aceite do MVP"
    >
      <div className="phase-grid">
        {roadmap.map((phase) => (
          <article className="phase-card" key={phase.phase}>
            <div className="phase-card-header">
              <div>
                <h3>
                  {phase.phase} · {phase.title}
                </h3>
                <p className="phase-focus">{phase.focus}</p>
              </div>
              <StatusBadge tone={toneFromStatus(phase.status)}>
                {phase.status === "current"
                  ? "Atual"
                  : phase.status === "next"
                    ? "Proxima"
                    : "Depois"}
              </StatusBadge>
            </div>
            <ul className="phase-deliverables">
              {phase.deliverables.map((deliverable) => (
                <li className="phase-deliverable" key={deliverable}>
                  <span>{deliverable}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      <div className="checklist">
        {acceptanceChecklist.map((item) => (
          <div className="checklist-item" key={item.label}>
            <div className="checklist-item-text">
              <strong>{item.label}</strong>
              <StatusBadge tone={toneFromStatus(item.status)}>
                {item.status === "ready"
                  ? "Pronto"
                  : item.status === "scaffolded"
                    ? "Scaffolded"
                    : "Planejado"}
              </StatusBadge>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
