import * as fs from "node:fs";
import * as path from "node:path";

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
  wrting: "writing",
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
  mysef: "myself",
  meking: "making",
  larn: "learn",
  speek: "speak",
  fluidently: "fluently",
  frnch: "french",
  frensh: "french",
  speling: "spelling",
  grammer: "grammar",
  artifical: "artificial",
  artifcial: "artificial",
  artifcax: "artificial",
  prod: "production",
  vry: "very",
  shrt: "short",
  lrn: "learn",
  hv: "have",
  gve: "give",
  ans: "answer",
  u: "you"
};

const PROMPT_VOCABULARY = new Set<string>([
  "a", "an", "and", "answer", "api", "artificial", "as", "assistant", "background", "be", "best", "better",
  "brief", "bullet", "bullets", "business", "by", "can", "chat", "chatgpt", "checklist", "clear", "clearly",
  "code", "concise", "constraints", "context", "create", "csv", "data", "deliver", "design", "detailed",
  "developer", "do", "domain", "draft", "easy", "effective", "end", "engineer", "english", "example",
  "explain", "expert", "facts", "final", "fix", "fluent", "fluently", "for", "format", "from", "french", "generate", "good", "guide",
  "help", "how", "human", "i", "idea", "implement", "implementation", "improve", "improved", "in",
  "include", "intelligence", "into", "is", "it", "json", "language", "learn", "learning", "limit", "list",
  "make", "making", "markdown", "me", "minimal", "model", "must", "my", "myself", "need", "non", "not", "of",
  "only", "optimize", "optimization", "or", "output", "plan", "please", "practical", "precise", "produce",
  "professional", "profile", "project", "prompt", "prompts", "provide", "quality", "refine", "refined", "request",
  "response", "result", "review", "rewrite", "role", "schema", "short", "should", "simple", "speak", "spec", "sql",
  "step", "steps", "structured", "style", "summarize", "summary", "task", "technical", "text", "that", "the",
  "this", "to", "tools", "tone", "understand", "update", "updating", "usage", "use", "user", "users", "using", "want",
  "what", "with", "wording", "write", "writing", "you", "your"
]);

const SHORT_TOKEN_FIXES: Record<string, string> = {
  u: "you",
  ur: "your",
  r: "are",
  cn: "can",
  mk: "make",
  wna: "want",
  wrte: "write"
};

// Leetspeak normalization: convert numbers to letters
const LEETSPEAK_MAP: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b"
};

// Language names for context-aware detection
const LANGUAGE_NAMES = new Set<string>([
  "english", "spanish", "french", "german", "italian", "portuguese", "dutch",
  "swedish", "danish", "norwegian", "finnish", "polish", "russian", "ukrainian",
  "japanese", "korean", "chinese", "mandarin", "cantonese", "hindi", "bengali",
  "arabic", "hebrew", "turkish", "greek", "thai", "vietnamese", "indonesian"
]);

let wordnetLoaded = false;
const WORDNET_LEXICON = new Set<string>();
const WORDNET_PREFIX_INDEX = new Map<string, string[]>();

function registerWordnetLemma(lemma: string): void {
  if (!/^[a-z]{3,14}$/.test(lemma) || WORDNET_LEXICON.has(lemma)) {
    return;
  }

  WORDNET_LEXICON.add(lemma);
  const key = lemma.slice(0, 2);
  const bucket = WORDNET_PREFIX_INDEX.get(key);
  if (bucket) {
    bucket.push(lemma);
    return;
  }

  WORDNET_PREFIX_INDEX.set(key, [lemma]);
}

function loadWordNetLexicon(): void {
  if (wordnetLoaded) {
    return;
  }

  wordnetLoaded = true;

  let dictRoot: string;
  try {
    const nounIndexPath = require.resolve("wordnet-db/dict/index.noun");
    dictRoot = path.dirname(nounIndexPath);
  } catch {
    return;
  }

  const indexFiles = ["index.noun", "index.verb", "index.adj", "index.adv"];

  indexFiles.forEach((fileName) => {
    const filePath = path.join(dictRoot, fileName);

    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch {
      return;
    }

    content.split("\n").forEach((line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith("  ")) {
        return;
      }

      const lemma = trimmed.split(/\s+/)[0]?.toLowerCase();
      if (!lemma || lemma.includes("_") || lemma.includes("-")) {
        return;
      }

      registerWordnetLemma(lemma);
    });
  });
}

