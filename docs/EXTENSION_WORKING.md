# Better Prompt Extension: Detailed Working Documentation

## 1. Purpose and Scope

Better Prompt is a VS Code extension that helps users improve draft prompts through:

- command-based prompt refinement
- live diagnostics and quick fixes in prompt draft files
- a Suggestions tree view in the Activity Bar
- a Copilot Chat participant that generates prompt variants

The extension is implemented in two source files:

- `src/extension.ts`: VS Code integration layer (commands, diagnostics, views, chat, onboarding)
- `src/refiner.ts`: prompt analysis and rewrite/variant logic (pure functions)

## 2. Runtime Architecture

### 2.1 Activation model

The extension activates on:

- `onChatParticipant:better-prompt.chat`

This means activation is tied to chat participant usage. Once activated, the extension registers all commands, providers, events, and UI integrations.

### 2.2 Core modules and responsibilities

#### `src/refiner.ts`

This module contains deterministic prompt-processing logic:

- signal detection using regex markers
- issue detection and quality scoring
- normalization and typo correction
- refined prompt output
- three variant-generation strategies

No VS Code APIs are used here.

#### `src/extension.ts`

This module wires logic into VS Code APIs:

- command registration
- diagnostics generation
- quick fix actions
- tree view population and refresh
- chat participant request handling
- onboarding flow and global state persistence
- clipboard interactions

## 3. Manifest Contributions and Surface Area

Defined in `package.json`.

### 3.1 Commands

The extension contributes these command IDs:

- `betterPrompt.refinePrompt`
- `betterPrompt.refineSelection`
- `betterPrompt.refineAndCopy`
- `betterPrompt.openPromptDraft`
- `betterPrompt.refreshSuggestions`
- `betterPrompt.copyGeneratedPrompt`

Internal command used by quick-fix and tree items:

- `betterPrompt.applyIssueFix` (registered in code, not listed in command palette-facing contributions)

### 3.2 Chat participant

- participant ID: `better-prompt.chat`
- participant name: `betterprompt`
- slash command: `/bp`

### 3.3 View container and view

- Activity Bar container: `betterPrompt`
- tree view: `betterPrompt.suggestionsView`

### 3.4 Settings

- `betterPrompt.defaultTone`: `professional | concise | detailed | friendly`
- `betterPrompt.copyToClipboard`: boolean
- `betterPrompt.showOnboardingOnFirstRun`: boolean

## 4. Detailed Internals (`src/refiner.ts`)

## 4.1 Types

- `PromptTone`: tone enum used during refinement
- `RefinementResult`: `{ refinedPrompt, summary, followUpQuestions }`
- `PromptIssueCode`: `missingRole | missingContext | missingConstraints | missingOutputFormat`
- `PromptIssue`: issue object with code, message, suggestion
- `PromptAnalysis`: `{ cleanedPrompt, signals, issues, score }`
- `PromptVariant`: `{ title, rationale, prompt }`

## 4.2 Signal detection

The analyzer detects four structural signals using regex markers:

- role signal (`ROLE_MARKERS`)
- context signal (`CONTEXT_MARKERS`)
- constraints signal (`CONSTRAINT_MARKERS`)
- output format signal (`OUTPUT_MARKERS`)

These boolean signals determine issues and score.

## 4.3 Normalization pipeline

`normalizeText` performs baseline cleanup:

- normalize newlines to `\n`
- collapse whitespace
- trim boundaries

`normalizeDraftForRewrite` additionally:

- strips known wrapper prefixes/suffixes
- strips surrounding quotes/backticks
- applies typo fixes from `COMMON_TYPO_FIXES`
- fixes spacing before periods
- special-cases prompts containing `readme` to a user-focused README intent prompt
- guarantees sentence capitalization and trailing punctuation

## 4.4 Prompt analysis (`analyzePrompt`)

Process:

1. normalize input
2. detect four structural signals
3. emit issues for missing signals
4. compute score as:
   - `presentSignals / 4 * 100`, rounded

Output includes:

- normalized prompt text
- raw signal map
- issue list with human guidance
- quality score

## 4.5 Prompt refinement (`refinePrompt`)

Process:

1. normalize/clean via `normalizeDraftForRewrite`
2. run structural analysis
3. for each missing signal, append:
   - summary statement
   - follow-up question
