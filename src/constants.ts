export const CONFIG_SECTION = 'jinyTranslate';

export const COMMANDS = {
  INSERT_BELOW: 'jinyTranslate.insertBelow',
  INSERT_BELOW_REVERSE: 'jinyTranslate.insertBelowReverse',
  REPLACE_SELECTION: 'jinyTranslate.replaceSelection',
  INSERT_BELOW_WITH_PICKER: 'jinyTranslate.insertBelowWithPicker',
  TRANSLATE_DOCUMENT_BILINGUAL: 'jinyTranslate.translateDocumentBilingual',
  TRANSLATE_DOCUMENT_NEW_FILE: 'jinyTranslate.translateDocumentNewFile',
  SELECT_LANGUAGES: 'jinyTranslate.selectLanguages',
  CLEAR_CACHE: 'jinyTranslate.clearCache'
} as const;

export interface LanguageOption {
  code: string;
  label: string;
  nativeName: string;
  shortLabel: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'auto', label: 'Auto Detect (자동 감지)', nativeName: 'Auto', shortLabel: 'AUTO' },
  { code: 'en', label: 'English (영어)', nativeName: 'English', shortLabel: 'EN' },
  { code: 'ko', label: 'Korean (한국어)', nativeName: '한국어', shortLabel: 'KO' },
  { code: 'ja', label: 'Japanese (일본어)', nativeName: '日本語', shortLabel: 'JA' },
  { code: 'zh-CN', label: 'Chinese Simplified (중국어 간체)', nativeName: '简体中文', shortLabel: 'ZH-CN' },
  { code: 'zh-TW', label: 'Chinese Traditional (중국어 번체)', nativeName: '繁體中文', shortLabel: 'ZH-TW' },
  { code: 'fr', label: 'French (프랑스어)', nativeName: 'Français', shortLabel: 'FR' },
  { code: 'de', label: 'German (독일어)', nativeName: 'Deutsch', shortLabel: 'DE' },
  { code: 'es', label: 'Spanish (스페인어)', nativeName: 'Español', shortLabel: 'ES' },
  { code: 'ru', label: 'Russian (러시아어)', nativeName: 'Русский', shortLabel: 'RU' },
  { code: 'vi', label: 'Vietnamese (베트남어)', nativeName: 'Tiếng Việt', shortLabel: 'VI' },
  { code: 'th', label: 'Thai (태국어)', nativeName: 'ไทย', shortLabel: 'TH' },
  { code: 'id', label: 'Indonesian (인도네시아어)', nativeName: 'Bahasa Indonesia', shortLabel: 'ID' },
  { code: 'pt', label: 'Portuguese (포르투갈어)', nativeName: 'Português', shortLabel: 'PT' },
  { code: 'it', label: 'Italian (이탈리아어)', nativeName: 'Italiano', shortLabel: 'IT' }
];

export interface LanguagePreset {
  label: string;
  description: string;
  source: string;
  target: string;
}

export const LANGUAGE_PRESETS: LanguagePreset[] = [
  { label: 'EN → KO', description: '영어 → 한국어 (기본값)', source: 'en', target: 'ko' },
  { label: 'KO → EN', description: '한국어 → 영어', source: 'ko', target: 'en' },
  { label: 'AUTO → KO', description: '언어 자동 감지 → 한국어', source: 'auto', target: 'ko' },
  { label: 'AUTO → EN', description: '언어 자동 감지 → 영어', source: 'auto', target: 'en' },
  { label: 'JA → KO', description: '일본어 → 한국어', source: 'ja', target: 'ko' },
  { label: 'ZH-CN → KO', description: '중국어(간체) → 한국어', source: 'zh-CN', target: 'ko' },
  { label: 'KO → JA', description: '한국어 → 일본어', source: 'ko', target: 'ja' }
];

export function getShortLangLabel(code: string): string {
  const found = LANGUAGE_OPTIONS.find((item) => item.code.toLowerCase() === code.toLowerCase());
  return found ? found.shortLabel : code.toUpperCase();
}

export function formatLangPair(source: string, target: string): string {
  return `${getShortLangLabel(source)} → ${getShortLangLabel(target)}`;
}

export function resolveReversePair(source: string, target: string): { source: string; target: string } {
  if (source === 'auto') {
    const reversedTarget = target === 'en' ? 'ko' : 'en';
    return { source: target, target: reversedTarget };
  }
  if (source === target) {
    return { source, target: source === 'ko' ? 'en' : 'ko' };
  }
  return { source: target, target: source };
}