function getWordNetCandidatePool(token: string): string[] {
  loadWordNetLexicon();
  const key = token.slice(0, 2);
  return WORDNET_PREFIX_INDEX.get(key) ?? [];
}

const PHRASE_FIXES: Array<[RegExp, string]> = [
  [/\bchatgpt\b/gi, "ChatGPT"],
  [/\bnodejs\b/gi, "Node.js"],
  [/\bapi\b/gi, "API"],
  [/\bsql\b/gi, "SQL"],
  [/\bjson\b/gi, "JSON"],
  [/\bno yapping\b/gi, "using concise wording"],
  [/\bfor non tech users\b/gi, "for non-technical users"],
  [/\bfor non tech\b/gi, "for non-technical users"],
  [/\bfinal answer only no reasoning\b/gi, "final answer only with minimal reasoning"],
  [/\bi want to have\b/gi, "I want to"],
  [/\band i want\b/gi, "and I want"],
  [/\bai tools to learn\b/gi, "AI tools for learning"],
  [/\bbetter experience with ai\b/gi, "better experience with AI"],
  [/\bimrpove\b/gi, "improve"]
];

function applyCaseStyle(source: string, replacement: string): string {
  if (source.toUpperCase() === source) {
    return replacement.toUpperCase();
  }

  const first = source.charAt(0);
  const rest = source.slice(1);
  if (first.toUpperCase() === first && rest.toLowerCase() === rest) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }

  return replacement;
}

function levenshteinDistanceWithin(input: string, target: string, limit: number): number {
  const inputLength = input.length;
  const targetLength = target.length;

  if (Math.abs(inputLength - targetLength) > limit) {
    return limit + 1;
  }

  const previous = new Array<number>(targetLength + 1);
  const current = new Array<number>(targetLength + 1);

  for (let j = 0; j <= targetLength; j += 1) {
    previous[j] = j;
  }

  for (let i = 1; i <= inputLength; i += 1) {
    current[0] = i;
    let rowMin = current[0];

    for (let j = 1; j <= targetLength; j += 1) {
      const substitutionCost = input.charAt(i - 1) === target.charAt(j - 1) ? 0 : 1;
      const deletion = previous[j] + 1;
      const insertion = current[j - 1] + 1;
      const substitution = previous[j - 1] + substitutionCost;
      const value = Math.min(deletion, insertion, substitution);
      current[j] = value;
      if (value < rowMin) {
        rowMin = value;
      }
    }

    if (rowMin > limit) {
      return limit + 1;
    }

    for (let j = 0; j <= targetLength; j += 1) {
      previous[j] = current[j];
    }
  }

  return previous[targetLength];
}

function denormalizeLeetspeakInToken(token: string): string {
  // Only replace numbers with letters WITHIN a single word token
  // Do NOT remove spaces (they should stay between words)
  return token.replace(/[0-9]/g, (char) => LEETSPEAK_MAP[char] || char);
}

function isLanguageContext(text: string, token: string): boolean {
  const lowerText = text.toLowerCase();
  const tokenLower = token.toLowerCase();
  
  // Check if any language keyword appears near the token in the text
  const contextKeywords = ["learn", "speak", "language", "fluent", "native", "accent"];
  const windowStart = Math.max(0, lowerText.indexOf(tokenLower) - 30);
  const windowEnd = Math.min(lowerText.length, windowStart + tokenLower.length + 60);
  const contextWindow = lowerText.slice(windowStart, windowEnd);
  
  return contextKeywords.some((keyword) => contextWindow.includes(keyword));
}

