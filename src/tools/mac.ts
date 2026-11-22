import { z } from "zod";
import { osascript, SCRIPTS, type ScriptRunner } from "../mac/osascript.ts";
import { makeRisk } from "../security/risk.ts";
import type { Risk } from "./tool.ts";
import { untrusted } from "./format.ts";
import { defineTool, type Tool } from "./tool.ts";

/**
 * Tools for the user's own Mac apps (Notes, Mail, Calendar), through AppleScript.
 *
 * They reach outside the workspace sandbox, so the rules are stricter than for files:
 * - Everything read from an app is <untrusted>: emails, shared notes and calendar invites
 *   are written by other people and are the classic prompt-injection route. Taint
 *   tracking (I-3) then flags any call that reuses that text, e.g. pasting an email
 *   into a URL or using an address found in it as a recipient.
 * - Notes are only created or changed inside one folder (default "MiniClaw"), the Notes
 *   equivalent of the workspace.
 * - Email is never sent. mail_draft opens a draft in Mail and the user presses Send.
 *   A recipient outside `mac.mailContacts` makes the draft high risk.
 * - App changes can't be undone with /undo (git checkpoints only cover the workspace),
 *   and the approval prompt says so.
 */

export interface MacOptions {
  notesFolder: string;
  /** Addresses the user writes to; anyone else makes mail_draft high risk. */
  mailContacts: string[];
  /** Calendar for new events; default: the first writable one. */
  calendar?: string;
}

// Shown only when the user's message mentions the app (tool selection), so the
// tool list stays short for small models.
const NOTES = /\bnotes?\b(?!\.\w)|\bnotes app\b/i;
const MAIL = /\b(e-?mails?|mail|inbox|drafts?)\b/i;
const CALENDAR = /\b(calendar|meetings?|events?|appointments?|schedule)\b/i;

const NO_UNDO = "can't be undone with /undo";
const MAX_NOTE_CHARS = 6_000;
const PREVIEW_CHARS = 400;

/** Source names end up inside source="…", so quotes and angle brackets are dropped. */
const sourceName = (kind: string, name: string) => `${kind}:${String(name ?? "").replace(/["<>\n]/g, "").slice(0, 80)}`;

const parse = <T>(json: string): T => JSON.parse(json) as T;

/** "YYYY-MM-DD HH:MM" in local time, or null. */
export function parseLocal(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi);
  return date.getMonth() === mo - 1 && date.getDate() === d && h < 24 && mi < 60 ? date : null;
}

