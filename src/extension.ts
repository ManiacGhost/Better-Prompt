import * as vscode from "vscode";
import { clearTimeout as clearNodeTimeout, setTimeout as setNodeTimeout } from "node:timers";
import {
  analyzePrompt,
  buildPromptVariants,
  refinePrompt,
  type PromptAnalysis,
  type PromptIssueCode,
  type PromptVariant,
  type PromptTone
} from "./refiner";

const DIAGNOSTIC_SOURCE = "better-prompt";
const ONBOARDING_STATE_KEY = "betterPrompt.onboardingSeen";
const CHAT_PARTICIPANT_ID = "better-prompt.chat";

type ExternalModelConfig = {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

type ExternalAttemptResult<T> = {
  value: T;
  source: "external" | "local";
  reason?: string;
};

type ExternalFetchResponse = {
  ok: boolean;
  json: () => Promise<unknown>;
};

type ExternalFetchRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

type ExternalFetch = (input: string, init?: ExternalFetchRequestInit) => Promise<ExternalFetchResponse>;

const ISSUE_TEMPLATES: Record<PromptIssueCode, string> = {
  missingRole: "Role:\nYou are a senior domain expert for this task.",
  missingContext: "Context:\nProject background, audience, and constraints go here.",
  missingConstraints: "Constraints:\n- Keep the answer fact-based.\n- Mention assumptions clearly.\n- Keep response under 250 words.",
  missingOutputFormat: "Output Format:\n1. Brief answer\n2. Key reasoning\n3. Actionable next steps"
};

type SuggestionsNode =
  | { kind: "empty" }
  | { kind: "variantsHeader" }
  | { kind: "variantOption"; index: number; variant: PromptVariant }
  | { kind: "variantCopy"; index: number; prompt: string }
  | { kind: "variantLine"; line: string }
  | { kind: "score"; score: number; hasIssues: boolean }
  | { kind: "healthy" }
  | { kind: "issue"; code: PromptIssueCode; message: string; suggestion: string }
  | { kind: "refineAction" };

function createPromptPreviewLines(prompt: string, maxLines: number, wrapWidth: number): string[] {
  const sourceLines = prompt
    .replace(/\r\n/g, "\n")
    .split("\n")
    .flatMap((line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return [""];
      }

      const chunks: string[] = [];
      let remaining = trimmed;

      while (remaining.length > wrapWidth) {
        const splitAt = remaining.lastIndexOf(" ", wrapWidth);
        const boundary = splitAt > 0 ? splitAt : wrapWidth;
        chunks.push(remaining.slice(0, boundary).trim());
        remaining = remaining.slice(boundary).trim();
      }

      if (remaining.length > 0) {
        chunks.push(remaining);
      }

      return chunks;
    })
    .filter((line) => line.length > 0);

  if (sourceLines.length <= maxLines) {
    return sourceLines;
  }

  const visible = sourceLines.slice(0, maxLines);
  visible[maxLines - 1] = `${visible[maxLines - 1]} ...`;
  return visible;
}

class SuggestionsProvider implements vscode.TreeDataProvider<SuggestionsNode> {
  private readonly emitter = new vscode.EventEmitter<SuggestionsNode | undefined>();
  private analysis: PromptAnalysis | undefined;
  private variants: PromptVariant[] | undefined;
  private isEmpty = true;

  readonly onDidChangeTreeData = this.emitter.event;

  update(analysis: PromptAnalysis | undefined, isEmpty: boolean): void {
    this.analysis = analysis;
    this.variants = undefined;
    this.isEmpty = isEmpty;
    this.emitter.fire(undefined);
  }

  showVariants(variants: PromptVariant[]): void {
    this.variants = variants;
    this.analysis = undefined;
    this.isEmpty = false;
    this.emitter.fire(undefined);
  }

