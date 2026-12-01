/** Analytics (destinations, honest about what each tool measures) and Health. */
import type { WsProps } from "../App";
import { useGet } from "../data";
import { Health } from "../Misc";
import "../seo.css";

interface Report { id: string; kind: "traffic" | "search"; title: string; what: string; url: string; hosts: string[]; needs: string | null }
interface Info { available: boolean; native: { configured: boolean; reason: string }; beacon: boolean; hosts: string[]; reports: Report[]; message: string }

const FRESH: Record<Report["kind"], string> = {
  traffic: "Near real time (minutes). Counts only browsers that run JavaScript; bots and blockers are not counted.",
  search: "Lags about 2 to 3 days. Shows Google Search only.",
};

function Card({ r }: { r: Report }) {
  const ready = !r.needs;
  return (
    <article class="an-card">
      <h3>{r.title}</h3>
      <div class="an-state"><span class={`badge ${ready ? "live" : "check"}`}>{ready ? "Configured" : "Needs setup"}</span>{r.needs && <span class="muted">{r.needs}</span>}</div>
      <dl>
        <dt>Host{r.hosts.length > 1 ? "s" : ""}</dt><dd>{r.hosts.join(", ")}</dd>
        <dt>Measures</dt><dd>{r.what}</dd>
        <dt>Freshness</dt><dd>{FRESH[r.kind]}</dd>
      </dl>
      <a href={r.url} target="_blank" rel="noopener">Open {r.kind === "traffic" ? "Cloudflare Web Analytics" : "Search Console"} (new tab)</a>
    </article>
  );
}

export default function Analytics({ route }: WsProps) {
  const health = route.kind === "health";
  const tabs = (
    <nav class="an-tabs" aria-label="Analytics sections">
      <a href="#analytics" aria-current={health ? undefined : "page"}>Analytics</a>
      <a href="#health" aria-current={health ? "page" : undefined}>Health</a>
    </nav>
  );
  // Health brings its own page container and heading (Misc.tsx), so it is not wrapped again.
  if (health) return <><div class="page-pad seo" style={{ paddingBottom: 0 }}>{tabs}</div><Health /></>;
  return <div class="page-pad seo"><h1>Analytics</h1>{tabs}<Reports /></div>;
}

function Reports() {
  const { data, error, loading, reload } = useGet<Info>("analytics");
  if (error) return <div role="alert"><p class="warn">{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>;
  if (loading && !data) return <p class="muted" role="status">Loading analytics…</p>;
  if (!data) return null;
  const traffic = data.reports.filter((r) => r.kind === "traffic"), search = data.reports.filter((r) => r.kind === "search");
  return (
    <>
      <p class="muted seo-lede">{data.message} These are two different tools: site traffic counts visits, search performance counts what Google showed and clicked. Numbers live in those tools, not here.</p>
      <section class="an-section" aria-labelledby="an-t"><h2 id="an-t">Site traffic</h2><div class="an-cards">{traffic.map((r) => <Card r={r} />)}</div></section>
      <section class="an-section" aria-labelledby="an-s"><h2 id="an-s">Search performance</h2><div class="an-cards">{search.map((r) => <Card r={r} />)}</div></section>
      <section class="an-section" aria-labelledby="an-n">
        <h2 id="an-n">In-app metrics</h2>
        <div class="an-cards"><article class="an-card">
          <div class="an-state"><span class="badge">Not configured</span></div>
          <p class="small" style={{ margin: 0 }}>{data.native.reason}</p>
          <p class="small muted" style={{ margin: 0 }}>No numbers are shown here until a server-side read credential exists for the hosts above. The studio never displays estimated or placeholder metrics.</p>
        </article></div>
      </section>
    </>
  );
}