const when = (iso: string) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function createMacTools(options: MacOptions, run: ScriptRunner = osascript): Tool[] {
  const folder = options.notesFolder;
  const contacts = new Set(options.mailContacts.map((c) => c.trim().toLowerCase()));

  const notesSearch = defineTool({
    name: "notes_search",
    description: "Search the user's Apple Notes by words in the title or text. Returns titles and short snippets.",
    schema: z.object({ query: z.string().min(1).max(100), limit: z.number().int().min(1).max(20).default(5) }),
    changesWorkspace: false,
    triggers: NOTES,
    targetHint: "search words",
    assess: () => makeRisk("medium", "notes_read", ["reads your private notes"]),
    assessTarget: () => makeRisk("medium", "notes_read", ["reads your private notes"]),
    summarize: (a) => `search notes for "${a.query}"`,
    async run(a, ctx) {
      const notes = parse<{ title: string; folder: string; modified: string; snippet: string }[]>(
        await run(SCRIPTS.notesSearch, { query: a.query, limit: a.limit }, ctx.signal),
      );
      if (notes.length === 0) return `No notes contain "${a.query}".`;
      return notes
        .map((n) => untrusted(sourceName("note", n.title), `${n.title} (folder ${n.folder}, edited ${when(n.modified)})\n${n.snippet}`))
        .join("\n");
    },
  });

  const notesRead = defineTool({
    name: "notes_read",
    description: "Read one of the user's Apple Notes by its exact title (see notes_search).",
    schema: z.object({ title: z.string().min(1).max(200) }),
    changesWorkspace: false,
    triggers: NOTES,
    targetHint: "note title",
    assess: () => makeRisk("medium", "notes_read", ["reads your private notes"]),
    assessTarget: () => makeRisk("medium", "notes_read", ["reads your private notes"]),
    summarize: (a) => `read note "${a.title}"`,
    async run(a, ctx) {
      const note = parse<{ title: string; folder: string; text: string } | null>(
        await run(SCRIPTS.notesRead, { title: a.title, maxChars: MAX_NOTE_CHARS }, ctx.signal),
      );
      if (!note) return `No note is titled "${a.title}". Use notes_search to find the exact title.`;
      return untrusted(sourceName("note", note.title), note.text);
    },
  });

  const writeRisk = (what: string): Risk =>
    makeRisk("medium", "notes_write", [`${what} in the "${folder}" folder of Notes`, `${NO_UNDO} (delete or edit it in Notes)`]);

  const notesCreate = defineTool({
    name: "notes_create",
    description: `Create a new note in the user's Apple Notes (in the "${folder}" folder).`,
    schema: z.object({ title: z.string().min(1).max(200), body: z.string().max(20_000) }),
    changesWorkspace: false,
    changesState: true,
    triggers: NOTES,
    targetHint: "note title",
    assess: () => writeRisk("creates a note"),
    assessTarget: () => writeRisk("creates a note"),
    summarize: (a) => `create note "${a.title}"`,
    preview: async (a) => `${a.title}\n${a.body}`,
    async run(a, ctx) {
      await run(SCRIPTS.notesCreate, { folder, title: a.title, body: a.body }, ctx.signal);
      return `Created the note "${a.title}" in the "${folder}" folder of Notes.`;
    },
  });

  const notesAppend = defineTool({
    name: "notes_append",
    description: `Add text to the end of an existing note in the "${folder}" folder of Apple Notes. Other notes can't be changed.`,
    schema: z.object({ title: z.string().min(1).max(200), text: z.string().min(1).max(20_000) }),
    changesWorkspace: false,
    changesState: true,
    triggers: NOTES,
    targetHint: "note title",
    assess: () => writeRisk("adds text to a note"),
    assessTarget: () => writeRisk("adds text to a note"),
    summarize: (a) => `append to note "${a.title}"`,
    preview: async (a) => `+ ${a.text.split("\n").join("\n+ ")}`,
    async run(a, ctx) {
      const result = parse<{ ok: boolean }>(await run(SCRIPTS.notesAppend, { folder, title: a.title, text: a.text }, ctx.signal));
      if (!result.ok) {
        return `Error: there is no note titled "${a.title}" in the "${folder}" folder. MiniClaw can only change notes in that folder; create one with notes_create.`;
      }
      return `Added the text to the note "${a.title}".`;
    },
  });

  const mailRecent = defineTool({
    name: "mail_read_recent",
    description: "Read the newest emails in the user's Mail inbox: sender, subject, date and the start of the text.",
    schema: z.object({ count: z.number().int().min(1).max(20).default(5), unread_only: z.boolean().default(false) }),
    changesWorkspace: false,
    triggers: MAIL,
    targetHint: "nothing",
    assess: () => makeRisk("medium", "mail_read", ["reads your email (emails are treated as untrusted: they can hide prompt injections)"]),
    assessTarget: () => makeRisk("medium", "mail_read", ["reads your email"]),
    summarize: (a) => `read ${a.count} ${a.unread_only ? "unread" : "recent"} emails`,
    async run(a, ctx) {
      const mails = parse<{ from: string; subject: string; date: string; unread: boolean; preview: string }[]>(
        await run(SCRIPTS.mailRecent, { count: a.count, unreadOnly: a.unread_only, previewChars: PREVIEW_CHARS }, ctx.signal),
      );
      if (mails.length === 0) return a.unread_only ? "No unread emails." : "The inbox is empty.";
      return mails
        .map((m) =>
          untrusted(
            sourceName("email from", m.from),
            `From: ${m.from}\nSubject: ${m.subject}\nDate: ${when(m.date)}${m.unread ? " (unread)" : ""}\n\n${m.preview}`,
          ),
        )
        .join("\n");
    },
  });

  const draftRisk = (to: string[]): Risk => {
    const unknown = to.filter((address) => !contacts.has(address.toLowerCase()));
    const reasons = [`opens an email draft to ${to.join(", ")}; nothing is sent until you press Send in Mail`];
    if (unknown.length) {
      reasons.push(`${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not in your contacts list (mac.mailContacts)`);
    }
    const risk = makeRisk(unknown.length ? "high" : "medium", `mail_draft:${[...to].sort().join(",").toLowerCase()}`, reasons);
    return { ...risk, sessionApprovable: unknown.length === 0 };
  };

  const mailDraft = defineTool({
    name: "mail_draft",
    description: "Write an email as a draft in the user's Mail app. It is NOT sent: the user reviews it and presses Send.",
    schema: z.object({
      to: z.array(z.email()).min(1).max(10).describe("Recipient email addresses"),
      subject: z.string().max(300),
      body: z.string().max(20_000),
    }),
    changesWorkspace: false,
    changesState: true,
    triggers: MAIL,
    targetHint: "recipient email address",
    assess: (a) => draftRisk(a.to),
    assessTarget: (target) => draftRisk(target.split(/[,\s]+/).filter(Boolean)),
    summarize: (a) => `draft email to ${a.to.join(", ")}: "${a.subject}"`,
    preview: async (a) => `To: ${a.to.join(", ")}\nSubject: ${a.subject}\n\n${a.body}`,
    async run(a, ctx) {
      await run(SCRIPTS.mailDraft, { to: a.to, subject: a.subject, body: a.body }, ctx.signal);
      return `Opened a draft to ${a.to.join(", ")} in Mail. It has not been sent: the user reviews it and presses Send.`;
    },
  });

  const calendarList = defineTool({
    name: "calendar_list",
    description: "List the user's calendar events for the next few days (repeating events may be missing).",
    schema: z.object({ days: z.number().int().min(1).max(31).default(7) }),
    changesWorkspace: false,
    triggers: CALENDAR,
    targetHint: "number of days",
    // Read-only and stays on the Mac; invitations are still untrusted text.
    assess: () => makeRisk("low", "calendar_read", ["reads your calendar"]),
    assessTarget: () => makeRisk("low", "calendar_read", ["reads your calendar"]),
    summarize: (a) => `list calendar events for ${a.days} days`,
    async run(a, ctx) {
      const from = Date.now();
      const events = parse<{ title: string; start: string; end: string; location: string; calendar: string }[]>(
        await run(SCRIPTS.calendarList, { from, to: from + a.days * 86_400_000 }, ctx.signal),
      );
      if (events.length === 0) return `No events in the next ${a.days} days.`;
      const lines = events.map((e) => `- ${when(e.start)}–${new Date(e.end).toTimeString().slice(0, 5)} ${e.title}${e.location ? ` @ ${e.location}` : ""} (${e.calendar})`);
      return untrusted("calendar", lines.join("\n"));
    },
  });

  const addRisk = makeRisk("medium", "calendar_write", ["adds an event to your calendar", `${NO_UNDO} (delete it in Calendar)`]);

  const calendarAdd = defineTool({
    name: "calendar_add",
    description: 'Add an event to the user\'s calendar. start is local time "YYYY-MM-DD HH:MM".',
    schema: z.object({
      title: z.string().min(1).max(200),
      start: z.string().describe('"YYYY-MM-DD HH:MM", 24-hour local time'),
      duration_minutes: z.number().int().min(5).max(24 * 60).default(60),
      notes: z.string().max(2_000).optional(),
    }),
    changesWorkspace: false,
    changesState: true,
    triggers: CALENDAR,
    targetHint: "event title",
    assess: () => addRisk,
    assessTarget: () => addRisk,
    summarize: (a) => `add "${a.title}" to the calendar at ${a.start}`,
    async run(a, ctx) {
      const start = parseLocal(a.start);
      if (!start) return `Error: could not understand start "${a.start}". Use "YYYY-MM-DD HH:MM".`;
      const end = start.getTime() + a.duration_minutes * 60_000;
      const result = parse<{ ok: boolean; calendar?: string; error?: string }>(
        await run(SCRIPTS.calendarAdd, { title: a.title, start: start.getTime(), end, notes: a.notes, calendar: options.calendar }, ctx.signal),
      );
      if (!result.ok) return `Error: ${result.error}.`;
      return `Added "${a.title}" on ${when(start.toISOString())} (${a.duration_minutes} min) to the "${result.calendar}" calendar.`;
    },
  });

  return [notesSearch, notesRead, notesCreate, notesAppend, mailRecent, mailDraft, calendarList, calendarAdd];
}
