import {
  OverlayToolbarButton,
  type OverlayToolbarIconName,
} from "../OverlayToolbarButton";
import { useToolbarClamp } from "./useToolbarClamp";

export interface SelectionToolbarAction {
  compact?: boolean;
  icon: OverlayToolbarIconName;
  label?: string;
  onClick: () => void;
  title: string;
}

interface SelectionToolbarProps {
  actions: SelectionToolbarAction[];
  style: React.CSSProperties;
}

export function SelectionToolbar({ actions, style }: SelectionToolbarProps) {
  const toolbarRef = useToolbarClamp<HTMLDivElement>(JSON.stringify(style));

  return (
    <div
      className="flameshot-toolbar"
      onPointerDown={(event) => event.stopPropagation()}
      ref={toolbarRef}
      style={style}
    >
      {actions.map((action) => (
        <OverlayToolbarButton
          compact={action.compact}
          icon={action.icon}
          key={action.title}
          label={action.label}
          onClick={action.onClick}
          title={action.title}
        />
      ))}
    </div>
  );
}
