# Better Prompt

Better Prompt is a VS Code extension that helps users turn rough prompts into clear, structured prompts with explicit constraints and output format.

## Why this exists

Many users struggle to write effective prompts due to language barriers, uncertainty about keyword choice, or unclear structure. Better Prompt gives them a practical in-editor way to improve prompt quality quickly.

## Features

- Refine any draft prompt from an input box
- Refine selected text directly from the editor context menu
- Refine and copy the active prompt in one command
- Open a Prompt Draft with built-in structure
- Show live suggestions in a right-side Better Prompt panel
- Add real diagnostics (squiggles) in Prompt Draft documents
- Offer quick fixes for missing role, context, constraints, and output format
- Chat participant support with `/bp` to generate 3 stronger prompt options
- Add structure automatically:
  - Role
  - Context
  - Constraints
  - Output format
- Optional auto-copy to clipboard for fast paste into chat
- Configurable default tone
- One-time onboarding with quick-start actions

## Commands

- `Better Prompt: Refine Prompt` (`betterPrompt.refinePrompt`)
- `Better Prompt: Refine Selected Text` (`betterPrompt.refineSelection`)
- `Better Prompt: Refine + Copy Active Prompt` (`betterPrompt.refineAndCopy`)
- `Better Prompt: Open Prompt Draft` (`betterPrompt.openPromptDraft`)

## Copilot Chat usage (`/bp`)

In Copilot Chat, invoke Better Prompt and run the slash command:

- `@betterprompt /bp <your draft prompt>`

Better Prompt returns three improved prompt options and copy buttons. You can copy any option and paste it into your Copilot chat flow.

## Prompt Draft and Suggestions View

Use `Better Prompt: Open Prompt Draft` to create a markdown draft where Better Prompt can analyze text and show diagnostics.

- Squiggles appear for missing prompt components
- Quick fixes are available from lightbulb/code actions
- The Better Prompt Suggestions view appears in the Secondary Side Bar and lists issues plus one-click fixes
- `Refine + Copy` gives a ready-to-paste prompt for chat

## Settings

- `betterPrompt.defaultTone`: `professional` | `concise` | `detailed` | `friendly`
- `betterPrompt.copyToClipboard`: `true` or `false`
- `betterPrompt.showOnboardingOnFirstRun`: `true` or `false`

## How users can use it with chat

VS Code currently does not expose direct editing of another extension's chat input box. Better Prompt works by generating a refined prompt in a new editor and copying it to clipboard, so users can paste it into chat instantly.

## Development

```bash
npm install
npm run compile
```

Press `F5` in VS Code to run the extension host and test commands.

## Package for Marketplace

```bash
npm run package
```

This creates a `.vsix` package you can publish.

## Extension Icon

The extension uses a marketplace icon at `media/better-prompt.png` configured via the `icon` field in `package.json`.

## License

MIT
