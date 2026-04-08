import * as vscode from "vscode";
import {
  analyzePrompt,
  buildPromptVariants,
  refinePrompt,
  type PromptAnalysis,
  type PromptIssueCode,
  type PromptTone
} from "./refiner";

const DIAGNOSTIC_SOURCE = "better-prompt";
const ONBOARDING_STATE_KEY = "betterPrompt.onboardingSeen";
const CHAT_PARTICIPANT_ID = "better-prompt.chat";

const ISSUE_TEMPLATES: Record<PromptIssueCode, string> = {
  missingRole: "Role:\nYou are a senior domain expert for this task.",
  missingContext: "Context:\nProject background, audience, and constraints go here.",
  missingConstraints: "Constraints:\n- Keep the answer fact-based.\n- Mention assumptions clearly.\n- Keep response under 250 words.",
  missingOutputFormat: "Output Format:\n1. Brief answer\n2. Key reasoning\n3. Actionable next steps"
};

class SuggestionsProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly emitter = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  private analysis: PromptAnalysis | undefined;
  private isEmpty = true;

  readonly onDidChangeTreeData = this.emitter.event;

  update(analysis: PromptAnalysis | undefined, isEmpty: boolean): void {
    this.analysis = analysis;
    this.isEmpty = isEmpty;
    this.emitter.fire(undefined);
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(): vscode.TreeItem[] {
    if (this.isEmpty) {
      return [
        new vscode.TreeItem("Add or select a prompt to see suggestions.", vscode.TreeItemCollapsibleState.None)
      ];
    }

    if (!this.analysis) {
      return [];
    }

    const scoreItem = new vscode.TreeItem(`Prompt quality score: ${this.analysis.score}/100`, vscode.TreeItemCollapsibleState.None);
    scoreItem.description = this.analysis.issues.length === 0 ? "Looks complete" : "Improvements available";

    const actionItem = new vscode.TreeItem("Refine + Copy active prompt", vscode.TreeItemCollapsibleState.None);
    actionItem.command = {
      command: "betterPrompt.refineAndCopy",
      title: "Refine + Copy active prompt"
    };

    if (this.analysis.issues.length === 0) {
      const healthyItem = new vscode.TreeItem("No critical prompt issues found.", vscode.TreeItemCollapsibleState.None);
      return [scoreItem, healthyItem, actionItem];
    }

    const issueItems = this.analysis.issues.map((issue) => {
      const item = new vscode.TreeItem(issue.message, vscode.TreeItemCollapsibleState.None);
      item.description = issue.suggestion;
      item.command = {
        command: "betterPrompt.applyIssueFix",
        title: "Apply prompt fix",
        arguments: [issue.code]
      };
      return item;
    });

    return [scoreItem, ...issueItems, actionItem];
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

async function showRefinedPrompt(rawPrompt: string): Promise<void> {
  await showRefinedPromptInternal(rawPrompt, false);
}

async function showRefinedPromptInternal(rawPrompt: string, forceCopy: boolean): Promise<void> {
  const tone = getConfiguredTone();
  const result = refinePrompt(rawPrompt, tone);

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

  vscode.window.showInformationMessage(
    `Prompt refined. ${result.summary.join(" ")}${questionSuffix}`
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

function formatVariantMarkdown(index: number, title: string, original: string, prompt: string): string {
  const escaped = prompt.replace(/```/g, "``\\`");
  const originalEscaped = original.replace(/```/g, "``\\`");
  return [
    `### Option ${index}: ${title}`,
    "**Original**",
    "```text",
    originalEscaped,
    "```",
    "",
    "**Refined**",
    "```text",
    escaped,
    "```",
    ""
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

    const variants = buildPromptVariants(promptText, getConfiguredTone());
    stream.markdown("## Better Prompt suggestions\n\nCopy any option and paste it into Copilot chat.");

    variants.forEach((variant, index) => {
      stream.markdown(formatVariantMarkdown(index + 1, variant.title, promptText, variant.prompt));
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
