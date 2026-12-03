import * as path from 'path';
import * as vscode from 'vscode';
import {
  COMMANDS,
  CONFIG_SECTION,
  formatLangPair,
  LANGUAGE_OPTIONS,
  LANGUAGE_PRESETS,
  resolveReversePair
} from './constants';
import { TranslatorService } from './core/translatorService';
import { GoogleClientMode, TranslatorConfig } from './core/types';
import {
  formatInsertedTranslation,
  maskMarkdown,
  splitDocumentIntoBilingualBlocks
} from './parsers/markdownMasker';

interface ExtensionSettings extends TranslatorConfig {
  insertBlankLine: boolean;
  insertPrefix: string;
  preserveMarkdownSyntax: boolean;
}

function getSettings(): ExtensionSettings {
  const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const client = cfg.get<string>('client', 'gtx') === 'webapp' ? 'webapp' : 'gtx';
  return {
    sourceLanguage: cfg.get<string>('sourceLanguage', 'en'),
    targetLanguage: cfg.get<string>('targetLanguage', 'ko'),
    insertBlankLine: cfg.get<boolean>('insertBlankLine', false),
    insertPrefix: cfg.get<string>('insertPrefix', ''),
    preserveMarkdownSyntax: cfg.get<boolean>('preserveMarkdownSyntax', true),
    client: client as GoogleClientMode,
    baseUrl: cfg.get<string>('baseUrl', 'https://translate.googleapis.com/translate_a/single'),
    chunkSize: cfg.get<number>('chunkSize', 3000),
    requestDelayMs: cfg.get<number>('requestDelayMs', 250),
    enableCache: cfg.get<boolean>('enableCache', true),
    googleApiKey: cfg.get<string>('googleApiKey', '')
  };
}

function getDocumentEol(doc: vscode.TextDocument): string {
  return doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
}

/**
 * Resolves the effective last line of a selection so that selecting a full line
 * down to column 0 of the following line inserts immediately beneath the selected line
 * without leaving an unintended extra blank line.
 */
function getEffectiveEndLine(selection: vscode.Selection): number {
  if (!selection.isEmpty && selection.end.character === 0 && selection.end.line > selection.start.line) {
    return selection.end.line - 1;
  }
  return selection.end.line;
}

async function translateSingleBlock(
  service: TranslatorService,
  text: string,
  settings: ExtensionSettings,
  options: {
    source?: string;
    target?: string;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number) => void;
  }
): Promise<string> {
  if (!text.trim()) {
    return text;
  }

  if (settings.preserveMarkdownSyntax) {
    const { masked, restore } = maskMarkdown(text);
    const result = await service.translateText(masked, settings, {
      sourceOverride: options.source,
      targetOverride: options.target,
      signal: options.signal,
      onProgress: options.onProgress
    });
    return restore(result.text);
  }

  const result = await service.translateText(text, settings, {
    sourceOverride: options.source,
    targetOverride: options.target,
    signal: options.signal,
    onProgress: options.onProgress
  });
  return result.text;
}

