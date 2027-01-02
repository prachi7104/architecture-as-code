import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalControlDef } from '../../core/asset-types';
import type { HubClient } from './hub-client';
import { resolveRequirement } from './requirement-resolver';

const requirement = (field: string) => ({
    type: 'object',
    properties: { [field]: { type: 'string' } },
    required: [field],
});

describe('resolveRequirement', () => {
    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-requirements-'));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    function localControl(domain: string | undefined, id: string, field: string): LocalControlDef {
        const relativePath = ['controls', domain, `${id}.requirement.json`].filter(Boolean).join('/');
        const filePath = path.join(root, relativePath);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, JSON.stringify(requirement(field)));
        return { id, controlId: id, name: id, description: id, filePath, relativePath, domain };
    }

    function hubWith(field: string) {
        return {
            resolveControlId: vi.fn(async (domain: string, name: string) => ({ id: name, domain })),
            getRequirementVersions: vi.fn(async () => ['1.0.0']),
            getRequirementAtVersion: vi.fn(async () => requirement(field)),
        };
    }

    async function fieldsOf(
        ref: string,
        controls: LocalControlDef[],
        hub?: ReturnType<typeof hubWith>,
        identity?: Parameters<typeof resolveRequirement>[1],
    ) {
        const { parsed, warnings } = await resolveRequirement(ref, identity, {
            roots: [root],
            hub: hub as unknown as HubClient | undefined,
            localControls: async () => controls,
        });
        return parsed ? JSON.stringify(parsed) : warnings[0];
    }

    it('reads the workspace control of the domain in the reference', async () => {
        const controls = [
            localControl('payments', 'auth', 'payments-owner'),
            localControl('trading', 'auth', 'trading-owner'),
        ];

        expect(await fieldsOf('trading:controls:auth', controls)).toContain('trading-owner');
        expect(await fieldsOf('payments:controls:auth', controls)).toContain('payments-owner');
    });

    it.each([
        ['of another domain', 'payments'],
        ['with no domain', undefined],
    ])('reads a Hub control when the workspace has one of the same name %s', async (_name, domain) => {
        const hub = hubWith('hub-owner');

        const fields = await fieldsOf('security:controls:auth', [localControl(domain, 'auth', 'local-owner')], hub);

        expect(fields).toContain('hub-owner');
        expect(hub.resolveControlId).toHaveBeenCalledWith('security', 'auth', undefined);
    });

    it('reads the Hub control that the user chose when the workspace has the same domain and name', async () => {
        const hub = hubWith('hub-owner');
        const identity = { hubId: 'auth-1', path: 'team-a' };

        const fields = await fieldsOf('security:controls:auth', [localControl('security', 'auth', 'local-owner')], hub, identity);

        expect(fields).toContain('hub-owner');
        expect(hub.getRequirementVersions).toHaveBeenCalledWith('security', 'auth-1', { path: 'team-a' });
    });

    it('does not use a control of another domain when there is no Hub', async () => {
        const fields = await fieldsOf('security:controls:auth', [localControl('payments', 'auth', 'payments-owner')]);

        expect(fields).toBe('Control "auth" not found locally (Hub not connected)');
    });
});
