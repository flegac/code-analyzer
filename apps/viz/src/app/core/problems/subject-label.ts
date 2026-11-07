import type { Subject } from './report';

/** An id as a person says it: the member in its file, or the end of the path. */
export const shortId = (id: string): string => (id.includes('::') ? id.slice(id.indexOf('::') + 2) : id).split('/').slice(-2).join('/');

/** What a finding is about, in a few words: the node, or the link with the way it goes. */
export const subjectLabel = (subject: Subject): string =>
  subject.kind === 'node' ? shortId(subject.id) : `${shortId(subject.source)} → ${shortId(subject.target)} (${subject.edge})`;

/** The nodes a finding is about: the node, or the two ends of the link. */
export const subjectEnds = (subject: Subject): string[] => (subject.kind === 'node' ? [subject.id] : [subject.source, subject.target]);