async function runInsertBelow(
  service: TranslatorService,
  sourceOverride?: string,
  targetOverride?: string
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('활성화된 에디터 창이 없습니다.');
    return;
  }

  const doc = editor.document;
  const settings = getSettings();
  const source = sourceOverride || settings.sourceLanguage;
  const target = targetOverride || settings.targetLanguage;
  const eol = getDocumentEol(doc);

  // Build target ranges: use selections if non-empty, otherwise fall back to current cursor line
  interface TargetItem {
    originalText: string;
    insertLine: number;
  }

  const targets: TargetItem[] = [];
  for (const sel of editor.selections) {
    if (!sel.isEmpty) {
      const text = doc.getText(sel);
      if (text.trim()) {
        targets.push({
          originalText: text,
          insertLine: getEffectiveEndLine(sel)
        });
      }
    } else {
      const lineObj = doc.lineAt(sel.active.line);
      if (lineObj.text.trim()) {
        targets.push({
          originalText: lineObj.text,
          insertLine: lineObj.lineNumber
        });
      }
    }
  }

  if (targets.length === 0) {
    vscode.window.showInformationMessage('번역할 문장이나 블록을 먼저 선택해 주세요.');
    return;
  }

  const pairLabel = formatLangPair(source, target);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Google 번역 중 (${pairLabel})...`,
      cancellable: true
    },
    async (progress, token) => {
      const controller = new AbortController();
      token.onCancellationRequested(() => controller.abort());

      try {
        const insertions: Array<{ line: number; textToInsert: string }> = [];

        for (let idx = 0; idx < targets.length; idx++) {
          if (token.isCancellationRequested) {
            return;
          }
          const item = targets[idx];
          const translated = await translateSingleBlock(service, item.originalText, settings, {
            source,
            target,
            signal: controller.signal,
            onProgress: (completed, total) => {
              if (total > 1) {
                progress.report({ message: `청크 ${completed}/${total}` });
              }
            }
          });

          const formatted = formatInsertedTranslation(item.originalText, translated, {
            eol,
            insertBlankLine: settings.insertBlankLine,
            insertPrefix: settings.insertPrefix
          });

          insertions.push({ line: item.insertLine, textToInsert: formatted });
        }

        if (token.isCancellationRequested) {
          return;
        }

        // Sort descending by line number so multi-cursor insertions don't shift earlier line numbers
        insertions.sort((a, b) => b.line - a.line);

        const applied = await editor.edit((editBuilder) => {
          for (const ins of insertions) {
            const lineEnd = doc.lineAt(ins.line).range.end;
            editBuilder.insert(lineEnd, ins.textToInsert);
          }
        });

        if (applied) {
          vscode.window.setStatusBarMessage(`$(check) 번역 삽입 완료 (${pairLabel})`, 3000);
        }
      } catch (err: any) {
        if (token.isCancellationRequested || err?.message === 'Translation cancelled') {
          vscode.window.setStatusBarMessage('번역이 취소되었습니다.', 2500);
          return;
        }
        vscode.window.showErrorMessage(`Google 번역 오류: ${err?.message || String(err)}`);
      }
    }
  );
}

async function runReplaceSelection(service: TranslatorService): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('활성화된 에디터 창이 없습니다.');
    return;
  }

  const doc = editor.document;
  const settings = getSettings();
  const nonEmptySelections = editor.selections.filter((s) => !s.isEmpty && doc.getText(s).trim().length > 0);

  if (nonEmptySelections.length === 0) {
    vscode.window.showInformationMessage('교체할 문장이나 블록을 먼저 선택해 주세요.');
    return;
  }

  const pairLabel = formatLangPair(settings.sourceLanguage, settings.targetLanguage);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Google 번역 교체 중 (${pairLabel})...`,
      cancellable: true
    },
    async (_progress, token) => {
      const controller = new AbortController();
      token.onCancellationRequested(() => controller.abort());

      try {
        const replacements: Array<{ selection: vscode.Selection; translated: string }> = [];
        for (const sel of nonEmptySelections) {
          if (token.isCancellationRequested) {
            return;
          }
          const orig = doc.getText(sel);
          const translated = await translateSingleBlock(service, orig, settings, {
            signal: controller.signal
          });
          replacements.push({ selection: sel, translated });
        }

        if (token.isCancellationRequested) {
          return;
        }

        const applied = await editor.edit((editBuilder) => {
          for (const rep of replacements) {
            editBuilder.replace(rep.selection, rep.translated);
          }
        });

        if (applied) {
          vscode.window.setStatusBarMessage(`$(check) 번역 교체 완료 (${pairLabel})`, 3000);
        }
      } catch (err: any) {
        if (token.isCancellationRequested || err?.message === 'Translation cancelled') {
          return;
        }
        vscode.window.showErrorMessage(`Google 번역 오류: ${err?.message || String(err)}`);
      }
    }
  );
}

async function runInsertBelowWithPicker(service: TranslatorService): Promise<void> {
  const targetChoices = LANGUAGE_OPTIONS.filter((l) => l.code !== 'auto').map((l) => ({
    label: l.label,
    description: l.code,
    code: l.code
  }));

  const picked = await vscode.window.showQuickPick(targetChoices, {
    placeHolder: '삽입할 번역 대상 언어를 선택하세요'
  });
  if (!picked) {
    return;
  }

  await runInsertBelow(service, undefined, picked.code);
}