4. if nothing missing, add generic readability summary
5. create final refined prompt by appending:
   - `Respond in a <tone> tone with clear, practical wording.`

Important behavior:

- this function does not synthesize multi-section prompts from templates
- it currently appends a style instruction to cleaned input
- summary and follow-up questions are metadata for UI feedback

## 4.6 Prompt variants (`buildPromptVariants`)

Generates exactly 3 variant prompts from normalized input:

1. Implementation-Focused
2. Clarify Then Plan
3. Fast Direct

Each variant has:

- title
- rationale
- final prompt text

Currently the `tone` parameter is accepted but not used in variant generation logic.

## 5. Detailed Internals (`src/extension.ts`)

## 5.1 Constants and templates

- `DIAGNOSTIC_SOURCE = "better-prompt"`
- `ONBOARDING_STATE_KEY = "betterPrompt.onboardingSeen"`
- `CHAT_PARTICIPANT_ID = "better-prompt.chat"`
- `ISSUE_TEMPLATES`: maps issue codes to insertable prompt sections (Role, Context, Constraints, Output Format)

## 5.2 Suggestions tree provider

`SuggestionsProvider` implements `TreeDataProvider<TreeItem>`.

State:

- `analysis?: PromptAnalysis`
- `isEmpty: boolean`

Behavior of `getChildren()`:

- if empty: shows "Add or select a prompt to see suggestions."
- if analysis missing: returns empty array
- always shows score row when analysis exists
- if no issues: shows "No critical prompt issues found."
- if issues exist: one clickable item per issue
  - item command: `betterPrompt.applyIssueFix`
  - item argument: issue code
- always includes action row: "Refine + Copy active prompt"

## 5.3 Code action provider

`PromptCodeActionProvider` exposes Quick Fixes for diagnostics from this extension source.

For each matching diagnostic:

- builds a quick fix titled by issue code (`Add role`, `Add context`, etc.)
- attaches command `betterPrompt.applyIssueFix`

Also always adds:

- `Better Prompt: Refine + Copy`

## 5.4 Config readers

- `getConfiguredTone()`
  - reads `betterPrompt.defaultTone`
  - defaults/fallbacks to `professional`

- `shouldCopyToClipboard()`
  - reads `betterPrompt.copyToClipboard`
  - defaults to `true`

## 5.5 Refinement display flow

`showRefinedPromptInternal(rawPrompt, forceCopy)`:

1. resolve tone
2. call `refinePrompt`
3. open new markdown document with refined text
4. reveal document editor
5. copy to clipboard if:
   - `forceCopy` is true, or
   - `copyToClipboard` setting is true
6. show info message summarizing improvements and follow-up-question count

`showRefinedPrompt(rawPrompt)` delegates with `forceCopy = false`.

## 5.6 Diagnostics scope

`supportsPromptDiagnostics(document)` accepts only:

- languages: `markdown`, `plaintext`
- schemes: `file`, `untitled`

This ensures diagnostics avoid non-textual or unrelated documents.

`primaryRange(document)` returns first-line range and is used as diagnostic anchor for all detected issues.

## 5.7 Active prompt extraction

`getActivePromptSource()` uses active editor:

1. if selected text exists, return trimmed selection
2. else return full document text if non-empty
3. else return `undefined`

Used by `refineAndCopy` command.

## 5.8 Applying issue fixes

`applyIssueFix(code)` behavior:

- requires active editor; otherwise warns
- checks whether template heading already exists
  - if already present, shows "already present" info
- insertion strategy:
  - `missingRole`: inserts at top with spacing
  - other sections: appends near end with spacing

After insertion, caller refreshes diagnostics/suggestions.

## 5.9 Onboarding flow

`maybeShowOnboarding(context)`:

1. checks `showOnboardingOnFirstRun`
2. checks persisted `globalState` flag
3. if first run, sets onboarding seen flag
4. displays message with three actions:
   - Open Prompt Draft
   - Open Suggestions
   - Try /bp in Chat
5. executes corresponding command based on selection

Persistence key:

- `betterPrompt.onboardingSeen`

## 5.10 Chat formatting helper

`formatVariantMarkdown(index, title, prompt)` outputs markdown block for each chat option and escapes triple backticks inside prompt text.

## 5.11 Activation (`activate(context)`)

Main startup sequence:

