/** Stand-alone Notebook demo: the real editor on a browser-only store. Built by scripts/build-notebook-demo.mjs. */
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Notebook } from "./ws/Notebook";
import { localStore } from "./notebook/store";

const store = localStore("jy-nb-demo-v1");
const SAMPLE = `## The problem
Sample write-up, for design only. I wanted to see how much power a small 3D-printed turbine could make on my desk fan, and whether blade angle mattered as much as people say.

## What I built
Three blade sets printed at 12, 18 and 24 degrees, a cheap DC motor as the generator, and a logger that read voltage every 100 ms. Each run was 60 seconds at the same fan speed.

## What broke
The first hub cracked at the screw hole after two runs. The 24 degree blades wobbled so much the readings were useless until I balanced them with tape.

## What I'd change
Print the hub solid, use a proper bearing, and measure current as well as voltage so I get real power.

## Page idea
The page should feel like air moving. Blades spin as you scroll, and the three angles race each other in a chart that draws itself.
`;

function Demo() {
  const [id, setId] = useState(location.hash.slice(1));
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; t: string }[]>([]);
  useEffect(() => {
    const on = () => setId(location.hash.slice(1));
    addEventListener("hashchange", on);
    void store.list().then(async (l) => {
      if (l.length) { setReady(true); return; }
      await store.create("Sample: Pocket recorder", "Sample write-up, for design only. Short notes so far.");
      const n = await store.create("Sample: Desk wind turbine", SAMPLE);
      await store.save(n.id, { rev: n.rev, status: "writing", slug: "desk-wind-turbine", reason: "status" });
      location.hash = n.id;
      setReady(true);
    });
    return () => removeEventListener("hashchange", on);
  }, []);
  const toast = (t: string) => { const k = Date.now(); setToasts((x) => [...x, { id: k, t }]); setTimeout(() => setToasts((x) => x.filter((y) => y.id !== k)), 3500); };
  return (
    <>
      {ready && <Notebook store={store} openId={id} open={(n) => { location.hash = n; }} toast={toast} />}
      <div class="demo-toasts" aria-live="polite">{toasts.map((x) => <p key={x.id}>{x.t}</p>)}</div>
    </>
  );
}
render(<Demo />, document.getElementById("app")!);
