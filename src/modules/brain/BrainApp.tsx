import { AnimatePresence, motion } from "framer-motion";
import { Crosshair, MousePointer2, Zap, ZapOff } from "lucide-react";
import { FocusButton, SectionTitle } from "../../components/ui/controls";
import { SOURCE_COLOR, SOURCE_LABEL } from "../../components/ui/signalColors";
import { detectSsvep, randomTarget } from "../../core/demo/demoDirector";
import { useFocusStore } from "../../core/focus/focusStore";
import { describeCommand } from "../../core/input/commands";
import { useSettings } from "../../stores/settingsStore";
import { useTelemetry } from "../../stores/telemetryStore";
import { EegTraces } from "./EegTraces";
import { GazeMap } from "./GazeMap";
import { SignalPipeline } from "./SignalPipeline";

function Readout() {
  const lastCommand = useTelemetry((s) => s.lastCommand);
  const lastIntent = useTelemetry((s) => s.lastIntent);
  const commands = useTelemetry((s) => s.commands);
  const focusedId = useFocusStore((s) => s.focusedId);
  const gazeTargetId = useFocusStore((s) => s.gazeTargetId);
  const threshold = useSettings((s) => s.bci.threshold);

  const confidence = lastIntent?.decision.confidence ?? 0;
  const accepted = lastIntent?.decision.accepted ?? false;

  return (
    <div className="flex h-full flex-col">
      <SectionTitle>Resulting command</SectionTitle>
      <div className="relative h-[4.6rem]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={lastCommand?.id ?? 0}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-x-0 top-0"
          >
            <div className="truncate font-display text-[2.1rem] font-semibold leading-none">
              {lastCommand ? describeCommand(lastCommand.command) : "Waiting"}
            </div>
            {lastCommand && (
              <div className="mt-2 text-[1rem]" style={{ color: SOURCE_COLOR[lastCommand.source] }}>
                from {SOURCE_LABEL[lastCommand.source]}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-panel-strong px-4 py-3">
          <div className="text-[0.88rem] text-muted">Current target</div>
          <div className="mt-1 truncate font-mono text-[1.05rem]">{focusedId ?? "none"}</div>
        </div>
        <div className="rounded-2xl bg-panel-strong px-4 py-3">
          <div className="text-[0.88rem] text-muted">Looking at</div>
          <div className="mt-1 truncate font-mono text-[1.05rem] text-gaze">{gazeTargetId ?? "none"}</div>
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[1.02rem] font-semibold text-muted">Intent</span>
          <span className="text-[0.95rem]" style={{ color: accepted ? "var(--sig-controller)" : "var(--muted)" }}>
            {lastIntent ? (accepted ? "Accepted" : "Rejected") : "No detection yet"}
          </span>
        </div>
        <div className="relative h-[0.7rem] rounded-full bg-panel-strong">
          <motion.div
            className="absolute inset-y-0 left-0 rounded-full"
            animate={{
              width: `${confidence * 100}%`,
              backgroundColor: accepted ? "var(--sig-ssvep)" : "var(--faint)",
            }}
            transition={{ type: "spring", stiffness: 180, damping: 22 }}
          />
          <div
            className="absolute -inset-y-1 w-[2px] rounded-full bg-text/70"
            style={{ left: `${threshold * 100}%` }}
            title="Threshold"
          />
        </div>
        <div className="mt-2 min-h-[1.5rem] text-[0.98rem] text-muted">
          {lastIntent
            ? `${lastIntent.decision.reason} (${Math.round(confidence * 100)}%, needs ${Math.round(threshold * 100)}%)`
            : "An SSVEP at an action's frequency, above the threshold, runs that action."}
        </div>
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-hidden">
        <div className="mb-2 text-[1.02rem] font-semibold text-muted">Incoming</div>
        <div className="flex flex-col gap-1 font-mono text-[0.92rem]">
          {commands.slice(0, 7).map((event, index) => (
            <div key={event.id} className="flex justify-between gap-3" style={{ opacity: 1 - index * 0.12 }}>
              <span className="truncate">{describeCommand(event.command)}</span>
              <span className="flex-none" style={{ color: SOURCE_COLOR[event.source] }}>
                {event.source}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function BrainApp() {
  const stimulusOn = useSettings((s) => s.stimulus.enabled);
  const followPointer = useSettings((s) => s.eyeTracking.followPointer);
  const socketClients = useTelemetry((s) => s.socket.clients);
  const { patch } = useSettings.getState();

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_30rem] grid-rows-[minmax(0,1.25fr)_minmax(0,1fr)_auto] gap-[1.2rem]">
      <section className="panel min-h-0 p-5">
        <SignalPipeline />
      </section>

      <section className="panel row-span-2 min-h-0 p-5">
        <Readout />
      </section>

      <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_27rem] gap-[1.2rem]">
        <section className="panel flex min-h-0 flex-col p-5">
          <SectionTitle aside={socketClients > 0 ? "illustration; decoder is external" : "simulated signal"}>
            EEG, 8 channels
          </SectionTitle>
          <div className="min-h-0 flex-1">
            <EegTraces />
          </div>
        </section>
        <section className="panel flex min-h-0 flex-col p-5">
          <SectionTitle>Targets and gaze</SectionTitle>
          <div className="min-h-0 flex-1">
            <GazeMap />
          </div>
        </section>
      </div>

      <div className="col-span-2 flex flex-none gap-3">
        <FocusButton
          id="brain.flicker"
          label={stimulusOn ? "Stop flicker" : "Flicker actions"}
          icon={stimulusOn ? <ZapOff /> : <Zap />}
          active={stimulusOn}
          priority={1}
          onSelect={() => patch("stimulus", { enabled: !stimulusOn })}
        />
        <FocusButton
          id="brain.detect"
          label="Simulate an SSVEP"
          icon={<Crosshair />}
          onSelect={() => {
            const target = useFocusStore.getState().gazeTargetId ?? randomTarget();
            if (target) detectSsvep(target, 0.9);
          }}
        />
        <FocusButton
          id="brain.weak"
          label="Simulate a weak SSVEP"
          icon={<Crosshair />}
          onSelect={() => {
            const target = useFocusStore.getState().gazeTargetId ?? randomTarget();
            if (target) detectSsvep(target, 0.3 + Math.random() * 0.2);
          }}
        />
        <FocusButton
          id="brain.follow"
          label="Gaze follows pointer"
          icon={<MousePointer2 />}
          active={followPointer}
          onSelect={() => patch("eyeTracking", { enabled: true, followPointer: !followPointer })}
        />
      </div>
    </div>
  );
}
