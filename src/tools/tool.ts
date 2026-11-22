import { z } from "zod";
import type { ToolSchema } from "../llm/provider.ts";
import type { Permission } from "../skills/permissions.ts";

/** blocked = never run; high = always ask; medium = ask (or session-approve); low = auto-run. */
export type RiskLevel = "low" | "medium" | "high" | "blocked";

export interface Risk {
  level: RiskLevel;
  /** Human-readable explanations shown in the approval prompt. */
  reasons: string[];
  /** What the call touches, e.g. "write_file:notes.md", "web_fetch:example.com", "run_shell:ls". */
  scope: string;
  /** Whether "allow for the rest of this session" may be offered for this scope. */
  sessionApprovable: boolean;
  /**
   * I-3: the call reuses untrusted text, so it is never pre-approved (session or plan).
   * "control": in an argument that decides what happens (strong warning);
   * "data": in carried content such as file text (a note).
   */
  tainted?: "control" | "data";
}

export interface ToolContext {
  /** Absolute path of the sandboxed workspace directory. */
  workspace: string;
  signal?: AbortSignal;
  sessionId?: string;
  /** Sources of untrusted content (e.g. "web:https://…") seen so far in this turn. */
  untrustedSources?: ReadonlySet<string>;
  /** Skills loaded in this turn and their declared permissions (I-6). */
  activeSkills?: Map<string, Permission[]>;
}

export interface Tool<A = any> {
  name: string;
  description: string;
  schema: z.ZodType<A>;
  /** True if the tool can modify the workspace, so a checkpoint is taken (undo). */
  changesWorkspace: boolean;
  /** True if it changes other state (memory inbox, reminders); used to verify the model's claims. */
  changesState?: boolean;
  /** Rule-based risk assessment (no model involved) — see security/risk.ts. */
  assess(args: A, ctx: ToolContext): Risk | Promise<Risk>;
  /**
   * Tool selection: when set, the tool is offered to the model only if the user's recent
   * messages match (e.g. /\bemail\b/ for the Mail tools). Tools without triggers are always
   * offered. A short tool list keeps small models accurate and saves context.
   */
  triggers?: RegExp;
  /** What a plan step's "target" means for this tool, e.g. "file path" (I-2). */
  targetHint: string;
  /** Risk of a planned step, known only by its target (path, command or URL). Must yield the same scope as assess(). */
  assessTarget(target: string, ctx: ToolContext): Risk;
  /** Short one-line description of the call, for prompts, logs and undo history. */
  summarize(args: A): string;
  /** Optional detail for the approval prompt, e.g. a diff of a file write. */
  preview?(args: A, ctx: ToolContext): Promise<string | undefined>;
  run(args: A, ctx: ToolContext): Promise<string>;
}

/** Identity helper so each tool's args are typed from its zod schema. */
export function defineTool<S extends z.ZodType>(tool: Tool<z.infer<S>> & { schema: S }): Tool<z.infer<S>> {
  return tool;
}

export type ParsedCall =
  | { ok: true; tool: Tool; args: unknown }
  | { ok: false; error: string };

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  constructor(tools: Tool[] = []) {
    for (const tool of tools) this.register(tool);
  }

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) throw new Error(`Tool "${tool.name}" is already registered`);
    this.tools.set(tool.name, tool);
  }

  /** Swaps a tool for another with the same name (used by the evaluation's fake web). */
  replace(tool: Tool): void {
    if (!this.tools.has(tool.name)) throw new Error(`No tool "${tool.name}" to replace`);
    this.tools.set(tool.name, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  /** The tools to offer for a request: those without triggers, plus those whose triggers match `texts`. */
  select(texts: string[]): Tool[] {
    return this.list().filter((tool) => !tool.triggers || texts.some((text) => tool.triggers!.test(text)));
  }

  schemas(tools: Tool[] = this.list()): ToolSchema[] {
    return tools.map((tool) => {
      const { $schema: _, ...parameters } = z.toJSONSchema(tool.schema) as Record<string, unknown>;
      return { name: tool.name, description: tool.description, parameters };
    });
  }

  /**
   * Validates a raw tool call from the model. Errors are written for the model to read,
   * so it can fix its arguments and try again (small models often get JSON slightly wrong).
   */
  parse(name: string, rawArgs: string): ParsedCall {
    const tool = this.tools.get(name);
    if (!tool) {
      return { ok: false, error: `Unknown tool "${name}". Available tools: ${[...this.tools.keys()].join(", ")}.` };
    }
    let json: unknown;
    try {
      json = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch {
      return { ok: false, error: `Arguments for ${name} are not valid JSON: ${rawArgs}. Send a JSON object.` };
    }
    let result = tool.schema.safeParse(json);
    if (!result.success) {
      // Small models often send typed values as strings ("false", "14", "['a']"); repair
      // them where the schema expects another type, then validate again.
      const repaired = repairArguments(json, z.toJSONSchema(tool.schema) as JsonSchema);
      if (repaired !== json) {
        const retry = tool.schema.safeParse(repaired);
        if (retry.success) result = retry;
      }
    }
    if (!result.success) {
      return { ok: false, error: `Invalid arguments for ${name}:\n${z.prettifyError(result.error)}` };
    }
    return { ok: true, tool, args: result.data };
  }
}

interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
}

function expectedType(schema: JsonSchema | undefined): string | undefined {
  if (!schema) return undefined;
  if (typeof schema.type === "string") return schema.type;
  return schema.anyOf?.map(expectedType).find((t) => t && t !== "null");
}

function parseList(text: string): unknown[] | undefined {
  for (const candidate of [text, text.replace(/'/g, '"')]) {
    try {
      const value = JSON.parse(candidate);
      if (Array.isArray(value)) return value;
    } catch {
      /* try the next form */
    }
  }
  const items = text.split(",").map((s) => s.trim()).filter(Boolean);
  return items.length ? items : undefined;
}

/**
 * Converts string values to the type the schema expects: "true"/"false" → boolean,
 * "14" → number, "['a','b']" / "a, b" → array. Returns the input unchanged if nothing applied.
 */
export function repairArguments(args: unknown, schema: JsonSchema): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args) || !schema.properties) return args;
  let changed = false;
  const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };
  const required = new Set((schema as { required?: string[] }).required ?? []);
  for (const [key, value] of Object.entries(out)) {
    // Small models send null for optional arguments they don't use; treat it as "not given".
    if (value === null && !required.has(key)) {
      delete out[key];
      changed = true;
      continue;
    }
    if (typeof value !== "string") continue;
    const type = expectedType(schema.properties[key]);
    const text = value.trim();
    let fixed: unknown = value;
    if (type === "boolean" && /^(true|false)$/i.test(text)) fixed = text.toLowerCase() === "true";
    else if ((type === "number" || type === "integer") && text !== "" && Number.isFinite(Number(text))) fixed = Number(text);
    else if (type === "array") fixed = parseList(text) ?? value;
    if (fixed !== value) {
      out[key] = fixed;
      changed = true;
    }
  }
  return changed ? out : args;
}
