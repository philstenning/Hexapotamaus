import { useState, type FormEvent, type ReactNode } from "react";
import type { FootTargetRejectedMessage } from "@hexapotamaus/brain/viewer-feed-messages";
import { forwardKinematics, type LegGeometry, type Point3 } from "@hexapotamaus/kinematics";
import type { JointAngles, LegPosition, SwitchStates } from "@hexapotamaus/protocol";
import type { FeedConnection, LegReport, LegSession } from "./feed-client.ts";
import { FAULT_LABELS, STATE_STYLES } from "./leg-state-styles.ts";

const CONNECTION_LABELS: Record<FeedConnection | "replay", { text: string; badge: string }> = {
  connecting: { text: "Connecting…", badge: "bg-slate-700 text-slate-300" },
  connected: { text: "Connected", badge: "bg-green-500/20 text-green-300" },
  disconnected: { text: "No brain: retrying", badge: "bg-red-500/20 text-red-300" },
  closed: { text: "Closed", badge: "bg-slate-700 text-slate-300" },
  replay: { text: "Replaying a log", badge: "bg-sky-500/20 text-sky-300" },
};

const SWITCH_LABELS: Record<keyof SwitchStates, string> = {
  coxaLimit: "Coxa limit",
  femurLimit: "Femur limit",
  tibiaLimit: "Tibia limit",
  footTouch: "Foot touch",
  footLoaded: "Foot loaded",
};

interface StatusPanelProps {
  /** "replay" while showing a log instead of the live feed. */
  connection: FeedConnection | "replay";
  geometry: LegGeometry | undefined;
  /** The legs that have reported. */
  legs: LegPosition[];
  selected: LegPosition | undefined;
  onSelect: (leg: LegPosition) => void;
  report: LegReport | undefined;
  /** What the brain knows about the shown leg: chip ID, why it won't drive it, why it faulted. */
  session: LegSession | undefined;
  live: boolean;
  /** How long ago the shown status arrived. */
  ageMs: number | undefined;
  /** The brain's newest setpoint for the shown leg. */
  commanded: JointAngles | undefined;
  /** The shown leg's accepted foot target. */
  footTarget: Point3 | undefined;
  /** Why the brain refused this viewer's newest foot target. */
  rejection: FootTargetRejectedMessage | undefined;
  canSetFootTarget: boolean;
  onSetFootTarget: (target: Point3) => void;
  /** Shown under the header. */
  children?: ReactNode;
}