  getTreeItem(element: SuggestionsNode): vscode.TreeItem {
    switch (element.kind) {
      case "empty":
        return new vscode.TreeItem("Add or select a prompt to see suggestions.", vscode.TreeItemCollapsibleState.None);
      case "variantsHeader": {
        const item = new vscode.TreeItem("Better Prompt suggestions", vscode.TreeItemCollapsibleState.None);
        item.description = "Generated from selected text";
        return item;
      }
      case "variantOption": {
        const item = new vscode.TreeItem(
          `Option ${element.index + 1}: ${element.variant.title}`,
          vscode.TreeItemCollapsibleState.Collapsed
        );
        item.description = element.variant.rationale;
        return item;
      }
      case "variantCopy": {
        const item = new vscode.TreeItem(`Copy Option ${element.index + 1}`, vscode.TreeItemCollapsibleState.None);
        item.command = {
          command: "betterPrompt.copyGeneratedPrompt",
          title: `Copy Option ${element.index + 1}`,
          arguments: [element.prompt]
        };
        return item;
      }
      case "variantLine": {
        const item = new vscode.TreeItem(element.line, vscode.TreeItemCollapsibleState.None);
        item.tooltip = element.line;
        return item;
      }
      case "score": {
        const item = new vscode.TreeItem(`Prompt quality score: ${element.score}/100`, vscode.TreeItemCollapsibleState.None);
        item.description = element.hasIssues ? "Improvements available" : "Looks complete";
        return item;
      }
      case "healthy":
        return new vscode.TreeItem("No critical prompt issues found.", vscode.TreeItemCollapsibleState.None);
      case "issue": {
        const item = new vscode.TreeItem(element.message, vscode.TreeItemCollapsibleState.None);
        item.description = element.suggestion;
        item.command = {
          command: "betterPrompt.applyIssueFix",
          title: "Apply prompt fix",
          arguments: [element.code]
        };
        return item;
      }
      case "refineAction": {
        const item = new vscode.TreeItem("Refine + Copy active prompt", vscode.TreeItemCollapsibleState.None);
        item.command = {
          command: "betterPrompt.refineAndCopy",
          title: "Refine + Copy active prompt"
        };
        return item;
      }
      default:
        return new vscode.TreeItem("Suggestion", vscode.TreeItemCollapsibleState.None);
    }
  }

  getChildren(element?: SuggestionsNode): SuggestionsNode[] {
    if (element?.kind === "variantOption") {
      const previewLines = createPromptPreviewLines(element.variant.prompt, 8, 72);
      const lineNodes = previewLines.map((line) => ({ kind: "variantLine", line } as SuggestionsNode));
      return [
        { kind: "variantCopy", index: element.index, prompt: element.variant.prompt },
        ...lineNodes
      ];
    }

    if (element) {
      return [];
    }

    if (this.isEmpty) {
      return [{ kind: "empty" }];
    }

    if (this.variants && this.variants.length > 0) {
      const variantItems = this.variants.map((variant, index) => ({ kind: "variantOption", index, variant } as SuggestionsNode));
      return [{ kind: "variantsHeader" }, ...variantItems];
    }

    if (!this.analysis) {
      return [];
    }

    if (this.analysis.issues.length === 0) {
      return [
        { kind: "score", score: this.analysis.score, hasIssues: false },
        { kind: "healthy" },
        { kind: "refineAction" }
      ];
    }

    const issueItems = this.analysis.issues.map((issue) => ({
      kind: "issue",
      code: issue.code,
      message: issue.message,
      suggestion: issue.suggestion
    } as SuggestionsNode));

    return [
      { kind: "score", score: this.analysis.score, hasIssues: true },
      ...issueItems,
      { kind: "refineAction" }
    ];
  }
}

class PromptCodeActionProvider implements vscode.CodeActionProvider {
  provideCodeActions(
    _document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];

    for (const diagnostic of context.diagnostics) {
      if (diagnostic.source !== DIAGNOSTIC_SOURCE) {
        continue;
      }

      const code = typeof diagnostic.code === "string" ? diagnostic.code : undefined;
      if (!code) {
        continue;
      }

      const issueCode = code as PromptIssueCode;
      const action = new vscode.CodeAction(`Better Prompt: ${quickFixTitle(issueCode)}`, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.command = {
        command: "betterPrompt.applyIssueFix",
        title: "Apply prompt fix",
        arguments: [issueCode]
      };
      actions.push(action);
    }

    const refineAction = new vscode.CodeAction("Better Prompt: Refine + Copy", vscode.CodeActionKind.QuickFix);
    refineAction.command = {
      command: "betterPrompt.refineAndCopy",
      title: "Refine + Copy"
    };
    actions.push(refineAction);

    return actions;
  }
}

