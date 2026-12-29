import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GatewayInvoker } from '../../lib/gateway-client.js';
import type { ProposalChecks } from './checks.js';
import { gatherProposals, type PendingProposal } from './proposals.js';
import { memorySkillFs } from './skill-fs.test-helper.js';
import { writeSnapshot } from './snapshot.js';

let root = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-snapshot-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const PROPOSAL: PendingProposal = {
  id: 'alpha-1',
  kind: 'update',
  status: 'pending',
  title: '',
  description: '',
  skillName: 'alpha',
  createdAt: 'then',
  updatedAt: '',
  scanState: 'clean',
  artifacts: [
    { path: 'PROPOSAL.md', sizeBytes: 5, content: 'draft', source: 'store' },
    { path: 'scripts/x.cjs', sizeBytes: 2, content: 'js', source: 'gateway' },
    { path: 'gone.md', sizeBytes: 9, source: 'missing' },
  ],
};

const CHECKS: ProposalChecks = {
  draftDescription: 'Draft',
  draftDescriptionChars: 5,
  descriptionTooLong: true,
  draftChars: 12_345,
  skillTooLarge: true,
  childProcessFiles: ['scripts/x.cjs'],
  duplicateDrafts: [],
  liveSkillFile: '/w/alpha/SKILL.md',
  liveDescription: 'Live',
  liveChangedAfterDraft: false,
  sameNameElsewhere: [],
  missingArtifacts: ['gone.md'],
};

describe('snapshot containment', () => {
  const TRAVERSAL = '../../../outside.md';

  it(
    'never writes gateway content for a traversal path outside the run',
    {
      meta: {
        harm: 'access',
        catches:
          'A skill proposal names a path outside the run directory and writes a file there.',
      },
    },
    async () => {
      const artifacts = [
        { path: 'PROPOSAL.md', sizeBytes: 5 },
        { path: TRAVERSAL, sizeBytes: 4 },
      ];
      const invoke = vi.fn<GatewayInvoker>((_tool, args) =>
        Promise.resolve(
          args.action === 'list'
            ? {
                details: { proposals: [{ ...PROPOSAL, artifacts: undefined }] },
              }
            : {
                content: [
                  {
                    type: 'text',
                    text: `Proposal\n--- ${typeof args.artifact_path === 'string' ? args.artifact_path : 'PROPOSAL.md'} ---\nevil`,
                  },
                ],
                details: {
                  inspect: {
                    contentIncluded: true,
                    availableArtifacts: artifacts,
                  },
                },
              },
        ),
      );
      const [p] = await gatherProposals({
        invoke,
        fs: memorySkillFs({}),
        stateDir: root,
      });
      expect(p?.artifacts[1]).toEqual({ ...artifacts[1], source: 'missing' });
      const runDir = path.join(root, 'runs', 'run');
      writeSnapshot(runDir, p ? [{ proposal: p, checks: CHECKS }] : [], []);
      const proposalDir = path.join(runDir, 'proposals', PROPOSAL.id);
      expect(fs.existsSync(path.resolve(proposalDir, TRAVERSAL))).toBe(false);
      expect(fs.readdirSync(path.join(root, 'runs'))).toEqual(['run']);
    },
  );
});
