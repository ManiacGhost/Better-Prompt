# Changelog

## 1.0.1

- Patch release with documentation refinements and packaging update

## 1.0.0

- Added optional external OpenAI-compatible model integration for refinement and variant generation
- Added clear source transparency in UI (external model vs built-in fallback with reason)
- Strengthened malformed-input normalization and typo correction for broader real-world prompt quality
- Improved fallback behavior and diagnostics for Extension Development Host testing

## 0.0.6

- Bumped extension version to 0.0.6 for Marketplace release
- Cleaned manifest activation events and view contribution schema warnings
- Kept prompt outputs focused on clean refined variants without extra structural labels

## 0.0.5

- Improved prompt variant generation to avoid echoing user input with only suffix text
- Added normalization to strip wrapper phrases before rewriting
- Added typo correction for common mistakes (including `wtuff` to `stuff`)
- Added intent-aware rewrite for README-focused requests
- Refined Option 3 output to return clearer, structured, and actionable prompts

## 0.0.4

- Added extension marketplace icon support using `media/better-prompt.png`

## 0.0.3

- Reworked `/bp` output to provide lightweight suggestions without long boilerplate blocks
- Added clear `Original` and `Refined` sections under each option
- Improved option diversity so all three suggestions are meaningfully different

## 0.0.2

- Added manual chat participant invocation with `@betterprompt /bp`
- Added three generated prompt variants with copy buttons in chat responses
- Improved onboarding text to guide users to chat-based usage

## 0.0.1

- Initial release of Better Prompt
- Added prompt refinement command and selected-text refinement
- Added tone and clipboard settings