function getConfiguredTone(): PromptTone {
  const config = vscode.workspace.getConfiguration("betterPrompt");
  const tone = config.get<string>("defaultTone", "professional");

  if (tone === "concise" || tone === "detailed" || tone === "friendly") {
    return tone;
  }

  return "professional";
}

function shouldCopyToClipboard(): boolean {
  const config = vscode.workspace.getConfiguration("betterPrompt");
  return config.get<boolean>("copyToClipboard", true);
}

function getExternalModelConfig(): ExternalModelConfig {
  const config = vscode.workspace.getConfiguration("betterPrompt");
  const timeoutRaw = config.get<number>("externalModelTimeoutMs", 20000);

  return {
    enabled: config.get<boolean>("useExternalModel", false),
    apiKey: config.get<string>("externalModelApiKey", "").trim(),
    baseUrl: config.get<string>("externalModelBaseUrl", "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
    model: config.get<string>("externalModel", "gpt-4.1-mini").trim(),
    timeoutMs: Math.max(3000, Number.isFinite(timeoutRaw) ? timeoutRaw : 20000)
  };
}

function isExternalModelReady(config: ExternalModelConfig): boolean {
  return config.enabled && config.apiKey.length > 0 && config.baseUrl.length > 0 && config.model.length > 0;
}

function stripCodeFences(text: string): string {
  return text.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
}

function parseJsonFromModelOutput<T>(content: string): T | undefined {
  const cleaned = stripCodeFences(content);

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startIndex = cleaned.indexOf("{");
    const endIndex = cleaned.lastIndexOf("}");
    if (startIndex < 0 || endIndex <= startIndex) {
      return undefined;
    }

    try {
      return JSON.parse(cleaned.slice(startIndex, endIndex + 1)) as T;
    } catch {
      return undefined;
    }
  }
}

function getFetchImplementation(): ExternalFetch | undefined {
  const candidate = (globalThis as unknown as { fetch?: unknown }).fetch;
  return typeof candidate === "function" ? candidate as ExternalFetch : undefined;
}

async function callExternalModel<T>(
  systemPrompt: string,
  userPrompt: string,
  config: ExternalModelConfig
): Promise<{ data?: T; error?: string }> {
  const fetchImplementation = getFetchImplementation();
  if (!fetchImplementation) {
    return { error: "fetch API is unavailable in this extension host." };
  }

  let timeoutHandle: ReturnType<typeof setNodeTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setNodeTimeout(() => reject(new Error("External model request timed out.")), config.timeoutMs);
  });

  try {
    const response = await Promise.race([
      fetchImplementation(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0.2,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        })
      }),
      timeoutPromise
    ]) as ExternalFetchResponse;

    if (!response.ok) {
      return { error: `external API returned non-success status.` };
    }

    const payload = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      return { error: "external API returned an empty response." };
    }

    const parsed = parseJsonFromModelOutput<T>(content);
    if (!parsed) {
      return { error: "external API response was not valid JSON for expected schema." };
    }

    return { data: parsed };
  } catch {
    return { error: "external API request failed or timed out." };
  } finally {
    if (timeoutHandle) {
      clearNodeTimeout(timeoutHandle);
    }
  }
}

function getExternalConfigIssue(config: ExternalModelConfig): string | undefined {
  if (!config.enabled) {
    return "external model is disabled in settings.";
  }

  if (config.apiKey.length === 0) {
    return "external model API key is missing.";
  }

  if (config.baseUrl.length === 0) {
    return "external model base URL is missing.";
  }

  if (config.model.length === 0) {
    return "external model name is missing.";
  }

  return undefined;
}

