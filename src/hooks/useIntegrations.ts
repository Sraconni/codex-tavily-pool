import { useCallback, useRef, useState } from "react";
import { api, errorText, providers, type Provider, type ComponentInfo, type SetupAction } from "@/lib/api";

type ByProvider<T> = Partial<Record<Provider, T>>;

// The native setup command holds a process-wide lock. Both entries also share
// config.toml and the search rule, so refresh their review tokens together.
export function useIntegrations() {
  const [connections, setConnections] = useState<ByProvider<ComponentInfo>>({});
  const [errors, setErrors] = useState<ByProvider<string>>({});
  const [setupAction, setSetupAction] = useState<SetupAction | null>(null);
  const [lastAction, setLastAction] = useState<{ action: SetupAction; provider: Provider }>();
  const configuring = useRef(false);

  const run = useCallback(async (action: SetupAction, provider: Provider, review?: string) => {
    if (configuring.current) return false;
    configuring.current = true;
    setSetupAction(action);
    const results: ByProvider<ComponentInfo> = {};
    const problems: ByProvider<string> = {};
    try {
      if (action !== "inspect") {
        try {
          results[provider] = await api.component(provider, action, review);
        } catch (error) {
          problems[provider] = errorText(error);
        }
      }
      for (const id of providers) {
        if (results[id]) continue;
        try {
          results[id] = await api.component(id, "inspect");
        } catch (error) {
          problems[id] ??= errorText(error);
        }
      }
      setConnections(results);
      setErrors(problems);
      setLastAction({ action, provider });
      return { error: problems[provider], message: results[provider]?.message };
    } finally {
      configuring.current = false;
      setSetupAction(null);
    }
  }, []);
  return { connections, errors, lastAction, setupAction, configuring, run };
}
