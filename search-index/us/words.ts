// 英語の本文と検索語を、索引を引く語に分ける。索引を作る SQL (tables.ts) と同じ規則にする

/** 索引に入れない語。どのページにも出て、絞り込みに役立たない */
export const STOP_WORDS = [
  "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have", "in", "is", "it", "its",
  "of", "on", "or", "that", "the", "this", "to", "was", "were", "which", "with",
];

/** 複数形の語尾を外す規則。上から順に、最初に当たった 1 つだけを使う */
export const PLURALS: readonly (readonly [pattern: string, stem: string])[] = [
  ["([a-z]{2})ies$", "$1y"],
  ["(ss|x|ch|sh|zz)es$", "$1"],
  ["([a-z][^siu])s$", "$1"],
];

export const stemOf = (word: string) => {
  const rule = PLURALS.find(([pattern]) => new RegExp(pattern).test(word));
  return rule ? word.replace(new RegExp(rule[0]), rule[1]) : word;
};

/** アクセント記号を外して小文字にする */
const folded = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();

/** 語になる文字の並び。U.S. と H.R. は 1 つの語 (us, hr) にする */
const TOKEN = /(?<![A-Za-z0-9_])([A-Za-z])\.([A-Za-z])\.|[\p{L}\p{N}\p{M}]+/gu;

/** 本文に出る索引の語と、その位置。1 文字の語は入れない */
const tokensOf = (text: string) =>
  [...text.matchAll(TOKEN)].flatMap((match) => {
    const [token, first, second] = match;
    return (folded(first && second ? first + second : token).match(/[a-z0-9]{2,}/g) ?? [])
      .filter((word) => !STOP_WORDS.includes(word))
      .map((word) => ({ word: stemOf(word), start: match.index, end: match.index + token.length }));
  });

/**
 * 検索語を索引の語にする。元の順で、同じ語は 1 つにする。
 * 「the」や 1 文字だけの検索では空になる。読む側は、日本の索引と同じく当たり無しにする
 */
export const wordsOf = (query: string): string[] => [...new Set(tokensOf(query).map(({ word }) => word))];

/** 本文の中で、索引の語 (wordsOf の結果) が当たる位置。start 以上 end 未満で、前から順に並ぶ */
export const matchesOf = (text: string, words: readonly string[]) =>
  tokensOf(text).filter(({ word }) => words.includes(word));

const PARTS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
/** 語のページの並びが入っている表の番号 */
export const postingPartOf = (term: string) =>
  PARTS[Array.from(term).reduce((sum, char) => sum + (char.codePointAt(0) ?? 0), 0) % PARTS.length] ?? 0;
