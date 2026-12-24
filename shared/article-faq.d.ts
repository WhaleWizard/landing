export function supplementaryArticleFaq<T extends { question: string; answer: string }>(html: string | undefined, faq: readonly T[] | undefined): T[];