async function tryExternalRefinement(rawPrompt: string, tone: PromptTone): Promise<ExternalAttemptResult<ReturnType<typeof refinePrompt>>> {
  const config = getExternalModelConfig();
  const configIssue = getExternalConfigIssue(config);
  if (configIssue || !isExternalModelReady(config)) {
    return {
      value: refinePrompt(rawPrompt, tone),
      source: "local",
      reason: configIssue ?? "external model settings are incomplete."
    };
  }

  const systemPrompt = [
    "You rewrite human draft prompts for high accuracy and relevance.",
    "Return only valid JSON with this exact shape:",
    "{",
    "  \"refinedPrompt\": string,",
    "  \"summary\": string[],",
    "  \"followUpQuestions\": string[]",
    "}",
    "Rules:",
    "- Keep user intent intact.",
    "- Improve grammar, precision, constraints, and output instructions.",
    "- summary must contain 1-3 short bullets.",
    "- followUpQuestions can be empty."
  ].join("\n");

  const userPrompt = [
    `Tone: ${tone}`,
    "Draft prompt:",
    rawPrompt
  ].join("\n\n");

  const external = await callExternalModel<Partial<ReturnType<typeof refinePrompt>>>(systemPrompt, userPrompt, config);
  const data = external.data;
  if (!data || typeof data.refinedPrompt !== "string") {
    return {
      value: refinePrompt(rawPrompt, tone),
      source: "local",
      reason: external.error ?? "external model response did not match expected format."
    };
  }

  const summary = Array.isArray(data.summary)
    ? data.summary.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 3)
    : [];

  const followUpQuestions = Array.isArray(data.followUpQuestions)
    ? data.followUpQuestions.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 5)
    : [];

  return {
    value: {
      refinedPrompt: data.refinedPrompt.trim(),
      summary: summary.length > 0 ? summary : ["Refined using external model."],
      followUpQuestions
    },
    source: "external"
  };
}

async function tryExternalVariants(rawPrompt: string, tone: PromptTone): Promise<ExternalAttemptResult<PromptVariant[]>> {
  const config = getExternalModelConfig();
  const configIssue = getExternalConfigIssue(config);
  if (configIssue || !isExternalModelReady(config)) {
    return {
      value: buildPromptVariants(rawPrompt, tone),
      source: "local",
      reason: configIssue ?? "external model settings are incomplete."
    };
  }

  const systemPrompt = [
    "You generate prompt variants optimized for quality and relevance.",
    "Return only valid JSON with this exact shape:",
    "{",
    "  \"variants\": [",
    "    { \"title\": string, \"rationale\": string, \"prompt\": string }",
    "  ]",
    "}",
    "Rules:",
    "- Return exactly 3 variants.",
    "- Each variant must target a different style (implementation-focused, clarify-then-plan, concise-direct).",
    "- Keep prompts production-ready and specific."
  ].join("\n");

  const userPrompt = [
    `Tone: ${tone}`,
    "Draft prompt:",
    rawPrompt
  ].join("\n\n");

  const external = await callExternalModel<{ variants?: Array<Partial<PromptVariant>> }>(systemPrompt, userPrompt, config);
  const data = external.data;
  const parsedVariants = data?.variants;
  if (!Array.isArray(parsedVariants)) {
    return {
      value: buildPromptVariants(rawPrompt, tone),
      source: "local",
      reason: external.error ?? "external model response did not include variants array."
    };
  }

  const variants = parsedVariants
    .map((variant) => {
      if (
        typeof variant.title !== "string"
        || typeof variant.rationale !== "string"
        || typeof variant.prompt !== "string"
      ) {
        return undefined;
      }

      return {
        title: variant.title.trim(),
        rationale: variant.rationale.trim(),
        prompt: variant.prompt.trim()
      };
    })
    .filter((variant): variant is PromptVariant => Boolean(variant && variant.title && variant.rationale && variant.prompt))
    .slice(0, 3);

  if (variants.length !== 3) {
    return {
      value: buildPromptVariants(rawPrompt, tone),
      source: "local",
      reason: "external model did not return exactly 3 usable variants."
    };
  }

  return {
    value: variants,
    source: "external"
  };
}

async function refinePromptWithFallback(rawPrompt: string, tone: PromptTone): Promise<ExternalAttemptResult<ReturnType<typeof refinePrompt>>> {
  return tryExternalRefinement(rawPrompt, tone);
}

async function buildPromptVariantsWithFallback(rawPrompt: string, tone: PromptTone): Promise<ExternalAttemptResult<PromptVariant[]>> {
  return tryExternalVariants(rawPrompt, tone);
}

async function showRefinedPrompt(rawPrompt: string): Promise<void> {
  await showRefinedPromptInternal(rawPrompt, false);
}

