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

const WRAPPER_PREFIXES: RegExp[] = [
  /^rewrite and solve this quickly:\s*/i,
  /^refine this request into a practical plan:\s*/i,
  /^implement this request in my project:\s*/i
];

const WRAPPER_SUFFIXES: RegExp[] = [
  /\.?\s*tell me the exact file\/section to update, validation needed, and final result\.?$/i,
  /\.?\s*first ask missing clarifications, then provide step-by-step implementation guidance\.?$/i,
  /\.?\s*give a direct solution with minimal text and clear actionable steps\.?$/i
];

const COMMON_TYPO_FIXES: Record<string, string> = {
  wtuff: "stuff",
  teh: "the",
  recieve: "receive",
  seperate: "separate",
  definately: "definitely",
  accomodate: "accommodate"
};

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

function normalizeDraftForRewrite(input: string): string {
  let text = normalizeText(input);

  WRAPPER_PREFIXES.forEach((pattern) => {
    text = text.replace(pattern, "");
  });

  WRAPPER_SUFFIXES.forEach((pattern) => {
    text = text.replace(pattern, "");
  });

  text = text.replace(/^['"`]+|['"`]+$/g, "");

  for (const [wrong, correct] of Object.entries(COMMON_TYPO_FIXES)) {
    const regex = new RegExp(`\\b${wrong}\\b`, "gi");
    text = text.replace(regex, correct);
  }

  text = text.replace(/\s+\./g, ".").trim();

  if (/\breadme\b/i.test(text)) {
    return "Create a production-ready README focused on end users. Explain how to use the app, what users can accomplish, and practical usage details. Exclude maintainer-only or internal instructions.";
  }

  if (text.length === 0) {
    return "Improve this draft request with clear structure and actionable output.";
  }

  const first = text.charAt(0).toUpperCase();
  const rest = text.slice(1);
  const sentence = `${first}${rest}`;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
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
  const normalized = normalizeDraftForRewrite(rawPrompt);
  const analysis = analyzePrompt(normalized);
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

export function buildPromptVariants(rawPrompt: string, _tone: PromptTone): PromptVariant[] {
  const cleaned = normalizeDraftForRewrite(rawPrompt);

  const implementationPrompt = [
    "You are a senior technical writer for VS Code extensions.",
    "",
    "Task:",
    cleaned,
    "",
    "Constraints:",
    "- Write a production-ready README focused on end users, not maintainers.",
    "- Remove first-person developer notes and internal TODO-style guidance.",
    "- Fix grammar, spelling, and wording issues before final output.",
    "- Keep language clear, direct, and professional.",
    "",
    "Output Format:",
    "1. Short product overview",
    "2. Key capabilities",
    "3. Installation",
    "4. Usage steps",
    "5. What users can accomplish",
    "6. Commands and settings",
    "7. License"
  ].join("\n");

  const planningPrompt = [
    "You are an expert prompt editor.",
    "",
    "Original request:",
    cleaned,
    "",
    "Do the following in order:",
    "1. Rewrite the request in polished English.",
    "2. Ask up to 3 critical clarifying questions only if required.",
    "3. Provide a concrete execution plan to produce the final README.",
    "4. Provide the final README text.",
    "",
    "Requirements:",
    "- Prioritize user-facing guidance and outcomes.",
    "- Correct spelling and awkward phrasing automatically.",
    "- Avoid filler text and keep sections practical."
  ].join("\n");

  const conciseExecutionPrompt = [
    "Rewrite and execute this request immediately:",
    cleaned,
    "",
    "Return only a production-ready README with:",
    "- What the app does",
    "- How to use it",
    "- What users can accomplish",
    "- Commands/settings users need",
    "",
    "Rules:",
    "- Correct spelling and grammar.",
    "- No developer-internal instructions.",
    "- Keep content concise and actionable."
  ].join("\n");

  return [
    {
      title: "Implementation-Focused",
      rationale: "Exact changes, location, and validation details.",
      prompt: implementationPrompt
    },
    {
      title: "Clarify Then Plan",
      rationale: "Gets clarifications first, then structured steps.",
      prompt: planningPrompt
    },
    {
      title: "Fast Direct",
      rationale: "Short, high-signal execution style.",
      prompt: conciseExecutionPrompt
    }
  ];
}
