export const maxDocumentLength = 20_000;
export type Rule = { lineStart: number; lineEnd: number; content: string };

export function splitRules(canonical: string): Rule[] {
  const rules: Rule[] = [];
  let expectedNumber = 1;
  for (const [index, line] of canonical.split("\n").entries()) {
    const numbered = /^(\d+)[.)]\s+(.+\S|\S)$/.exec(line.trim());
    if (numbered) {
      if (Number(numbered[1]) !== expectedNumber++) throw new Error("Number the rules consecutively from 1.");
      rules.push({ lineStart: index + 1, lineEnd: index + 1, content: numbered[2]! });
    } else if (line.trim() && !/^\s*#/.test(line)) {
      const previous = rules.at(-1);
      if (!previous || !/^\s{2}/.test(line) || previous.lineEnd !== index) {
        throw new Error(`Line ${index + 1} must be a numbered rule, a heading, or an indented continuation.`);
      }
      previous.content += `\n${line.trim()}`;
      previous.lineEnd = index + 1;
    }
  }
  if (!rules.length || rules.length > 64 || rules.some(({ content }) => content.length > 2000)) {
    throw new Error("Expected 1 to 64 numbered rules of at most 2,000 characters each.");
  }
  return rules;
}

