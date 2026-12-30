import type { DiffPart } from './wordDiff';

/** The parts of a `wordDiff`: what goes struck through, what comes marked. */
export const DiffWords = ({ parts }: { parts: DiffPart[] }) =>
  parts.map((part, i) => {
    const Tag =
      part.kind === 'same' ? 'span' : part.kind === 'gone' ? 'del' : 'ins';
    return <Tag key={i}>{part.text}</Tag>;
  });
