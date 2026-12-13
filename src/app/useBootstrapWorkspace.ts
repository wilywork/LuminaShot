import { useEffect, useState } from "react";
import { createFallbackWorkspace, loadWorkspaceData } from "../stores/bootstrap";
import type { WorkspaceData } from "../types/bootstrap";

export function useBootstrapWorkspace() {
  const [workspace, setWorkspace] =
    useState<WorkspaceData>(createFallbackWorkspace);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;

    void loadWorkspaceData().then((nextWorkspace) => {
      if (!active) {
        return;
      }

      setWorkspace(nextWorkspace);
      setHydrated(true);
    });

    return () => {
      active = false;
    };
  }, []);

  return { workspace, hydrated };
}
