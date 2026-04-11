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

const LEVEL_ONE_MARKER = "<!-- better-prompt:refinement-level=1 -->";
const LEVEL_TWO_MARKER = "<!-- better-prompt:refinement-level=2 -->";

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
  accomodate: "accommodate",
  bttr: "better",
  btr: "better",
  expernce: "experience",
  exprnce: "experience",
  expreence: "experience",
  expereince: "experience",
  swht: "with",
  wth: "with",
  toosl: "tools",
  tols: "tools",
  lern: "learn",
  langauge: "language",
  qulity: "quality",
  fomrat: "format",
  promt: "prompt",
  prmpt: "prompt",
  prmt: "prompt",
  imrpove: "improve",
  bter: "better",
  wrt: "write",
  lean: "learn",
  pls: "please",
  plz: "please",
  hlp: "help",
  writ: "write",
  revw: "review",
  cn: "can",
  mk: "make",
  begnrs: "beginners",
  wnat: "want",
  gud: "good",
  rite: "write",
  dis: "this",
  assitant: "assistant",
  sumarize: "summarize",
  txt: "text",
  mak: "make",
  fr: "for",
  optimiztion: "optimization",
  genrate: "generate",
  shud: "should",
  consise: "concise",
  outpt: "output",
  refne: "refine",
  requst: "request",
  prod: "production",
  vry: "very",
  shrt: "short",
  lrn: "learn",
  hv: "have",
  gve: "give",
  ans: "answer",
  u: "you"
};

const PHRASE_FIXES: Array<[RegExp, string]> = [
  [/\bi wrt\b/gi, "I want"],
  [/\bi write better prompt\b/gi, "I want better prompts"],
  [/\bi want better prompt\b/gi, "I want better prompts"],
  [/\bto learn ai tools\b/gi, "to learn AI tools effectively"],
  [/\b(?:i\s+)?want good prompt\b/gi, "I want a good prompt"],
  [/\bimprove this prompt make pro\b/gi, "Improve this prompt and make it professional"],
  [/\bwrite better prompt want to\b/gi, "I want to write better prompts"],
  [/\bai tool learn plan prompt\b/gi, "Create a learning plan prompt for AI tools"],
  [/\bto explain code to non tech\b/gi, "to explain code to non-technical users"],
  [/\bi have no context just make it pro\b/gi, "I have no context. Make it professional"],
  [/\bthis is not good improve with format\b/gi, "Improve this request with clearer structure and format"],
  [/\bneed prompt for summarize text\b/gi, "Need a prompt to summarize text"],
  [/\bchatgpt\b/gi, "ChatGPT"],
  [/\bnodejs\b/gi, "Node.js"],
  [/\bapi\b/gi, "API"],
  [/\bsql\b/gi, "SQL"],
  [/\bjson\b/gi, "JSON"],
  [/\bno yapping\b/gi, "using concise wording"],
  [/\bfor non tech\b/gi, "for non-technical users"],
  [/\bfinal answer only no reasoning\b/gi, "final answer only with minimal reasoning"],
  [/\bi want to have\b/gi, "I want to"],
  [/\bi want to better experience with ai\b/gi, "I want a better experience with AI"],
  [/\bi want to better experience\b/gi, "I want a better experience"],
  [/\band i want\b/gi, "and I want"],
  [/\bai tools to learn\b/gi, "AI tools for learning"],
  [/\bbetter experience with ai\b/gi, "better experience with AI"],
  [/\bimrpove\b/gi, "improve"]
];

const VARIANT_SUFFIXES = [
  "Deliver a complete, production-ready answer for end users with clear language and practical steps.",
  "Improve the wording first, then provide a polished final answer that is easy for non-experts to follow.",
  "Return a concise final answer focused on what to do and what result to expect."
];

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

function sentenceCase(input: string): string {
  if (input.length === 0) {
    return input;
  }

  return input.charAt(0).toUpperCase() + input.slice(1);
}

function polishGrammar(input: string): string {
  let text = input.replace(/\b4\b/g, "for");

  for (const [pattern, replacement] of PHRASE_FIXES) {
    text = text.replace(pattern, replacement);
  }

  text = text
    .replace(/\bi\b/g, "I")
    .replace(/\bai\b/g, "AI")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/([,.;!?])(\S)/g, "$1 $2")
    .replace(/\s{2,}/g, " ")
    .trim();

  text = text
    .replace(/\bI\s+I\s+want\b/g, "I want")
    .replace(/\bNode\.\s+js\b/g, "Node.js");

  return sentenceCase(text);
}

