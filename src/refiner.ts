export type PromptTone = "professional" | "concise" | "detailed" | "friendly";

export interface RefinementResult {
  refinedPrompt: string;
  summary: string[];
  followUpQuestions: string[];
}

export type PromptIssueCode = "missingRole" | "missingContext" | "missingConstraints" | "missingOutputFormat";

export interface PromptIssue {
  code: PromptIssueCode;
  message: string;
  suggestion: string;
}

export interface PromptAnalysis {
  cleanedPrompt: string;
  signals: PromptSignals;
  issues: PromptIssue[];
  score: number;
}

export interface PromptVariant {
  title: string;
  rationale: string;
  prompt: string;
}

interface PromptSignals {
  hasRole: boolean;
  hasContext: boolean;
  hasConstraints: boolean;
  hasOutputFormat: boolean;
}

const OUTPUT_MARKERS = /(json|table|bullet|csv|markdown|steps|format|schema|template)/i;
const CONSTRAINT_MARKERS = /(must|should|avoid|limit|maximum|minimum|exactly|only|do not|don't|cannot)/i;
const CONTEXT_MARKERS = /(context|background|for|about|audience|domain|project|situation)/i;
const ROLE_MARKERS = /(act as|you are|role|as a|as an)/i;

function detectSignals(input: string): PromptSignals {
  return {
    hasRole: ROLE_MARKERS.test(input),
    hasContext: CONTEXT_MARKERS.test(input),
    hasConstraints: CONSTRAINT_MARKERS.test(input),
    hasOutputFormat: OUTPUT_MARKERS.test(input)
  };
}

function normalizeText(input: string): string {
  return input
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

export function analyzePrompt(rawPrompt: string): PromptAnalysis {
  const cleanedPrompt = normalizeText(rawPrompt);
  const signals = detectSignals(cleanedPrompt);
  const issues: PromptIssue[] = [];

  if (!signals.hasRole) {
    issues.push({
      code: "missingRole",
      message: "Prompt is missing a clear role.",
      suggestion: "Start with a role such as: You are a senior product manager."
    });
  }

  if (!signals.hasContext) {
    issues.push({
      code: "missingContext",
      message: "Prompt does not include enough context.",
      suggestion: "Add project, audience, or background details to reduce ambiguity."
    });
  }

  if (!signals.hasConstraints) {
    issues.push({
      code: "missingConstraints",
      message: "Prompt is missing explicit constraints.",
      suggestion: "Add limits like tone, length, boundaries, or prohibited content."
    });
  }

  if (!signals.hasOutputFormat) {
    issues.push({
      code: "missingOutputFormat",
      message: "Prompt is missing a required output format.",
      suggestion: "Specify output style such as bullets, JSON, checklist, or table."
    });
  }

  const presentSignals = [signals.hasRole, signals.hasContext, signals.hasConstraints, signals.hasOutputFormat]
    .filter((value) => value).length;
  const score = Math.round((presentSignals / 4) * 100);

  return {
    cleanedPrompt,
    signals,
    issues,
    score
  };
}

function toneInstruction(tone: PromptTone): string {
  switch (tone) {
    case "concise":
      return "Use concise language and avoid unnecessary explanation.";
    case "detailed":
      return "Provide thorough detail and explain assumptions clearly.";
    case "friendly":
      return "Use a friendly and approachable tone while staying precise.";
    case "professional":
    default:
      return "Use a professional and direct tone.";
  }
}

export function refinePrompt(rawPrompt: string, tone: PromptTone): RefinementResult {
  const analysis = analyzePrompt(rawPrompt);
  const cleaned = analysis.cleanedPrompt;
  const signals = analysis.signals;

  const summary: string[] = [];
  const followUpQuestions: string[] = [];

  if (!signals.hasRole) {
    summary.push("Added a clear assistant role.");
    followUpQuestions.push("Do you want a specific expert role (for example, product manager or data analyst)?");
  }

  if (!signals.hasContext) {
    summary.push("Added a context section to reduce ambiguity.");
    followUpQuestions.push("What background should the assistant know before answering?");
  }

  if (!signals.hasConstraints) {
    summary.push("Added constraints for quality and scope control.");
    followUpQuestions.push("Are there hard limits like word count, tools, or topics to avoid?");
  }

  if (!signals.hasOutputFormat) {
    summary.push("Added an explicit output format section.");
    followUpQuestions.push("What output format do you prefer (bullets, JSON, checklist, table)?");
  }

  if (summary.length === 0) {
    summary.push("Improved structure and readability while preserving your intent.");
  }

  const refinedPrompt = [
    "You are a helpful expert assistant.",
    "",
    "Task:",
    cleaned,
    "",
    "Context:",
    "Use any provided details and assumptions needed to complete the task accurately.",
    "",
    "Constraints:",
    "- Be precise and avoid unsupported claims.",
    "- If information is missing, ask concise clarifying questions first.",
    `- ${toneInstruction(tone)}`,
    "",
    "Output Format:",
    "1. Brief answer",
    "2. Key reasoning",
    "3. Actionable next steps"
  ].join("\n");

  return {
    refinedPrompt,
    summary,
    followUpQuestions
  };
}

export function buildPromptVariants(rawPrompt: string, tone: PromptTone): PromptVariant[] {
  const base = refinePrompt(rawPrompt, tone).refinedPrompt;

  const implementationPrompt = [
    base,
    "",
    "Implementation Emphasis:",
    "- Produce an implementation-first response.",
    "- Include concrete steps and exact deliverables.",
    "- Highlight edge cases and validation checks."
  ].join("\n");

  const planningPrompt = [
    base,
    "",
    "Planning Emphasis:",
    "- Start with a short plan before implementation details.",
    "- Include risks, assumptions, and trade-offs.",
    "- End with a recommended next action."
  ].join("\n");

  const conciseExecutionPrompt = [
    base,
    "",
    "Execution Emphasis:",
    "- Keep the output concise and practical.",
    "- Focus on the minimum effective solution.",
    "- Return only the most relevant instructions."
  ].join("\n");

  return [
    {
      title: "Strict Implementation",
      rationale: "Best when you want exact, actionable implementation guidance.",
      prompt: implementationPrompt
    },
    {
      title: "Detailed Planner",
      rationale: "Best when you need structure, trade-offs, and decision confidence.",
      prompt: planningPrompt
    },
    {
      title: "Fast Executor",
      rationale: "Best when you want a short, high-signal answer quickly.",
      prompt: conciseExecutionPrompt
    }
  ];
}