async function runTranslateDocumentBilingual(service: TranslatorService): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('활성화된 에디터 창이 없습니다.');
    return;
  }

  const doc = editor.document;
  const settings = getSettings();
  const eol = getDocumentEol(doc);
  const blocks = splitDocumentIntoBilingualBlocks(doc.getText());
  const translatableCount = blocks.filter((b) => b.type === 'translatable').length;

  if (translatableCount === 0) {
    vscode.window.showInformationMessage('번역할 텍스트 블록이 없습니다.');
    return;
  }

  const pairLabel = formatLangPair(settings.sourceLanguage, settings.targetLanguage);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `문서 전체 대조 번역 중 (${pairLabel})...`,
      cancellable: true
    },
    async (progress, token) => {
      const controller = new AbortController();
      token.onCancellationRequested(() => controller.abort());

      try {
        const outputParts: string[] = [];
        let doneBlocks = 0;

        for (const block of blocks) {
          if (token.isCancellationRequested) {
            return;
          }
          if (block.type === 'preserved') {
            outputParts.push(block.content);
            continue;
          }

          doneBlocks++;
          progress.report({
            message: `${doneBlocks}/${translatableCount} 블록`,
            increment: 100 / translatableCount
          });

          const translated = await translateSingleBlock(service, block.content, settings, {
            signal: controller.signal
          });
          const inserted = formatInsertedTranslation(block.content, translated, {
            eol,
            insertBlankLine: settings.insertBlankLine,
            insertPrefix: settings.insertPrefix
          });
          outputParts.push(`${block.content}${inserted}`);
        }

        const newDoc = await vscode.workspace.openTextDocument({
          content: outputParts.join(eol),
          language: doc.languageId
        });
        await vscode.window.showTextDocument(newDoc, { viewColumn: vscode.ViewColumn.Beside });
        vscode.window.setStatusBarMessage(`$(check) 대조 번역 완료 (${pairLabel})`, 3500);
      } catch (err: any) {
        if (token.isCancellationRequested || err?.message === 'Translation cancelled') {
          return;
        }
        vscode.window.showErrorMessage(`문서 번역 오류: ${err?.message || String(err)}`);
      }
    }
  );
}

async function runTranslateDocumentNewFile(service: TranslatorService): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('활성화된 에디터 창이 없습니다.');
    return;
  }

  const doc = editor.document;
  const settings = getSettings();
  const text = doc.getText();

  if (!text.trim()) {
    vscode.window.showInformationMessage('번역할 내용이 없습니다.');
    return;
  }

  const pairLabel = formatLangPair(settings.sourceLanguage, settings.targetLanguage);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `문서 전체 번역 중 (${pairLabel})...`,
      cancellable: true
    },
    async (progress, token) => {
      const controller = new AbortController();
      token.onCancellationRequested(() => controller.abort());

      try {
        const translated = await translateSingleBlock(service, text, settings, {
          signal: controller.signal,
          onProgress: (completed, total) => {
            progress.report({ message: `청크 ${completed}/${total}` });
          }
        });

        if (token.isCancellationRequested) {
          return;
        }

        if (!doc.isUntitled && doc.uri.scheme === 'file') {
          const parsed = path.parse(doc.uri.fsPath);
          const outPath = path.join(parsed.dir, `${parsed.name}_${settings.targetLanguage}${parsed.ext}`);
          const outUri = vscode.Uri.file(outPath);
          await vscode.workspace.fs.writeFile(outUri, Buffer.from(translated, 'utf8'));
          const opened = await vscode.workspace.openTextDocument(outUri);
          await vscode.window.showTextDocument(opened, { viewColumn: vscode.ViewColumn.Beside });
          vscode.window.showInformationMessage(`번역 파일 생성 완료: ${path.basename(outPath)}`);
        } else {
          const newDoc = await vscode.workspace.openTextDocument({
            content: translated,
            language: doc.languageId
          });
          await vscode.window.showTextDocument(newDoc, { viewColumn: vscode.ViewColumn.Beside });
        }
      } catch (err: any) {
        if (token.isCancellationRequested || err?.message === 'Translation cancelled') {
          return;
        }
        vscode.window.showErrorMessage(`문서 번역 오류: ${err?.message || String(err)}`);
      }
    }
  );
}

