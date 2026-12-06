import { describe, expect, it, vi } from 'vitest';
import { Session } from './session';

vi.mock('@/ui/logger', () => ({ logger: { debug: vi.fn() } }));

function sessionWith(claudeArgs?: string[]): Session {
    return new Session({
        api: {} as Session['api'],
        client: { keepAlive: vi.fn() } as unknown as Session['client'],
        path: '/tmp',
        logPath: '',
        sessionId: null,
        claudeArgs,
        mcpServers: {},
        messageQueue: {} as Session['queue'],
        onModeChange: vi.fn(),
        hookSettingsPath: '',
    });
}

describe('Session.consumeOneTimeFlags', () => {
    it('drops --session-id so a respawn does not reuse it', () => {
        const session = sessionWith(['--model', 'opus', '--session-id', '11111111-2222-4333-8444-555555555555']);
        try {
            session.consumeOneTimeFlags();
            expect(session.claudeArgs).toEqual(['--model', 'opus']);
        } finally {
            session.cleanup();
        }
    });
});
