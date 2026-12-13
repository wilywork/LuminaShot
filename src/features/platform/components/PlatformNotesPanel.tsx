import { Panel } from "../../../components/Panel";
import type { PlatformNote } from "../../../types/bootstrap";

interface PlatformNotesPanelProps {
  platformNotes: PlatformNote[];
}

export function PlatformNotesPanel({
  platformNotes,
}: PlatformNotesPanelProps) {
  return (
    <Panel
      className="panel--span-12"
      description="A especificacao ja nasce com preocupacoes claras por plataforma para evitar bugs tardios em DPI, compositores e permissao de captura."
      eyebrow="Plataformas"
      title="Pontos de validacao por sistema"
    >
      <div className="platform-grid">
        {platformNotes.map((note) => (
          <article className="platform-card" key={note.platform}>
            <h3>{note.platform}</h3>
            <p className="platform-focus">{note.focus}</p>
            <ul className="platform-note-list">
              {note.considerations.map((consideration) => (
                <li className="platform-note" key={consideration}>
                  <span>{consideration}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Panel>
  );
}
