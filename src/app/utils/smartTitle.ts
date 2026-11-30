import { typographHeadingText } from './typography';

/**
 * Расставляет неразрывные пробелы в заголовке. Текст не меняется — меняются
 * только места, где браузеру разрешено перенести строку.
 */
export function smartTitleBreaks(input: string): string {
  return typographHeadingText(input);
}
