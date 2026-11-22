/**
 * Runs fixed JavaScript for Automation (JXA) scripts against the user's Mac apps.
 *
 * Injection safety: a script is always one of the constants below, never built from model
 * output. Values travel as a single JSON argument placed after "--". Without the "--",
 * osascript parses an argument such as `-e …` as more script code (verified on macOS),
 * so the separator is what keeps model-chosen text from becoming code.
 */
export type ScriptRunner = (script: string, input: unknown, signal?: AbortSignal) => Promise<string>;

const TIMEOUT_MS = 30_000;

export const osascript: ScriptRunner = async (script, input, signal) => {
  const proc = Bun.spawn(["osascript", "-l", "JavaScript", "-e", script, "--", JSON.stringify(input)], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: "/usr/bin:/bin" },
  });
  const kill = () => proc.kill();
  const timer = setTimeout(kill, TIMEOUT_MS);
  signal?.addEventListener("abort", kill, { once: true });
  try {
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(explain(err.trim()) ?? `the Mac app script failed (exit ${code})`);
    return out.trim();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", kill);
  }
};

/** Turns common osascript errors into something the user can act on. */
function explain(stderr: string): string | undefined {
  if (/-1743|not authori[sz]ed|Not allowed to send Apple events/i.test(stderr)) {
    return "macOS blocked access to the app. Allow it in System Settings → Privacy & Security → Automation (for your terminal), then try again.";
  }
  if (/-600|isn't running|Application can't be found/i.test(stderr)) return "the app could not be opened.";
  const message = /Error: (.*?)(?: \(-?\d+\))?$/m.exec(stderr)?.[1];
  return message ? `the Mac app reported: ${message}` : stderr || undefined;
}

// ---- scripts --------------------------------------------------------------------------
// Each one reads `argv[0]` as JSON and returns JSON. Shared helpers are prepended.

const PRELUDE = `
function input(argv) { return JSON.parse(argv[0]); }
function html(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function paragraphs(text) { return String(text).split("\\n").map(function (l) { return "<div>" + (l ? html(l) : "<br>") + "</div>"; }).join(""); }
function notesFolder(Notes, name, create) {
  var account = Notes.defaultAccount();
  var found = account.folders.whose({ name: name })();
  if (found.length) return found[0];
  if (!create) return null;
  var folder = Notes.Folder({ name: name });
  account.folders.push(folder);
  return account.folders.whose({ name: name })()[0];
}
`;

const script = (body: string) => `${PRELUDE}\nfunction run(argv) { var a = input(argv); ${body} }`;

export const SCRIPTS = {
  notesSearch: script(`
    var Notes = Application("Notes");
    var found = Notes.notes.whose({ _or: [{ name: { _contains: a.query } }, { plaintext: { _contains: a.query } }] })();
    return JSON.stringify(found.slice(0, a.limit).map(function (n) {
      return { title: n.name(), folder: n.container().name(), modified: n.modificationDate().toISOString(), snippet: n.plaintext().slice(0, 240) };
    }));`),

  notesRead: script(`
    var Notes = Application("Notes");
    var found = Notes.notes.whose({ name: a.title })();
    if (!found.length) return JSON.stringify(null);
    var n = found[0];
    return JSON.stringify({ title: n.name(), folder: n.container().name(), text: n.plaintext().slice(0, a.maxChars) });`),

  notesCreate: script(`
    var Notes = Application("Notes");
    var folder = notesFolder(Notes, a.folder, true);
    folder.notes.push(Notes.Note({ body: "<div><h1>" + html(a.title) + "</h1></div>" + paragraphs(a.body) }));
    return JSON.stringify({ ok: true });`),

  notesAppend: script(`
    var Notes = Application("Notes");
    var folder = notesFolder(Notes, a.folder, false);
    var found = folder ? folder.notes.whose({ name: a.title })() : [];
    if (!found.length) return JSON.stringify({ ok: false });
    found[0].body = found[0].body() + paragraphs(a.text);
    return JSON.stringify({ ok: true });`),

  mailRecent: script(`
    var Mail = Application("Mail");
    var messages = a.unreadOnly ? Mail.inbox.messages.whose({ readStatus: false })() : Mail.inbox.messages();
    var some = messages.slice(0, Math.min(messages.length, 50)).map(function (m) {
      return { from: m.sender(), subject: m.subject(), date: m.dateReceived().toISOString(), unread: !m.readStatus(), m: m };
    });
    some.sort(function (x, y) { return x.date < y.date ? 1 : -1; });
    return JSON.stringify(some.slice(0, a.count).map(function (x) {
      return { from: x.from, subject: x.subject, date: x.date, unread: x.unread, preview: x.m.content().slice(0, a.previewChars) };
    }));`),

  mailDraft: script(`
    var Mail = Application("Mail");
    var message = Mail.OutgoingMessage({ subject: a.subject, content: a.body, visible: true });
    Mail.outgoingMessages.push(message);
    a.to.forEach(function (address) { message.toRecipients.push(Mail.Recipient({ address: address })); });
    Mail.activate();
    return JSON.stringify({ ok: true });`),

  calendarList: script(`
    var Calendar = Application("Calendar");
    var start = new Date(a.from), end = new Date(a.to), out = [];
    Calendar.calendars().forEach(function (cal) {
      cal.events.whose({ _and: [{ startDate: { _greaterThan: start } }, { startDate: { _lessThan: end } }] })().forEach(function (e) {
        out.push({ title: e.summary(), start: e.startDate().toISOString(), end: e.endDate().toISOString(), location: e.location() || "", calendar: cal.name() });
      });
    });
    out.sort(function (x, y) { return x.start < y.start ? -1 : 1; });
    return JSON.stringify(out.slice(0, 50));`),

  calendarAdd: script(`
    var Calendar = Application("Calendar");
    var cals = a.calendar ? Calendar.calendars.whose({ name: a.calendar })() : Calendar.calendars.whose({ writable: true })();
    if (!cals.length) return JSON.stringify({ ok: false, error: a.calendar ? "no calendar named " + a.calendar : "no writable calendar" });
    cals[0].events.push(Calendar.Event({ summary: a.title, startDate: new Date(a.start), endDate: new Date(a.end), description: a.notes || "" }));
    return JSON.stringify({ ok: true, calendar: cals[0].name() });`),
} as const;
