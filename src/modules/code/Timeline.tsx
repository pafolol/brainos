import { Check, FileText, FlaskConical, Loader2, ShieldQuestion, TerminalSquare, TriangleAlert, Wrench, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { TimelineItem } from "../../core/agent/sessionState";
import { useAgentStore } from "../../stores/agentStore";
import { useCodeUi } from "./codeUi";

function StateIcon({ state }: { state: "running" | "done" | "failed" | "passed" }) {
  if (state === "running") return <Loader2 className="size-[1.05rem] animate-spin text-muted" />;
  if (state === "failed") return <X className="size-[1.05rem] text-[var(--sig-websocket)]" />;
  return <Check className="size-[1.05rem] text-[var(--sig-controller)]" />;
}

function Row({ icon, children, trailing }: { icon: ReactNode; children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-panel px-4 py-2 text-[0.98rem] text-text/90">
      <span className="flex-none text-muted [&>svg]:size-[1.1rem]">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing}
    </div>
  );
}

function Output({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <pre className="scroll-y m-0 mt-1 max-h-[11rem] rounded-xl bg-black/35 px-4 py-2 font-mono text-[0.85rem] leading-[1.55] text-text/80">
      {text.trim()}
    </pre>
  );
}

function Item({ item, details }: { item: TimelineItem; details: boolean }) {
  switch (item.kind) {
    case "message":
      return (
        <div
          className={`max-w-[88%] whitespace-pre-wrap rounded-[1.3rem] px-5 py-3 text-[1.08rem] leading-[1.5] ${
            item.role === "user"
              ? "self-end rounded-br-md bg-[color-mix(in_srgb,var(--accent)_24%,transparent)]"
              : "self-start rounded-bl-md bg-panel-strong"
          }`}
        >
          {item.text}
          {item.streaming && <span className="caret" />}
        </div>
      );
    case "thinking":
      return details ? <div className="px-2 text-[0.95rem] italic text-faint">{item.text}</div> : null;
    case "tool":
      return (
        <Row icon={item.tool === "read" ? <FileText /> : <Wrench />} trailing={<StateIcon state={item.state} />}>
          {item.title}
          {item.detail && <span className="ml-2 text-[var(--sig-websocket)]">{item.detail}</span>}
        </Row>
      );
    case "command":
      return (
        <div>
          <Row icon={<TerminalSquare />} trailing={<StateIcon state={item.state} />}>
            <span className="font-mono text-[0.92rem]">{item.command}</span>
          </Row>
          {(details || item.state === "failed") && <Output text={item.output} />}
        </div>
      );
    case "test":
      return (
        <div>
          <Row icon={<FlaskConical />} trailing={<StateIcon state={item.state} />}>
            <span className="font-mono text-[0.92rem]">{item.command}</span>
            <span className="ml-3 text-muted">{item.summary}</span>
          </Row>
          {(details || item.state === "failed") && <Output text={item.output} />}
        </div>
      );
    case "request":
      return (
        <Row icon={<ShieldQuestion />} trailing={item.resolved ? <Check className="size-[1.05rem] text-muted" /> : undefined}>
          <span className={item.resolved ? "text-muted" : "font-semibold text-p300"}>{item.title}</span>
          {item.detail && <span className="ml-3 font-mono text-[0.9rem] text-muted">{item.detail}</span>}
        </Row>
      );
    case "error":
      return (
        <div className="flex gap-3 rounded-xl border border-[color-mix(in_srgb,var(--sig-websocket)_40%,transparent)] px-4 py-3 text-[0.98rem] text-[var(--sig-websocket)]">
          <TriangleAlert className="mt-0.5 size-[1.1rem] flex-none" />
          <span className="min-w-0 break-words">{item.message}</span>
        </div>
      );
    case "notice":
      return <div className="self-center text-[0.9rem] text-faint">{item.text}</div>;
  }
}

/** What the agent has said and done, newest at the bottom. */
export function Timeline() {
  const timeline = useAgentStore((s) => s.session.timeline);
  const status = useAgentStore((s) => s.session.status);
  const details = useCodeUi((s) => s.details);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [timeline, status]);

  if (timeline.length === 0) {
    return (
      <div className="grid min-h-0 flex-1 place-items-center text-center">
        <div>
          <div className="font-display text-[1.9rem] font-light leading-tight">What should the agent do?</div>
          <div className="mt-3 text-[1.05rem] text-muted">Pick a suggestion, type a task, or point at something in the preview.</div>
        </div>
      </div>
    );
  }

  return (
    <div ref={scroller} className="scroll-y flex min-h-0 flex-1 flex-col gap-2.5 pr-2">
      {timeline.map((item) => (
        <Item key={`${item.kind}:${item.id}`} item={item} details={details} />
      ))}
      {status === "working" && (
        <div className="flex items-center gap-2 px-2 text-[0.95rem] text-muted">
          <Loader2 className="size-[1rem] animate-spin" /> Working
        </div>
      )}
    </div>
  );
}