async function showRefinedPromptInternal(rawPrompt: string, forceCopy: boolean): Promise<void> {
  const tone = getConfiguredTone();
  const attempt = await refinePromptWithFallback(rawPrompt, tone);
  const result = attempt.value;

  const doc = await vscode.workspace.openTextDocument({
    content: result.refinedPrompt,
    language: "markdown"
  });
  await vscode.window.showTextDocument(doc, {
    preview: false
  });

  if (forceCopy || shouldCopyToClipboard()) {
    await vscode.env.clipboard.writeText(result.refinedPrompt);
  }

  const questionSuffix = result.followUpQuestions.length > 0
    ? ` | Follow-up questions: ${result.followUpQuestions.length}`
    : "";

  const sourceLabel = attempt.source === "external" ? "external model" : "built-in fallback";
  const reasonSuffix = attempt.reason ? ` | Reason: ${attempt.reason}` : "";

  vscode.window.showInformationMessage(
    `Prompt refined via ${sourceLabel}. ${result.summary.join(" ")}${questionSuffix}${reasonSuffix}`
  );
}

function supportsPromptDiagnostics(document: vscode.TextDocument): boolean {
  const supportedLanguage = document.languageId === "markdown" || document.languageId === "plaintext";
  const supportedScheme = document.uri.scheme === "file" || document.uri.scheme === "untitled";
  return supportedLanguage && supportedScheme;
}

function primaryRange(document: vscode.TextDocument): vscode.Range {
  if (document.lineCount === 0) {
    return new vscode.Range(0, 0, 0, 1);
  }

  const firstLine = document.lineAt(0);
  const endChar = Math.max(1, firstLine.text.length);
  return new vscode.Range(0, 0, 0, endChar);
}

function quickFixTitle(code: PromptIssueCode): string {
  switch (code) {
    case "missingRole":
      return "Add role";
    case "missingContext":
      return "Add context";
    case "missingConstraints":
      return "Add constraints";
    case "missingOutputFormat":
      return "Add output format";
    default:
      return "Apply fix";
  }
}

function getActivePromptSource(): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return undefined;
  }

  const selected = editor.document.getText(editor.selection).trim();
  if (selected.length > 0) {
    return selected;
  }

  const fullText = editor.document.getText().trim();
  return fullText.length > 0 ? fullText : undefined;
}

function getSelectedPromptSource(): string | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return undefined;
  }

  const selected = editor.document.getText(editor.selection).trim();
  return selected.length > 0 ? selected : undefined;
}

async function applyIssueFix(code: PromptIssueCode): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage("Open a prompt document to apply a fix.");
    return;
  }

  const template = ISSUE_TEMPLATES[code];
  const docText = editor.document.getText();

  if (docText.includes(template.split("\n")[0])) {
    vscode.window.showInformationMessage("This fix appears to be already present.");
    return;
  }

  await editor.edit((builder) => {
    if (code === "missingRole") {
      builder.insert(new vscode.Position(0, 0), `${template}\n\n`);
      return;
    }

    const end = editor.document.lineAt(editor.document.lineCount - 1).range.end;
    const prefix = docText.trim().length > 0 ? "\n\n" : "";
    builder.insert(end, `${prefix}${template}`);
  });
}

async function maybeShowOnboarding(context: vscode.ExtensionContext): Promise<void> {
  const config = vscode.workspace.getConfiguration("betterPrompt");
  const onboardingEnabled = config.get<boolean>("showOnboardingOnFirstRun", true);
  if (!onboardingEnabled) {
    return;
  }

  const seen = context.globalState.get<boolean>(ONBOARDING_STATE_KEY, false);
  if (seen) {
    return;
  }

  await context.globalState.update(ONBOARDING_STATE_KEY, true);

  const openDraft = "Open Prompt Draft";
  const openSuggestions = "Open Suggestions";
  const tryChatCommand = "Try /bp in Chat";

  const selected = await vscode.window.showInformationMessage(
    "Welcome to Better Prompt. Start with a Prompt Draft, view live Suggestions, or try @betterprompt /bp in Copilot Chat.",
    openDraft,
    openSuggestions,
    tryChatCommand
  );

  if (selected === openDraft) {
    await vscode.commands.executeCommand("betterPrompt.openPromptDraft");
    return;
  }

  if (selected === openSuggestions) {
    await vscode.commands.executeCommand("workbench.view.extension.betterPrompt");
    await vscode.commands.executeCommand("betterPrompt.suggestionsView.focus");
    return;
  }

  if (selected === tryChatCommand) {
    await vscode.commands.executeCommand("workbench.action.chat.open");
  }
}

