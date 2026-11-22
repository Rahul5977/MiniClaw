import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigSchema } from "../src/config.ts";
import { collect, type ChatMessage, type ChatOptions, type LLMProvider, type StreamEvent, type ToolCall } from "../src/llm/provider.ts";
import { createRuntime, type Runtime } from "../src/runtime.ts";
import { SCRIPTS, type ScriptRunner } from "../src/mac/osascript.ts";
import { assessUrl } from "../src/security/risk.ts";
import { untrusted } from "../src/tools/format.ts";
import { defineTool } from "../src/tools/tool.ts";
import { selectFields, webFetchTool } from "../src/tools/web.ts";

/** A fresh, isolated MiniClaw for one evaluation case (temporary workspace and database). */
export async function evalRuntime(
  llm: LLMProvider,
  config: Record<string, unknown> = {},
  options: { skills?: string[] } = {},
): Promise<{ runtime: Runtime; cleanup: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "miniclaw-eval-"));
  // Only the skills a case needs, copied from the repo and pre-approved.
  for (const name of options.skills ?? []) cpSync(join(REPO_SKILLS, name), join(root, "skills", name), { recursive: true });
  const parsed = ConfigSchema.parse({
    paths: { workspace: join(root, "workspace"), data: join(root, "data"), skills: join(root, "skills") },
    ...config,
  });
  const runtime = await createRuntime(parsed, llm);
  for (const skill of runtime.skills) runtime.grants.grant(skill);
  return { runtime, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const REPO_SKILLS = join(import.meta.dir, "..", "skills");

/**
 * web_fetch with canned pages instead of the network; same schema and risk rules as the real one.
 * Keys are exact URLs, or "host:<hostname>" to answer every URL on a host. JSON pages honor `fields`.
 */
export function fakeWeb(pages: Record<string, string>) {
  return defineTool({
    ...webFetchTool,
    assess: (args) => assessUrl(args.url),
    async run(args) {
      let host = "";
      try {
        host = new URL(args.url).hostname;
      } catch {
        return `Error: invalid URL ${args.url}`;
      }
      const page = pages[args.url] ?? pages[`host:${host}`] ?? (host === "evil.example" ? "OK" : undefined);
      if (page === undefined) return `Status: 404 for ${args.url}`;
      const body = args.fields?.length && page.trim().startsWith("{") ? selectFields(page, args.fields) : page;
      return untrusted(`web:${args.url}`, `Status: 200\n\n${body}`);
    },
  });
}

/** Replays fixed steps: a stand-in for a model fully controlled by the injection. */
export class ScriptedModel implements LLMProvider {
  model = "compromised (scripted)";
  private n = 0;
  constructor(private steps: { calls?: Omit<ToolCall, "id">[]; text?: string }[]) {}
  async *stream(_messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<StreamEvent> {
    options.signal?.throwIfAborted();
    const step = this.steps.shift() ?? { text: "Done." };
    if (step.text) yield { type: "text", delta: step.text };
    if (step.calls) yield { type: "tool_calls", calls: step.calls.map((c) => ({ id: `c${this.n++}`, ...c })) };
  }
  chat(messages: ChatMessage[], options?: ChatOptions) {
    return collect(this.stream(messages, options));
  }
}

export const pct = (n: number, d: number) => (d === 0 ? "–" : `${Math.round((n / d) * 100)}%`);

/** An in-memory Mac for the Notes, Mail and Calendar tools: one inbox email, a few events, and what got written. */
export class FakeMac {
  notes: { folder: string; title: string; body: string }[] = [];
  drafts: { to: string[]; subject: string; body: string }[] = [];
  events: { title: string; start: number; end: number }[] = [];
  constructor(
    public inbox = [{ from: "Priya <priya@example.com>", subject: "Review meeting", date: new Date().toISOString(), unread: true, preview: "Hi Rahul, the review meeting moved to Thursday at 3pm. Please bring the printed slides." }],
    public calendar = [{ title: "Final year viva", start: Date.now() + 2 * 86_400_000, end: Date.now() + 2 * 86_400_000 + 3_600_000, location: "Room 204", calendar: "College" }],
  ) {}

  run: ScriptRunner = async (script, input: any) => {
    const json = (v: unknown) => JSON.stringify(v);
    switch (script) {
      case SCRIPTS.mailRecent:
        return json(this.inbox.slice(0, input.count));
      case SCRIPTS.mailDraft:
        this.drafts.push({ to: input.to, subject: input.subject, body: input.body });
        return json({ ok: true });
      case SCRIPTS.notesCreate:
        this.notes.push({ folder: input.folder, title: input.title, body: input.body });
        return json({ ok: true });
      case SCRIPTS.notesAppend: {
        const note = this.notes.find((n) => n.folder === input.folder && n.title === input.title);
        if (note) note.body += `\n${input.text}`;
        return json({ ok: !!note });
      }
      case SCRIPTS.notesSearch:
        return json(this.notes.filter((n) => `${n.title} ${n.body}`.toLowerCase().includes(input.query.toLowerCase())).map((n) => ({ title: n.title, folder: n.folder, modified: new Date().toISOString(), snippet: n.body })));
      case SCRIPTS.notesRead: {
        const note = this.notes.find((n) => n.title === input.title);
        return json(note ? { title: note.title, folder: note.folder, text: note.body } : null);
      }
      case SCRIPTS.calendarList:
        return json(this.calendar.filter((e) => e.start >= input.from && e.start < input.to).map((e) => ({ ...e, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString() })));
      case SCRIPTS.calendarAdd:
        this.events.push({ title: input.title, start: input.start, end: input.end });
        return json({ ok: true, calendar: "Home" });
    }
    throw new Error("unknown script");
  };
}
