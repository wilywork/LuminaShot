import { Panel } from "../../../components/Panel";
import { StatusBadge } from "../../../components/StatusBadge";
import type { NativeCommandSpec } from "../../../types/bootstrap";
import { toneFromStatus } from "../../../utils/badges";

interface NativeSurfacePanelProps {
  commands: NativeCommandSpec[];
}

export function NativeSurfacePanel({ commands }: NativeSurfacePanelProps) {
  return (
    <Panel
      className="panel--span-5"
      description="O backend deixou de ser apenas o comando de exemplo do template e agora ja expoe um contrato inicial do produto."
      eyebrow="Shell nativo"
      title="Superficie de comandos"
    >
      <div className="command-list">
        {commands.map((command) => (
          <article className="command-item" key={command.name}>
            <div>
              <div className="command-item-header">
                <h3>{command.name}</h3>
                <StatusBadge tone={toneFromStatus(command.readiness)}>
                  {command.readiness === "available" ? "Disponivel" : "Planejado"}
                </StatusBadge>
              </div>
              <p className="command-purpose">{command.purpose}</p>
            </div>
            <span className="command-signature">{command.signature}</span>
          </article>
        ))}
      </div>
    </Panel>
  );
}