function findClosestVocabularyToken(token: string, fullText: string = ""): string | undefined {
  if (PROMPT_VOCABULARY.has(token)) {
    return token;
  }

  if (token.length < 4 || token.length > 14) {
    return undefined;
  }

  // For language context, check if token is a garbled language name
  if (isLanguageContext(fullText, token)) {
    const languageCandidates = Array.from(LANGUAGE_NAMES);
    let bestLang: string | undefined;
    let bestDist = 3;
    
    languageCandidates.forEach((lang) => {
      const dist = levenshteinDistanceWithin(token, lang, 3);
      if (dist <= 2 && dist < bestDist) {
        bestDist = dist;
        bestLang = lang;
      }
    });
    
    if (bestLang) {
      return bestLang;
    }
  }

  const maxDistance = token.length <= 5 ? 2 : token.length <= 8 ? 2 : 3;
  let best: string | undefined;
  let bestDistance = maxDistance + 1;

  const candidates = new Set<string>([...PROMPT_VOCABULARY, ...getWordNetCandidatePool(token)]);

  candidates.forEach((candidate) => {
    if (maxDistance >= 3 && token.length >= 9 && candidate.slice(0, 3) !== token.slice(0, 3)) {
      return;
    }

    if (Math.abs(candidate.length - token.length) > maxDistance) {
      return;
    }

    const distance = levenshteinDistanceWithin(token, candidate, maxDistance);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  });

  return bestDistance <= maxDistance ? best : undefined;
}

function autoCorrectText(input: string): string {
  // Token-by-token correction without aggressive space removal
  return input.replace(/\b[A-Za-z]{1,}\b/g, (rawToken) => {
    const token = rawToken.toLowerCase();
    
    // Denormalize leetspeak in this token
    const deleeted = denormalizeLeetspeakInToken(token);

    const shortFix = SHORT_TOKEN_FIXES[deleeted];
    if (shortFix) {
      return applyCaseStyle(rawToken, shortFix);
    }

    if (PROMPT_VOCABULARY.has(deleeted)) {
      return applyCaseStyle(rawToken, deleeted);
    }

    const correctedDirect = COMMON_TYPO_FIXES[deleeted];
    if (correctedDirect) {
      return applyCaseStyle(rawToken, correctedDirect);
    }

    const correctedFuzzy = findClosestVocabularyToken(deleeted, input);
    if (!correctedFuzzy || correctedFuzzy === deleeted) {
      return applyCaseStyle(rawToken, deleeted);
    }

    return applyCaseStyle(rawToken, correctedFuzzy);
  });
}

function normalizeIntentStructure(input: string): string {
  return input
    .replace(/\bI\s+learn\s+([A-Za-z]+)\b/gi, "I want to learn $1")
    .replace(/\bI\s+([A-Za-z]+)\s+learn\b/gi, "I want to learn $1")
    .replace(/\blearn\s+(?:that|than)\s+speak\b/gi, "learn to speak")
    .replace(/\blearn\s+([A-Za-z]+)\s+that\s+speak\b/gi, "learn $1 and speak")
    .replace(/\bI\s+want\s+to\s+learn\s+([A-Za-z]+)\s+that\s+speak\s+fluently\b/gi, "I want to learn $1 and speak fluently")
    .replace(/\bI\s+want\s+to\s+learn\s+([A-Za-z]+)\s+speak\b/gi, "I want to learn $1 and speak")
    .replace(/\bI\s+want\s+update\b/gi, "I want to update")
    .replace(/\bto\s+speak\s+fluent\b/gi, "to speak fluently");
}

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
  let text = autoCorrectText(input.replace(/\b4\b/g, "for"));
  text = normalizeIntentStructure(text);

  for (const [pattern, replacement] of PHRASE_FIXES) {
    text = text.replace(pattern, replacement);
  }

  text = text
    .replace(/\bi\b/g, "I")
    .replace(/\bai\b/gi, "AI")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/([,.;!?])(\S)/g, "$1 $2")
    .replace(/\s{2,}/g, " ")
    .trim();

  text = text
    .replace(/\bI\s+I\s+want\b/g, "I want")
    .replace(/\bNode\.\s+js\b/g, "Node.js")
    .replace(/\bnon-technical users users\b/g, "non-technical users")
    .replace(/\bhave rough\b/gi, "have a rough")
    .replace(/\bwant better prompt\b/gi, "want a better prompt")
    .replace(/\bidea make it\b/gi, "idea. Make it")
    .replace(/\b(am|is|are)\s+(\w+)\s+better\s+(AI\s+)?(prompt|request|plan|answer)\b/gi, "$1 $2 a better $3$4")
    .replace(/\bspeak\s+good\b/gi, "speak well")
    .replace(/\b(learn|speak)\s+(french|spanish|english|hindi|german|chinese|japanese|korean|arabic)\b/gi, (_m, verb: string, language: string) => `${verb} ${language.charAt(0).toUpperCase()}${language.slice(1).toLowerCase()}`);

  text = normalizeIntentStructure(text);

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

  text = autoCorrectText(text);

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
