import type { WsProps } from "../App";
import Dashboard from "../Dashboard";

export default function DashboardWs({ go, checks, refreshChecks }: WsProps) {
  return <Dashboard go={go} checks={checks} reloadChecks={refreshChecks} />;
}