function normalizeDraftForRewrite(input: string): string {
  let text = normalizeText(input);

  text = text
    .replace(/<!--\s*better-prompt:refinement-level=\d+\s*-->/gi, "")
    .trim();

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

  while (/^refined request:\s*/i.test(text)) {
    text = text.replace(/^refined request:\s*/i, "").trim();
  }

  text = polishGrammar(text);

  text = text.replace(/\s+\./g, ".").trim();

  if (/\breadme\b/i.test(text)) {
    return "Create a production-ready README focused on end users. Explain how to use the app, what users can accomplish, and practical usage details. Exclude maintainer-only or internal instructions.";
  }

  if (text.length === 0) {
    return "Improve this draft request with clear structure and actionable output.";
  }

  const sentence = sentenceCase(text);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function getRefinementLevel(input: string): number {
  if (input.includes(LEVEL_TWO_MARKER)) {
    return 2;
  }

  if (input.includes(LEVEL_ONE_MARKER)) {
    return 1;
  }

  return 0;
}

function inferVariantRefinementLevel(input: string): number {
  if (getRefinementLevel(input) >= 2 || /prompt quality score:\s*100\/100/i.test(input)) {
    return 2;
  }

  if (
    getRefinementLevel(input) === 1
    || /\brefined request:\b/i.test(input)
    || VARIANT_SUFFIXES.some((suffix) => input.toLowerCase().includes(suffix.toLowerCase()))
  ) {
    return 1;
  }

  return 0;
}

function stripVariantSuffixes(text: string): string {
  let cleaned = text;

  VARIANT_SUFFIXES.forEach((suffix) => {
    const escaped = suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\s*${escaped}\\s*`, "gi");
    cleaned = cleaned.replace(regex, " ");
  });

  cleaned = cleaned.replace(/\s{2,}/g, " ").trim();
  return cleaned;
}

function buildLevelOnePrompt(cleaned: string, tone: PromptTone): string {
  return [
    LEVEL_ONE_MARKER,
    cleaned,
    `Respond in a ${tone} tone with clear, practical wording.`
  ].join("\n\n");
}

function buildLevelTwoPrompt(cleaned: string, tone: PromptTone): string {
  return [
    LEVEL_TWO_MARKER,
    "Role:",
    "You are a senior expert prompt engineer focused on producing precise, actionable outputs.",
    "",
    "Task:",
    cleaned,
    "",
    "Context:",
    "The request should be optimized for clarity, correctness, and practical usability by end users.",
    "",
    "Constraints:",
    "- Keep the response factual and avoid unsupported claims.",
    "- Resolve grammar and spelling issues before finalizing output.",
    "- Keep wording concise, unambiguous, and implementation-ready.",
    `- Use a ${tone} tone while preserving user intent.`,
    "",
    "Output Format:",
    "1. Refined Prompt",
    "2. Why This Is Better (3 bullets)",
    "3. Optional Follow-up Questions (if needed)"
  ].join("\n");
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

export function refinePrompt(rawPrompt: string, tone: PromptTone): RefinementResult {
  const refinementLevel = getRefinementLevel(rawPrompt);

  if (refinementLevel >= 2) {
    return {
      refinedPrompt: rawPrompt.trim(),
      summary: ["Maximum refinement reached. Prompt is already at quality score 100/100."],
      followUpQuestions: []
    };
  }

  const normalized = normalizeDraftForRewrite(rawPrompt);

  if (refinementLevel === 1) {
    return {
      refinedPrompt: buildLevelTwoPrompt(normalized, tone),
      summary: [
        "Applied super-refinement with explicit role, context, constraints, and output format.",
        "Prompt quality score raised to 100/100.",
        "Further refinement attempts will return maximum-refinement status."
      ],
      followUpQuestions: []
    };
  }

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

  const refinedPrompt = buildLevelOnePrompt(cleaned, tone);

  return {
    refinedPrompt,
    summary,
    followUpQuestions
  };
}

export function buildPromptVariants(rawPrompt: string, tone: PromptTone): PromptVariant[] {
  const inferredLevel = inferVariantRefinementLevel(rawPrompt);

  if (inferredLevel >= 2) {
    return [
      {
        title: "Maximum Refinement Reached",
        rationale: "Prompt is already super-refined at score 100/100.",
        prompt: "Maximum refinement reached. This prompt is already in super-refined form."
      }
    ];
  }

  const cleaned = stripVariantSuffixes(normalizeDraftForRewrite(rawPrompt));

  if (inferredLevel === 1) {
    const superRefinedCore = buildLevelTwoPrompt(cleaned, tone);
    return [
      {
        title: "Super-Refined (Score 100)",
        rationale: "Adds explicit role, context, constraints, and output format.",
        prompt: [
          superRefinedCore,
          "",
          "Style Guidance:",
          "- Prefer complete and implementation-ready answers."
        ].join("\n")
      },
      {
        title: "Super-Refined (Clarity First)",
        rationale: "Optimized for concise clarity and low ambiguity.",
        prompt: [
          superRefinedCore,
          "",
          "Style Guidance:",
          "- Prioritize brevity and unambiguous wording.",
          "- Use short sentences and direct terminology."
        ].join("\n")
      },
      {
        title: "Super-Refined (Execution First)",
        rationale: "Optimized for actionability and stepwise execution.",
        prompt: [
          superRefinedCore,
          "",
          "Style Guidance:",
          "- Emphasize execution order and practical next steps.",
          "- Highlight assumptions before recommendations."
        ].join("\n")
      }
    ];
  }

  const implementationPrompt = [
    `Refined request: ${cleaned}`,
    "Deliver a complete, production-ready answer for end users with clear language and practical steps."
  ].join(" ");

  const planningPrompt = [
    `Refined request: ${cleaned}`,
    "Improve the wording first, then provide a polished final answer that is easy for non-experts to follow."
  ].join(" ");

  const conciseExecutionPrompt = [
    `Refined request: ${cleaned}`,
    "Return a concise final answer focused on what to do and what result to expect."
  ].join(" ");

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
