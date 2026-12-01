/** Site settings, the publish checklist and anything else outside the main workspaces. */
import type { WsProps } from "../App";
import { Checklist } from "../Checklist";
import { useParts } from "../data";
import { Settings } from "../Misc";

export default function SettingsWs({ route, checks, refreshChecks }: WsProps) {
  if (route.kind === "checklist") return <Checklist items={Array.isArray(checks) ? checks : null} onRefresh={refreshChecks} />;
  return <SettingsScreen />;
}
function SettingsScreen() {
  const { data, error, reload } = useParts<{ settings: Parameters<typeof Settings>[0]["data"] }>(["settings"]);
  if (error) return <div class="page-pad" role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (!data?.settings) return <div class="page-pad"><p class="muted" role="status">Loading settings…</p></div>;
  return <Settings data={data.settings} onChanged={() => void reload()} />;
}