1. create diagnostic collection
2. instantiate suggestions provider
3. define `refreshFromEditor(editor)` helper
4. register commands
5. register chat participant
6. register tree provider and code actions
7. subscribe to editor/text-change events
8. refresh current editor state once
9. trigger onboarding asynchronously
10. push all disposables to `context.subscriptions`

### 5.11.1 `refreshFromEditor` logic

Given active editor:

- if no editor or unsupported document:
  - suggestions marked empty
- if document is empty:
  - clear diagnostics
  - suggestions marked empty
- otherwise:
  - analyze prompt
  - convert issues to warning diagnostics
  - set diagnostics on document URI
  - update suggestions view with analysis

### 5.11.2 Registered commands and behavior

- `betterPrompt.refineAndCopy`
  - source: active selection/full doc, else input box fallback
  - always copies refined prompt

- `betterPrompt.copyGeneratedPrompt`
  - argument: generated prompt text
  - copies to clipboard, warns on empty argument

- `betterPrompt.refinePrompt`
  - prompts user input
  - refines and shows result (copy based on setting)

- `betterPrompt.refineSelection`
  - requires active editor + non-empty selection
  - refines selected text

- `betterPrompt.openPromptDraft`
  - opens markdown starter template with Task/Context/Constraints/Output Format sections
  - immediately triggers refresh for diagnostics/suggestions

- `betterPrompt.applyIssueFix`
  - applies section template based on issue code
  - refreshes diagnostics/suggestions

- `betterPrompt.refreshSuggestions`
  - manual refresh of active editor analysis

### 5.11.3 Chat participant handler

Chat request flow:

1. trim request prompt
2. if command is present and not `bp`:
   - show usage hint
3. if prompt empty:
   - request prompt text
4. emit progress status
5. build 3 variants using `buildPromptVariants`
6. stream heading and per-option markdown
7. attach per-option copy button
8. return metadata with command

Participant icon is set to `media/better-prompt.svg`.

## 5.12 Deactivation

`deactivate()` currently does nothing explicit because all resources are tied to `context.subscriptions` and disposed by VS Code.

## 6. End-to-End User Flows

## 6.1 Draft file workflow

1. user runs "Open Prompt Draft"
2. starter markdown opens
3. typing triggers text-change listener
4. analyzer computes issues/score
5. diagnostics appear as warnings
6. quick fixes and Suggestions view become actionable
7. user can apply section templates
8. score improves as structure becomes complete

## 6.2 Selection refinement workflow

1. user selects rough prompt text
2. runs "Refine Selected Text"
3. extension refines text using configured tone
4. opens refined markdown doc
5. optionally copies based on setting

## 6.3 Chat variant workflow

1. user runs `@betterprompt /bp <draft>`
2. extension generates three variants
3. response streams markdown blocks + copy buttons
4. user copies preferred variant and reuses it

## 7. Diagnostics and Scoring Semantics

- score reflects structural completeness only (role/context/constraints/output format)
- score does not evaluate factual quality or domain correctness
- diagnostics are warning-level and attached to first line
- quick fixes are template inserts, not semantic rewrites

## 8. Known Design Constraints and Tradeoffs

- heuristic regex detection may misclassify edge-case wording
- variant generation does not currently adapt by selected tone
- diagnostics range is coarse (single primary range)
- issue-fix duplicate detection checks only section header presence
- refinement appends style guidance rather than producing a fully templated multi-block prompt

## 9. Build and Packaging Notes

From `package.json` scripts:

- `npm run compile` compiles TypeScript to `dist`
- `npm run watch` runs TypeScript watch mode
- `npm run lint` lints `src`
- `npm run package` packages extension via `vsce package`

Build settings are strict (`strict`, `noImplicitOverride`, `noUnusedLocals`) as configured in `tsconfig.json`.

## 10. Maintenance Pointers

When changing behavior, keep these coupling points in sync:

- if new `PromptIssueCode` values are added, update:
  - `PromptIssueCode` type in `src/refiner.ts`
  - `ISSUE_TEMPLATES` in `src/extension.ts`
  - `quickFixTitle()` in `src/extension.ts`

- if additional settings are added, update both:
  - `package.json` contributes.configuration
  - config reader logic in `src/extension.ts`

- if chat command behavior changes, verify:
  - contributed participant command metadata in `package.json`
  - handler checks in `chatHandler`

This keeps command UX, diagnostics, and chat responses consistent across the extension.
