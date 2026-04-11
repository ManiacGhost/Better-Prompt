# Better Prompt

Better Prompt is a VS Code extension project that converts rough human draft prompts into clear, structured, and reusable prompts.

It supports three primary usage routes:
1. Editor command route (refine one draft)
2. Side panel variants route (generate three alternatives)
3. Copilot chat route via @betterprompt /bp

The extension can run in two generation modes:
1. External OpenAI-compatible model mode
2. Built-in local fallback mode (automatic on config or API failure)

## Project Overview

This repository contains the extension source, build artifacts, and docs used to package and ship Better Prompt.

Core files:
- [src/extension.ts](src/extension.ts)
- [src/refiner.ts](src/refiner.ts)
- [package.json](package.json)
- [docs/EXTENSION_WORKING.md](docs/EXTENSION_WORKING.md)

## Extension Description

Better Prompt improves user-written prompts that are vague, malformed, or underspecified.

What it does:
1. Normalizes messy human text (typos, shorthand, malformed phrases)
2. Strengthens clarity and intent
3. Produces structured outputs that are easier to reuse with AI assistants
4. Shows whether output came from external model processing or local fallback processing

## Architecture Flow

```mermaid
flowchart TD
  A[User Input] --> B{Entry Route}
  B --> C[Refine Prompt Command]
  B --> D[Variants Side Panel]
  B --> E[Copilot Chat /bp]
  C --> F[Processing Engine]
  D --> F
  E --> F
  F --> G{External Model Enabled and Valid Config?}
  G -->|Yes| H[Call OpenAI-compatible API]
  G -->|No| I[Use Local Refiner]
  H --> J{Valid API Response?}
  J -->|Yes| K[Use External Result]
  J -->|No| I
  I --> L[Generate Fallback Result]
  K --> M[Display Refined Output]
  L --> M
  M --> N[Show Source Status and Reason]
```

## Route Process Diagrams

### Route 1: Editor Command Route

Commands:
- Better Prompt: Refine Prompt
- Better Prompt: Refine Selected Text
- Better Prompt: Refine + Copy Active Prompt

```mermaid
flowchart LR
  A[User runs refine command] --> B[Collect input text]
  B --> C[Run refinement pipeline]
  C --> D[Open refined prompt in editor]
  D --> E[Optional clipboard copy]
  E --> F[Show status: external or fallback]
```

### Route 2: Variants Side Panel Route

Command:
- Better Prompt: Show Suggestions in Side Panel

```mermaid
flowchart LR
  A[User selects text or chat input text] --> B[Generate 3 prompt variants]
  B --> C[Open Better Prompt Variants webview]
  C --> D[Show source banner and reason]
  D --> E[Copy button per option]
```

### Route 3: Copilot Chat Route

Usage:
- @betterprompt /bp your draft text

```mermaid
flowchart LR
  A[User sends /bp command in chat] --> B[Build 3 refined variants]
  B --> C[Stream results in chat]
  C --> D[Show copy buttons]
  D --> E[Show fallback note when external is unavailable]
```

## Installation

From Marketplace:
1. Open VS Code
2. Open Extensions
3. Search for Better Prompt
4. Install

From local VSIX:
1. Open Extensions view
2. Use Install from VSIX
3. Select your packaged file

## How To Use All Three Routes

### 1. Editor Command Route

Best for direct one-shot refinement.

Steps:
1. Open Command Palette
2. Run Better Prompt: Refine Prompt
3. Paste your draft prompt
4. Review refined output in the generated document

Alternative command route:
1. Select text in the editor
2. Run Better Prompt: Refine Selected Text

### 2. Variants Side Panel Route

Best for choice-based refinement when you want multiple styles.

Steps:
1. Select your draft text in editor, or focus draft text in chat input
2. Run Better Prompt: Show Suggestions in Side Panel
3. Compare Option 1, 2, and 3
4. Use Copy on the best variant

Tip: The panel now displays a source status banner so you can confirm if output is external-model based or fallback-based.

### 3. Copilot Chat Route

Best for conversational prompt improvement during active coding sessions.

Steps:
1. Open Copilot Chat
2. Send:

```text
@betterprompt /bp i wrt bter prmpt to lean AI tools
```

3. Review the 3 returned options
4. Click Copy Option and reuse it

## Commands

| Command | Description |
| --- | --- |
| Better Prompt: Refine Prompt | Refine manually entered text |
| Better Prompt: Refine Selected Text | Refine selected editor content |
| Better Prompt: Refine + Copy Active Prompt | Refine and copy in one step |
| Better Prompt: Show Suggestions in Side Panel | Generate and inspect 3 variants in webview |
| Better Prompt: Open Prompt Draft | Open guided draft template |
| Better Prompt: Refresh Suggestions | Refresh the Suggestions tree view |

## Configuration

Use these settings in VS Code:

```json
{
  "betterPrompt.defaultTone": "professional",
  "betterPrompt.copyToClipboard": true,
  "betterPrompt.showOnboardingOnFirstRun": true,
  "betterPrompt.useExternalModel": false,
  "betterPrompt.externalModelApiKey": "",
  "betterPrompt.externalModelBaseUrl": "https://api.openai.com/v1",
  "betterPrompt.externalModel": "gpt-4.1-mini",
  "betterPrompt.externalModelTimeoutMs": 20000
}
```

Settings summary:
1. betterPrompt.defaultTone: professional, concise, detailed, friendly
2. betterPrompt.copyToClipboard: auto-copy refined text
3. betterPrompt.showOnboardingOnFirstRun: first-run tips
4. betterPrompt.useExternalModel: enable external AI model calls
5. betterPrompt.externalModelApiKey: API key for external provider
6. betterPrompt.externalModelBaseUrl: OpenAI-compatible base URL
7. betterPrompt.externalModel: model ID
8. betterPrompt.externalModelTimeoutMs: request timeout in milliseconds

## Development

Build:

```bash
npm run compile
```

Package:

```bash
npm run package
```

Run extension in dev host:
1. Press F5 in VS Code
2. Test all three routes
3. Confirm source banner and fallback notes for debugging

## Contributing

Contributions are welcome through issues and pull requests.

## License

MIT