async function runSelectLanguages(): Promise<void> {
  const current = getSettings();
  const currentPair = formatLangPair(current.sourceLanguage, current.targetLanguage);

  interface PresetItem extends vscode.QuickPickItem {
    preset?: { source: string; target: string };
    custom?: boolean;
  }

  const items: PresetItem[] = [
    ...LANGUAGE_PRESETS.map((p) => ({
      label: p.label,
      description: p.description,
      preset: { source: p.source, target: p.target }
    })),
    {
      label: '$(gear) 직접 언어 선택 (Custom)...',
      description: '원본 언어와 대상 언어를 각각 선택',
      custom: true
    }
  ];

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: `현재 번역 설정: ${currentPair} — 변경할 언어 방향을 선택하세요`
  });

  if (!picked) {
    return;
  }

  let nextSource: string;
  let nextTarget: string;

  if (picked.custom) {
    const srcPick = await vscode.window.showQuickPick(
      LANGUAGE_OPTIONS.map((l) => ({ label: l.label, description: l.code, code: l.code })),
      { placeHolder: '1/2. 원본 언어(Source Language)를 선택하세요' }
    );
    if (!srcPick) {
      return;
    }

    const tgtPick = await vscode.window.showQuickPick(
      LANGUAGE_OPTIONS.filter((l) => l.code !== 'auto').map((l) => ({
        label: l.label,
        description: l.code,
        code: l.code
      })),
      { placeHolder: '2/2. 대상 언어(Target Language)를 선택하세요' }
    );
    if (!tgtPick) {
      return;
    }

    nextSource = srcPick.code;
    nextTarget = tgtPick.code;
  } else if (picked.preset) {
    nextSource = picked.preset.source;
    nextTarget = picked.preset.target;
  } else {
    return;
  }

  const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
  const srcInspect = cfg.inspect<string>('sourceLanguage');
  const targetScope =
    srcInspect?.workspaceValue !== undefined
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global;

  await cfg.update('sourceLanguage', nextSource, targetScope);
  await cfg.update('targetLanguage', nextTarget, targetScope);

  vscode.window.setStatusBarMessage(
    `$(globe) 번역 언어 변경됨: ${formatLangPair(nextSource, nextTarget)}`,
    3500
  );
}

export function activate(context: vscode.ExtensionContext): void {
  const translatorService = new TranslatorService();

  // Status bar item showing current language pair (default: EN → KO)
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = COMMANDS.SELECT_LANGUAGES;
  const refreshStatusBar = () => {
    const s = getSettings();
    const pair = formatLangPair(s.sourceLanguage, s.targetLanguage);
    statusBarItem.text = `$(globe) ${pair}`;
    statusBarItem.tooltip = `Google Translate (${pair}) — 클릭하여 언어 방향 변경\n단축키: Cmd+Option+T (선택 블록 다음 줄 삽입)`;
    statusBarItem.show();
  };
  refreshStatusBar();

  context.subscriptions.push(
    statusBarItem,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(CONFIG_SECTION)) {
        refreshStatusBar();
      }
    }),
    vscode.commands.registerCommand(COMMANDS.INSERT_BELOW, () => runInsertBelow(translatorService)),
    vscode.commands.registerCommand(COMMANDS.INSERT_BELOW_REVERSE, () => {
      const s = getSettings();
      const rev = resolveReversePair(s.sourceLanguage, s.targetLanguage);
      return runInsertBelow(translatorService, rev.source, rev.target);
    }),
    vscode.commands.registerCommand(COMMANDS.REPLACE_SELECTION, () => runReplaceSelection(translatorService)),
    vscode.commands.registerCommand(COMMANDS.INSERT_BELOW_WITH_PICKER, () =>
      runInsertBelowWithPicker(translatorService)
    ),
    vscode.commands.registerCommand(COMMANDS.TRANSLATE_DOCUMENT_BILINGUAL, () =>
      runTranslateDocumentBilingual(translatorService)
    ),
    vscode.commands.registerCommand(COMMANDS.TRANSLATE_DOCUMENT_NEW_FILE, () =>
      runTranslateDocumentNewFile(translatorService)
    ),
    vscode.commands.registerCommand(COMMANDS.SELECT_LANGUAGES, () => runSelectLanguages()),
    vscode.commands.registerCommand(COMMANDS.CLEAR_CACHE, () => {
      translatorService.clearCache();
      vscode.window.showInformationMessage('Google Translate 캐시가 초기화되었습니다.');
    })
  );
}

export function deactivate(): void {
  // No persistent background handles to tear down
}