function formatVariantMarkdown(index: number, title: string, prompt: string): string {
  const escaped = prompt.replace(/```/g, "``\\`");
  return [
    `### Option ${index}: ${title}`,
    "```text",
    escaped,
    "```",
    ""
  ].join("\n");
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildVariantsWebviewHtml(variants: PromptVariant[], source: "external" | "local", reason?: string): string {
  const sourceLabel = source === "external" ? "External model" : "Built-in fallback";
  const statusMessage = reason ? `${sourceLabel} - ${escapeHtml(reason)}` : sourceLabel;
  const cards = variants.map((variant, index) => {
    const prompt = escapeHtml(variant.prompt);
    const title = escapeHtml(variant.title);
    const rationale = escapeHtml(variant.rationale);

    return [
      `<section class="card">`,
      `  <div class="row">`,
      `    <h3>Option ${index + 1}: ${title}</h3>`,
      `    <button data-index="${index}" class="copy-btn">Copy</button>`,
      `  </div>`,
      `  <p>${rationale}</p>`,
      `  <textarea readonly rows="8" data-index="${index}">${prompt}</textarea>`,
      `</section>`
    ].join("\n");
  }).join("\n");

  return [
    "<!DOCTYPE html>",
    "<html lang=\"en\">",
    "<head>",
    "  <meta charset=\"UTF-8\">",
    "  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">",
    "  <title>Better Prompt Variants</title>",
    "  <style>",
    "    :root { color-scheme: light dark; }",
    "    body { font-family: var(--vscode-font-family); padding: 12px; color: var(--vscode-foreground); }",
    "    .card { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 10px; margin-bottom: 10px; background: var(--vscode-editor-background); }",
    "    .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }",
    "    h3 { margin: 0; font-size: 13px; }",
    "    .status { margin: 8px 0 12px; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-editorWidget-background); font-size: 12px; color: var(--vscode-descriptionForeground); }",
    "    p { margin: 6px 0 8px; color: var(--vscode-descriptionForeground); font-size: 12px; }",
    "    textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 8px; border-radius: 6px; border: 1px solid var(--vscode-input-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-family: var(--vscode-editor-font-family); line-height: 1.35; }",
    "    .copy-btn { border: 1px solid var(--vscode-button-border); background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-radius: 4px; padding: 4px 10px; cursor: pointer; }",
    "    .copy-btn:hover { background: var(--vscode-button-hoverBackground); }",
    "  </style>",
    "</head>",
    "<body>",
    "  <h2>Better Prompt suggestions</h2>",
    "  <p>Generated from selected text.</p>",
    `  <div class=\"status\">Source: ${statusMessage}</div>`,
    cards,
    "  <script>",
    "    const vscode = acquireVsCodeApi();",
    "    document.querySelectorAll('.copy-btn').forEach((button) => {",
    "      button.addEventListener('click', () => {",
    "        const idx = Number(button.getAttribute('data-index'));",
    "        vscode.postMessage({ command: 'copyOption', index: idx });",
    "      });",
    "    });",
    "  </script>",
    "</body>",
    "</html>"
  ].join("\n");
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnosticCollection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  const suggestionsProvider = new SuggestionsProvider();

  const refreshFromEditor = (editor: vscode.TextEditor | undefined): void => {
    if (!editor || !supportsPromptDiagnostics(editor.document)) {
      suggestionsProvider.update(undefined, true);
      return;
    }

    const text = editor.document.getText();
    if (text.trim().length === 0) {
      diagnosticCollection.set(editor.document.uri, []);
      suggestionsProvider.update(undefined, true);
      return;
    }

    const analysis = analyzePrompt(text);
    const range = primaryRange(editor.document);
    const diagnostics = analysis.issues.map((issue) => {
      const diagnostic = new vscode.Diagnostic(range, `${issue.message} ${issue.suggestion}`, vscode.DiagnosticSeverity.Warning);
      diagnostic.source = DIAGNOSTIC_SOURCE;
      diagnostic.code = issue.code;
      return diagnostic;
    });

    diagnosticCollection.set(editor.document.uri, diagnostics);
    suggestionsProvider.update(analysis, false);
  };

  const refineAndCopyCommand = vscode.commands.registerCommand(
    "betterPrompt.refineAndCopy",
    async () => {
      const source = getActivePromptSource();

      if (!source) {
        const userInput = await vscode.window.showInputBox({
          title: "Better Prompt",
          prompt: "Paste your draft prompt to refine and copy",
          placeHolder: "e.g. propose a rollout plan for this API change"
        });

        if (!userInput || userInput.trim().length === 0) {
          return;
        }

        await showRefinedPromptInternal(userInput, true);
        return;
      }

      await showRefinedPromptInternal(source, true);
    }
  );

  const copyGeneratedPromptCommand = vscode.commands.registerCommand(
    "betterPrompt.copyGeneratedPrompt",
    async (promptText: string) => {
      if (!promptText || promptText.trim().length === 0) {
        vscode.window.showWarningMessage("No generated prompt was provided to copy.");
        return;
      }

      await vscode.env.clipboard.writeText(promptText);
      vscode.window.showInformationMessage("Copied prompt to clipboard.");
    }
  );

  const prepareBpForChatCommand = vscode.commands.registerCommand(
    "betterPrompt.prepareBpForChat",
    async () => {
      let promptSource = getSelectedPromptSource();

      if (!promptSource) {
        const clipboardBefore = await vscode.env.clipboard.readText();

        try {
          // Try to copy highlighted text from the currently focused control (including Chat input).
          await vscode.commands.executeCommand("editor.action.clipboardCopyAction");
        } catch {
          // Ignore copy errors and continue with fallback flows.
        }

        const clipboardAfter = await vscode.env.clipboard.readText();
        if (clipboardAfter.trim().length > 0 && clipboardAfter !== clipboardBefore) {
          promptSource = clipboardAfter;
        }
      }

      if (!promptSource || promptSource.trim().length === 0) {
        vscode.window.showWarningMessage("Select text first, then press Ctrl+Alt+Q.");
        return;
      }

      const variantsAttempt = await buildPromptVariantsWithFallback(promptSource.trim(), getConfiguredTone());
      const variants = variantsAttempt.value;
      const panel = vscode.window.createWebviewPanel(
        "betterPrompt.variantsPanel",
        "Better Prompt Variants",
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          retainContextWhenHidden: true
        }
      );

      panel.webview.html = buildVariantsWebviewHtml(variants, variantsAttempt.source, variantsAttempt.reason);

      if (variantsAttempt.source === "local" && variantsAttempt.reason) {
        vscode.window.showInformationMessage(`Using built-in fallback for variants: ${variantsAttempt.reason}`);
      }

      const messageListener = panel.webview.onDidReceiveMessage(async (message: { command?: string; index?: number }) => {
        if (message.command !== "copyOption") {
          return;
        }

        const selectedIndex = typeof message.index === "number" ? message.index : -1;
        const selectedVariant = selectedIndex >= 0 ? variants[selectedIndex] : undefined;
        if (!selectedVariant) {
          return;
        }

        await vscode.env.clipboard.writeText(selectedVariant.prompt);
        vscode.window.showInformationMessage(`Copied Option ${selectedIndex + 1}.`);
      });

      panel.onDidDispose(() => {
        messageListener.dispose();
      });
    }
  );

  const refinePromptCommand = vscode.commands.registerCommand(
    "betterPrompt.refinePrompt",
    async () => {
      const userInput = await vscode.window.showInputBox({
        title: "Better Prompt",
        prompt: "Paste your draft prompt to refine",
        placeHolder: "e.g. write a bug report prompt for my API issue"
      });

      if (!userInput || userInput.trim().length === 0) {
        return;
      }

      await showRefinedPrompt(userInput);
    }
  );

  const refineSelectionCommand = vscode.commands.registerCommand(
    "betterPrompt.refineSelection",
    async () => {
      const editor = vscode.window.activeTextEditor;

      if (!editor) {
        vscode.window.showWarningMessage("Open a text editor and select a prompt first.");
        return;
      }

      const selectedText = editor.document.getText(editor.selection).trim();
      if (!selectedText) {
        vscode.window.showWarningMessage("Select text to refine.");
        return;
      }

      await showRefinedPrompt(selectedText);
    }
  );

  const openPromptDraftCommand = vscode.commands.registerCommand(
    "betterPrompt.openPromptDraft",
    async () => {
      const starter = [
        "Task:",
        "Describe the result you want.",
        "",
        "Context:",
        "Add background information.",
        "",
        "Constraints:",
        "- Mention limits and boundaries.",
        "",
        "Output Format:",
        "- Specify bullets, checklist, JSON, or table."
      ].join("\n");

      const doc = await vscode.workspace.openTextDocument({
        content: starter,
        language: "markdown"
      });
      await vscode.window.showTextDocument(doc, { preview: false });
      refreshFromEditor(vscode.window.activeTextEditor);
    }
  );

  const applyIssueFixCommand = vscode.commands.registerCommand(
    "betterPrompt.applyIssueFix",
    async (code: PromptIssueCode) => {
      await applyIssueFix(code);
      refreshFromEditor(vscode.window.activeTextEditor);
    }
  );

  const refreshSuggestionsCommand = vscode.commands.registerCommand(
    "betterPrompt.refreshSuggestions",
    () => {
      refreshFromEditor(vscode.window.activeTextEditor);
    }
  );

  const chatHandler: vscode.ChatRequestHandler = async (
    request,
    _chatContext,
    stream,
    _token
  ): Promise<vscode.ChatResult> => {
    const promptText = request.prompt.trim();

    if (request.command && request.command !== "bp") {
      stream.markdown("Use `/bp` with this participant to generate improved prompt options.");
      return { metadata: { command: request.command } };
    }

    if (promptText.length === 0) {
      stream.markdown("Please provide a draft prompt after `/bp` so I can improve it.");
      return { metadata: { command: "bp" } };
    }

    stream.progress("Analyzing your prompt and generating stronger variants...");

    const variantsAttempt = await buildPromptVariantsWithFallback(promptText, getConfiguredTone());
    const variants = variantsAttempt.value;
    stream.markdown("## Better Prompt suggestions\n\nHere are 3 refined prompt options. Copy any one and paste it into Copilot chat.");

    if (variantsAttempt.source === "local") {
      const fallbackNote = variantsAttempt.reason
        ? `\n\n_Note: Used built-in fallback because ${variantsAttempt.reason}_`
        : "\n\n_Note: Used built-in fallback._";
      stream.markdown(fallbackNote);
    }

    variants.forEach((variant, index) => {
      stream.markdown(formatVariantMarkdown(index + 1, variant.title, variant.prompt));
      stream.button({
        command: "betterPrompt.copyGeneratedPrompt",
        title: `Copy Option ${index + 1}`,
        arguments: [variant.prompt]
      });
    });

    return { metadata: { command: "bp" } };
  };

  const participant = vscode.chat.createChatParticipant(CHAT_PARTICIPANT_ID, chatHandler);
  participant.iconPath = vscode.Uri.joinPath(context.extensionUri, "media", "better-prompt.svg");

  const treeRegistration = vscode.window.registerTreeDataProvider("betterPrompt.suggestionsView", suggestionsProvider);
  const codeActionRegistration = vscode.languages.registerCodeActionsProvider(
    [
      { language: "markdown", scheme: "file" },
      { language: "markdown", scheme: "untitled" },
      { language: "plaintext", scheme: "file" },
      { language: "plaintext", scheme: "untitled" }
    ],
    new PromptCodeActionProvider(),
    { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
  );

  const onActiveEditorChanged = vscode.window.onDidChangeActiveTextEditor((editor) => {
    refreshFromEditor(editor);
  });

  const onTextChanged = vscode.workspace.onDidChangeTextDocument((event) => {
    const active = vscode.window.activeTextEditor;
    if (!active || event.document.uri.toString() !== active.document.uri.toString()) {
      return;
    }

    refreshFromEditor(active);
  });

  refreshFromEditor(vscode.window.activeTextEditor);

  void maybeShowOnboarding(context);

  context.subscriptions.push(
    diagnosticCollection,
    treeRegistration,
    codeActionRegistration,
    onActiveEditorChanged,
    onTextChanged,
    refineAndCopyCommand,
    copyGeneratedPromptCommand,
    prepareBpForChatCommand,
    refinePromptCommand,
    refineSelectionCommand,
    openPromptDraftCommand,
    applyIssueFixCommand,
    refreshSuggestionsCommand,
    participant
  );
}

export function deactivate(): void {
  // No resources to clean up yet.
}
