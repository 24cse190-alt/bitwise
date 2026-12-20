export interface ParsedMCQImportQuestion {
  question: string;
  options: string[];
  correctOptionIndex: number;
  explanation: string;
}

export const parseMCQImportText = (
  text: string
): { questions: ParsedMCQImportQuestion[]; errors: string[] } => {
  const blocks: string[][] = [];
  let currentBlock: string[] | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const raw = rawLine.trim();
    const line = (raw === '**' ? '' : raw.replace(/^\*\*(.*)\*\*$/, '$1')).trim();
    const heading = line.match(/^(?:#{1,6}\s*)?(\d+)\.\s*(.+)$/);
    if (heading) {
      if (currentBlock) blocks.push(currentBlock);
      currentBlock = [heading[2].trim()];
    } else if (currentBlock) {
      currentBlock.push(line);
    }
  }
  if (currentBlock) blocks.push(currentBlock);
  if (!blocks.length) {
    return { questions: [], errors: ['No numbered questions found. Use headings such as "### 1. Question text".'] };
  }

  const questions: ParsedMCQImportQuestion[] = [];
  const errors: string[] = [];

  blocks.forEach((block, index) => {
    const stemLines = [block[0]];
    const optionsByLabel = new Map<string, string>();
    const explanationLines: string[] = [];
    let answerLabel: string | null = null;
    let lastOptionLabel: string | null = null;
    let readingExplanation = false;

    for (const line of block.slice(1)) {
      if (!line) continue;

      const explanationHeading = line.match(/^(?:Solution|Explanation)\s*:\s*(.*)$/i);
      if (explanationHeading) {
        readingExplanation = true;
        if (explanationHeading[1]) explanationLines.push(explanationHeading[1].trim());
        continue;
      }
      if (readingExplanation) {
        explanationLines.push(line);
        continue;
      }

      const answer = line.match(/^Answer\s*:\s*([A-Z])(?:\s*[\).].*)?$/i);
      if (answer) {
        if (answerLabel) errors.push(`Question ${index + 1}: more than one Answer line was found.`);
        answerLabel = answer[1].toUpperCase();
        continue;
      }

      const option = line.match(/^([A-Z])[\).]\s*(.+)$/i);
      if (option) {
        const label = option[1].toUpperCase();
        if (optionsByLabel.has(label)) {
          errors.push(`Question ${index + 1}: option ${label} appears more than once.`);
        } else {
          optionsByLabel.set(label, option[2].trim());
          lastOptionLabel = label;
        }
        continue;
      }

      if (optionsByLabel.size === 0) {
        stemLines.push(line);
      } else if (lastOptionLabel && !answerLabel) {
        optionsByLabel.set(lastOptionLabel, `${optionsByLabel.get(lastOptionLabel)} ${line}`.trim());
      }
    }

    const labels = Array.from(optionsByLabel.keys()).sort((a, b) => a.localeCompare(b));
    const expectedLabels = labels.map((_, optionIndex) => String.fromCharCode(65 + optionIndex));
    if (labels.length < 2 || labels.some((label, optionIndex) => label !== expectedLabels[optionIndex])) {
      errors.push(`Question ${index + 1}: provide at least two options labeled consecutively from A) onward.`);
    }
    if (!answerLabel || !optionsByLabel.has(answerLabel)) {
      errors.push(`Question ${index + 1}: the Answer line must reference one of its option labels.`);
    }
    const question = stemLines.join(' ').trim();
    if (!question) errors.push(`Question ${index + 1}: question text is missing.`);
    const explanation = explanationLines.join('\n').trim();
    if (!explanation) errors.push(`Question ${index + 1}: add a Solution: or Explanation: section.`);

    if (
      labels.length >= 2 &&
      labels.every((label, optionIndex) => label === expectedLabels[optionIndex]) &&
      answerLabel &&
      optionsByLabel.has(answerLabel) &&
      question &&
      explanation
    ) {
      questions.push({
        question,
        options: labels.map(label => optionsByLabel.get(label) || ''),
        correctOptionIndex: labels.indexOf(answerLabel),
        explanation
      });
    }
  });

  return { questions, errors };
};