export function StatusPanel(props: StatusPanelProps) {
  const { connection, geometry, legs, selected, onSelect, report, session, live, ageMs } = props;
  const fault = report?.state === "Fault" ? session?.fault : undefined;
  const connectionLabel = CONNECTION_LABELS[connection];
  return (
    <aside className="flex w-full shrink-0 flex-col gap-5 overflow-y-auto border-t border-slate-800 bg-slate-900 p-4 text-sm md:w-80 md:border-t-0 md:border-l">
      <header className="flex items-center justify-between">
        <h1 className="text-base font-semibold">Hexapotamaus</h1>
        <span className={`rounded px-2 py-0.5 text-xs ${connectionLabel.badge}`}>{connectionLabel.text}</span>
      </header>

      {props.children}

      {legs.length > 1 && (
        <nav className="flex flex-wrap gap-1.5" aria-label="Leg">
          {legs.map((leg) => (
            <button
              key={leg}
              type="button"
              onClick={() => onSelect(leg)}
              className={`rounded px-2.5 py-1 ${leg === selected ? "bg-slate-100 text-slate-900" : "bg-slate-800 hover:bg-slate-700"}`}
            >
              Leg {leg}
            </button>
          ))}
        </nav>
      )}

      {report ? (
        <>
          <Section title={`Leg ${report.leg}`}>
            <div className="flex items-center gap-2">
              <span className={`rounded px-2 py-0.5 font-medium ${STATE_STYLES[report.state].badge}`}>{report.state}</span>
              <span className="text-slate-400">{STATE_STYLES[report.state].meaning}</span>
            </div>
            {fault && (
              <p className="mt-2 font-medium text-red-300">
                {FAULT_LABELS[fault.fault]}
                {fault.joint && ` (${fault.joint})`}
              </p>
            )}
            {report.setpointClamped && <p className="mt-2 text-amber-300">Setpoint clamped to the joint ranges</p>}
            {session?.problem && <p className="mt-2 text-red-300">{session.problem.message}</p>}
            {session?.chipId && <p className="mt-2 font-mono text-xs text-slate-500">Chip ID {session.chipId}</p>}
            {!live && (
              <p className="mt-2 text-amber-300">
                {connection === "connected" || connection === "replay" ? `No status for ${((ageMs ?? 0) / 1000).toFixed(1)} s` : "Last known: the brain is away"}
              </p>
            )}
          </Section>

          <Section title="Joint angles">
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 font-mono tabular-nums">
              {(["coxa", "femur", "tibia"] as const).map((joint) => (
                <Row key={joint} label={joint} value={`${report.angles[joint].toFixed(2)}°`} />
              ))}
            </dl>
          </Section>

          {geometry && <FootPosition geometry={geometry} actual={report.angles} commanded={props.commanded} />}

          <FootTargetForm
            key={report.leg}
            footTarget={props.footTarget}
            rejection={props.rejection}
            enabled={props.canSetFootTarget}
            onSubmit={props.onSetFootTarget}
          />

          <Section title="Switches">
            <ul className="space-y-1">
              {(Object.keys(SWITCH_LABELS) as (keyof SwitchStates)[]).map((name) => (
                <li key={name} className="flex items-center justify-between">
                  <span>{SWITCH_LABELS[name]}</span>
                  <span className={report.switches[name] ? "font-medium text-red-300" : "text-slate-500"}>
                    {report.switches[name] ? "tripped" : "open"}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      ) : (
        <p className="text-slate-400">No leg has reported yet.</p>
      )}

      {geometry && (
        <Section title="Geometry">
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 font-mono tabular-nums">
            <Row label="coxa" value={`${geometry.coxa} mm`} />
            <Row label="femur" value={`${geometry.femur} mm`} />
            <Row label="tibia" value={`${geometry.tibia} mm`} />
            <Row label="tibia offset" value={`${geometry.tibiaOffset}°`} />
          </dl>
        </Section>
      )}
    </aside>
  );
}

/** The foot where the leg reports it (actual) and where the brain's setpoint puts it (commanded). */
function FootPosition({ geometry, actual, commanded }: { geometry: LegGeometry; actual: JointAngles; commanded: JointAngles | undefined }) {
  const actualFoot = forwardKinematics(geometry, actual).foot;
  const commandedFoot = commanded && forwardKinematics(geometry, commanded).foot;
  const mm = (n: number | undefined) => (n === undefined ? "–" : n.toFixed(1));
  return (
    <Section title="Foot (leg frame, mm)">
      <table className="w-full font-mono tabular-nums">
        <thead className="text-xs text-slate-500">
          <tr>
            <th />
            <th className="text-right font-normal">actual</th>
            <th className="text-right font-normal text-yellow-300/80">commanded</th>
          </tr>
        </thead>
        <tbody>
          {(["x", "y", "z"] as const).map((axis) => (
            <tr key={axis}>
              <td className="text-slate-400">{axis}</td>
              <td className="text-right">{mm(actualFoot[axis])}</td>
              <td className="text-right">{mm(commandedFoot?.[axis])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {commandedFoot && (
        <p className="mt-1 text-xs text-slate-400">
          Off by{" "}
          {Math.hypot(actualFoot.x - commandedFoot.x, actualFoot.y - commandedFoot.y, actualFoot.z - commandedFoot.z).toFixed(2)} mm
        </p>
      )}
    </Section>
  );
}

/** The spec's default stance: the foot 80 mm out from the femur joint and 110 mm below it. */
const DEFAULT_TARGET: Point3 = { x: 130, y: 0, z: -110 };

/** Sends the brain a foot target, and shows why it refused the last one. */
function FootTargetForm({
  footTarget,
  rejection,
  enabled,
  onSubmit,
}: {
  footTarget: Point3 | undefined;
  rejection: FootTargetRejectedMessage | undefined;
  enabled: boolean;
  onSubmit: (target: Point3) => void;
}) {
  const start = footTarget ?? DEFAULT_TARGET;
  const [fields, setFields] = useState({ x: String(start.x), y: String(start.y), z: String(start.z) });
  const values = (["x", "y", "z"] as const).map((axis) => (fields[axis].trim() === "" ? Number.NaN : Number(fields[axis])));
  const valid = values.every(Number.isFinite);

  function submit(event: FormEvent) {
    event.preventDefault();
    const [x, y, z] = values as [number, number, number];
    if (valid) onSubmit({ x, y, z });
  }

  return (
    <Section title="Foot target">
      <form onSubmit={submit} className="flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-1.5">
          {(["x", "y", "z"] as const).map((axis) => (
            <label key={axis} className="flex items-center gap-1">
              <span className="text-slate-400">{axis}</span>
              <input
                type="number"
                step="any"
                value={fields[axis]}
                onChange={(event) => setFields({ ...fields, [axis]: event.target.value })}
                className="w-full min-w-0 rounded bg-slate-800 px-1.5 py-1 font-mono tabular-nums"
              />
            </label>
          ))}
        </div>
        <button
          type="submit"
          disabled={!enabled || !valid}
          className="rounded bg-yellow-400 px-2.5 py-1 font-medium text-slate-900 hover:bg-yellow-300 disabled:opacity-40"
        >
          Move foot
        </button>
        {footTarget && (
          <p className="text-xs text-slate-400">
            Target ({footTarget.x}, {footTarget.y}, {footTarget.z})
          </p>
        )}
        {rejection && <p className="text-red-300">Refused: {rejection.message}</p>}
      </form>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right">{value}</dd>
    </>
  );
}
