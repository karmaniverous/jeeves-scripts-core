import { describe, expect, it } from 'vitest';

import { createDriveClient } from './drive-client.js';

describe('drive-client', () => {
  it(
    'passes --readonly on every gog call (the only write guard)',
    {
      meta: {
        harm: 'data-loss',
        catches: 'The job could change or delete files in Google Drive.',
      },
    },
    () => {
      const seen: string[][] = [];
      const exec = (args: string[]): string => {
        seen.push(args);
        if (args.includes('download')) return '{"path":"/tmp/x.md","size":1}';
        if (args.includes('revisions'))
          return '{"revisions":[{"id":"1"},{"id":"7"}]}';
        if (args.includes('drives')) return '{"drives":[]}';
        if (args.includes('metadata')) return '{"sheets":[]}';
        if (args.includes('get')) return '{"values":[]}';
        if (args.includes('raw'))
          return '{"id":"x","name":"x","mimeType":"text/plain"}';
        return '{"files":[]}';
      };
      const c = createDriveClient('assistant@example.com', exec);
      c.listSharedWithMe();
      c.listChildren(['a', 'b']);
      c.getFile('x', 'owner@example.com');
      c.listDriveNames('owner@example.com');
      expect(c.latestRevisionId('x')).toBe('7');
      c.exportTo('x', 'md', '/tmp/x');
      c.downloadTo('x', '/tmp/x');
      c.sheetTabs('x');
      c.sheetValues('x', "It's");
      expect(seen.length).toBeGreaterThanOrEqual(9);
      for (const args of seen) expect(args[0]).toBe('--readonly');
      expect(seen.find((a) => a.includes('get'))).toContain("'It''s'");
    },
  );
});
