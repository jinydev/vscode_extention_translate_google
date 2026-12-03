# Changelog

## [1.0.0] - 2026-12-04

### Added
- Free, no-API-key Google Translate core engine modeled after `stichoza/google-translate-php` (`translate_a/single`, `gtx` + `webapp` `tk` token generator fallback, automatic `GET` → `POST`, chunking, SHA-256 LRU cache, exponential backoff retries).
- Hero workflow: **Translate & Insert Below** (`Cmd+Option+T` / `Ctrl+Alt+T`, `Cmd+K T` / `Ctrl+K T`, and editor right-click context menu) inserting translated text on the next line below the selected block.
- Default `EN → KO` language configuration with quick Status Bar switcher (`$(globe) EN → KO`) and full VS Code Settings support (`insertBlankLine`, `insertPrefix`, `preserveMarkdownSyntax`, `client`, `baseUrl`, `chunkSize`, `requestDelayMs`, `enableCache`, `googleApiKey`).
- Markdown syntax masker protecting YAML front matter, fenced code blocks, inline code, KaTeX math, URLs, HTML tags, and GitHub Alerts.
- Additional commands: Reverse Insert Below (`Cmd+Option+R`), Replace Selection (`Cmd+K Shift+T`), Choose Target Language picker, Bilingual Document translation, Full Document translation to new file, and Cache Clear.
