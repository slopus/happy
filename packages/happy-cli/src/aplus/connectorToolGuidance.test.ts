import { describe, expect, it } from 'vitest';
import { buildConnectorToolGuidance, integrationPolicyChangeGuidance, listExpectedMcpServices } from './connectorToolGuidance';

describe('buildConnectorToolGuidance', () => {
    it('requires connector discovery before unsupported or browser fallback claims', () => {
        const guidance = buildConnectorToolGuidance(['gmail', 'knoi']);

        expect(guidance).toContain('gmail, knoi');
        expect(guidance).toContain('deferred MCP tool discovery');
        expect(guidance).toContain('same-named claude.ai connector is a different integration');
        expect(guidance).toContain('Do not recommend claude.ai connector reauthorization');
        expect(guidance).toContain('Do not claim that the integration is unsupported');
        expect(guidance).toContain('browser fallback');
        expect(guidance).not.toContain('account');
    });

    it('keeps platform diagnosis guidance when the expected inventory is unknown', () => {
        const guidance = buildConnectorToolGuidance([], { connectorPlatformConfigured: true });
        expect(guidance).toContain('deferred MCP tool discovery');
        expect(guidance).toContain('installed: false');
        expect(guidance).not.toContain('expects these connected');
        expect(guidance).toContain('does not establish that no services are connected');
    });

    // A session with no connector platform behind it is not a session whose
    // inventory is unknown: there is nothing to diagnose, so the connector
    // repair policy must stay out of its prompt.
    it('omits guidance when no connector platform is configured', () => {
        expect(buildConnectorToolGuidance([])).toBe('');
        expect(buildConnectorToolGuidance([], { connectorPlatformConfigured: false })).toBe('');
    });

    it('combines personal connectors and runtime MCP services while excluding internal servers', () => {
        expect(listExpectedMcpServices({
            expectedConnectors: ['gmail'],
            expectedMcpServices: ['argos'],
            configuredServerNames: ['happy', 'aplus-common', 'aplus-company', 'gmail', 'argos'],
        })).toEqual(['argos', 'gmail']);
    });

    // aplus-dev-studio-desktop specs/org-integration-control R39 — the server leaves a connector the organization does
    // not allow out of the session, and the model told the person to reconnect it.
    describe('an organization that controls integrations', () => {
        const rule = (...allowed: string[]) => ({ allowed: new Set(allowed), customMcp: false });

        it('says a service outside the allowed list needs an administrator, not a reconnection', () => {
            const guidance = buildConnectorToolGuidance(['slack'], { connectorPlatformConfigured: true, integrationRule: rule('connector:slack', 'connector:gmail', 'extension:aside') });

            expect(guidance).toContain('Connectors it allows: gmail, slack.');
            expect(guidance).not.toContain('aside');
            expect(guidance).toContain('organization administrator');
            expect(guidance).toContain('"연동 요청" (Request)');
            expect(guidance).toMatch(/do not .*reconnect/i);
        });

        it('says so when nothing is allowed, and keeps services the rule does not cover out of it', () => {
            const guidance = buildConnectorToolGuidance([], { connectorPlatformConfigured: true, integrationRule: rule() });

            expect(guidance).toContain('Connectors it allows: none.');
            expect(guidance).toContain('GitHub, GitLab');
        });

        // An MCP server the organization registered is expected too, and no rule of theirs turned it off.
        it('keeps an expected service that failed to load a connection problem', () => {
            const guidance = buildConnectorToolGuidance(['argos', 'slack'], { integrationRule: rule('connector:slack') });

            expect(guidance).toContain('MCP servers the organization registered');
            expect(guidance).toContain('The rule blocks none of the expected services listed above');
            expect(buildConnectorToolGuidance([], { connectorPlatformConfigured: true, integrationRule: rule() })).not.toContain('listed above');
        });

        it('adds nothing for an account under no control', () => {
            expect(buildConnectorToolGuidance(['slack'], { integrationRule: null })).toBe(buildConnectorToolGuidance(['slack']));
        });

        it('does not expect a connector the organization stopped allowing', () => {
            expect(listExpectedMcpServices({
                expectedConnectors: ['notion', 'slack'],
                expectedMcpServices: ['notion', 'argos'],
                configuredServerNames: ['slack'],
                integrationRule: rule('connector:slack'),
            })).toEqual(['argos', 'slack']);
        });

        it('describes only a rule that changed since the conversation started', () => {
            const before = rule('connector:notion');
            expect(integrationPolicyChangeGuidance(before, rule('connector:notion'))).toBeUndefined();
            expect(integrationPolicyChangeGuidance(null, null)).toBeUndefined();
            expect(integrationPolicyChangeGuidance(before, rule())).toContain('Connectors it allows: none.');
            expect(integrationPolicyChangeGuidance(before, null)).toContain('no longer');
        });
    });
});
