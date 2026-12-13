import { Panel } from "../../../components/Panel";
import type { ArchitectureLayer } from "../../../types/bootstrap";

interface ArchitecturePanelProps {
  architecture: ArchitectureLayer[];
}

export function ArchitecturePanel({ architecture }: ArchitecturePanelProps) {
  return (
    <Panel
      className="panel--span-5"
      description="A separacao entre UI, orquestracao e infraestrutura ja esta explicita para reduzir retrabalho na fase de captura."
      eyebrow="Arquitetura"
      title="Camadas do sistema"
    >
      <div className="layer-list">
        {architecture.map((layer) => (
          <article className="layer-row" key={layer.title}>
            <div>
              <h3>{layer.title}</h3>
              <p className="panel-muted">{layer.summary}</p>
            </div>
            <p className="layer-owner">{layer.ownership}</p>
          </article>
        ))}
      </div>
    </Panel>
  );
}
