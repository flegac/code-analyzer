import { describe, expect, it } from 'vitest';

import { HELP } from './help-topics';

describe('help topics', () => {
  it.each(Object.entries(HELP))('%s has a title and something to read', (_id, topic) => {
    expect(topic.title.length).toBeGreaterThan(2);
    expect(topic.paragraphs.length).toBeGreaterThan(0);
    for (const paragraph of topic.paragraphs) expect(paragraph.length).toBeGreaterThan(20);
  });
});
