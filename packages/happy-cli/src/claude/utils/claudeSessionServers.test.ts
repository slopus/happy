import { describe, expect, it } from 'vitest';
import { claudeSessionServers } from './claudeSessionServers';

describe('Claude session MCP configuration', () => {
    const url = 'http://127.0.0.1:12345';
    const happy = { type: 'http', url };

    it('preserves both default launch paths without starting another server', () => {
        expect(claudeSessionServers(undefined)).toEqual({});
        expect(claudeSessionServers(false, url)).toEqual({ happy });
    });

    it('keeps the pinned stdio server local to the requesting session', () => {
        const { throng } = claudeSessionServers(true);
        expect(throng).toEqual({
            type: 'stdio',
            command: 'mise',
            args: ['--no-config', 'x', 'aqua:Mattbusel/throng@0.5.20', '--', 'throng', 'mcp']
        });
        expect(claudeSessionServers(true, url)).toEqual({ happy, throng });
        expect(claudeSessionServers(undefined, url)).toEqual({ happy });
    });
});
