import { describe, expect, it, vi } from 'vitest';
import { groupMessagesForDisplay, groupToolCallsForDisplay, isSessionTurnActive } from './useGroupedMessages';
import { Message, ToolCallMessage } from '@/sync/typesMessage';

vi.mock('@/components/tools/knownTools', () => ({
    knownTools: {},
}));

vi.mock('@/text', () => ({
    t: (key: string, params?: { count?: number }) => `${key}:${params?.count ?? ''}`,
}));

function toolMessage(
    id: string,
    createdAt: number,
    options: {
        pendingPermission?: boolean;
        state?: ToolCallMessage['tool']['state'];
        completedAt?: number | null;
        name?: string;
    } = {},
): ToolCallMessage {
    const state = options.state ?? 'completed';
    return {
        kind: 'tool-call',
        id,
        localId: null,
        createdAt,
        tool: {
            name: options.name ?? 'CodexBash',
            state,
            input: { command: id },
            createdAt,
            startedAt: createdAt,
            completedAt: options.completedAt ?? (state === 'running' ? null : createdAt + 1),
            description: id,
            ...(options.pendingPermission
                ? {
                    permission: {
                        id: `permission-${id}`,
                        status: 'pending' as const,
                    },
                }
                : {}),
        },
        children: [],
    };
}

const savedRole = { id: 'writer-id', name: 'Technical writer', description: 'Write README', agent: 'antigravity',
    model: 'neon', effort: 'high', autoDelegate: false, createdAt: 1, updatedAt: 2 };
function roleReceiptMessage(): ToolCallMessage {
    const message = toolMessage('save-role', 30, { name: 'McpTool' });
    message.tool.input = { server: 'happy', tool: 'agent_roles', arguments: { action: 'update', roleId: savedRole.id, patch: { name: savedRole.name } } };
    message.tool.mcpAppResult = { version: 1, state: 'available', content: [], structuredContent: { success: true, role: savedRole } };
    return message;
}

describe('saved role receipts stay outside activity folding', () => {
    const final: Message = { kind: 'agent-text', id: 'final-role', localId: null, createdAt: 50, text: 'Saved.' };
    it.each([true, false])('keeps a native saved receipt inline with tool grouping=%s', enabled => {
        const receipt = roleReceiptMessage();
        const other = toolMessage('list-roles', 20, { name: 'McpTool' });
        const items = groupMessagesForDisplay([final, receipt, other], enabled);
        expect(items.find(item => item.id === receipt.id)).toEqual({ type: 'message', id: receipt.id, message: receipt });
        expect(items.filter(item => item.type === 'agent-work-group' || item.type === 'tool-group')
            .flatMap(item => item.messages).some(message => message.id === receipt.id)).toBe(false);
        if (enabled) expect(items.find(item => item.type === 'agent-work-group')).toMatchObject({ messages: [other] });
    });

    it('breaks compact tool runs around the saved receipt, including forced single-tool folding', () => {
        const receipt = roleReceiptMessage();
        const items = groupToolCallsForDisplay([toolMessage('after', 40), receipt, toolMessage('before', 20)], true, { groupSingleToolCalls: true });
        expect(items.map(item => [item.type, item.id])).toEqual([
            ['tool-group', 'group-after'], ['message', receipt.id], ['tool-group', 'group-before'],
        ]);
    });

    it.each(['list', 'failed', 'pending', 'mismatched-id'] as const)('preserves folding for a %s role call', kind => {
        const message = roleReceiptMessage();
        if (kind === 'list') message.tool.input.arguments = { action: 'list' };
        if (kind === 'failed') message.tool.state = 'error';
        if (kind === 'pending') { message.tool.state = 'running'; message.tool.mcpAppResult = undefined; }
        if (kind === 'mismatched-id') message.tool.input.arguments.roleId = 'another-role';
        const items = groupMessagesForDisplay([final, message], true);
        expect(items.some(item => item.type === 'message' && item.id === message.id)).toBe(false);
        expect(items.find(item => item.type === 'agent-work-group')).toMatchObject({ messages: [expect.objectContaining({ id: message.id })] });
    });
});

function imageAgentPrompt(): string {
    return [
        '使用 $gpt-image-2 skill 执行一次 GPT Image 2 图片编辑 / 生成批处理。',
        '',
        '生成锁：',
        '- 将这次请求视为一个已锁定的图片生成任务。',
        '',
        '输入：已上传 1 张参考图。',
        '输出要求：',
        '- 每保存一张 PNG/JPEG 后，立即用绝对本地路径调用 mcp__happy__send_image 内联发送。',
    ].join('\n');
}

function imageAgentPromptWithStyleCount(styleCount: number, variants: number = 1, sourceImageCount: number = 1): string {
    const total = styleCount * variants * sourceImageCount;
    return [
        '使用 $gpt-image-2 skill 执行一次 GPT Image 2 图片编辑 / 生成批处理。',
        '',
        '生成锁：',
        '- 将这次请求视为一个已锁定的图片生成任务。这个锁只用于避免并发图片任务，不限制多风格或多图片输出。',
        '',
        '输出要求：',
        `- 批次矩阵：源素材 ${sourceImageCount} 张 × 风格 ${styleCount} 个 × 每风格变体 ${variants} 张 = 预计输出总数 ${total} 张。`,
        `- 对下面每个选中的风格，各生成 ${variants} 张变体。`,
        '- 每保存一张 PNG/JPEG 后，立即用绝对本地路径调用 mcp__happy__send_image 内联发送。',
        '',
        '已选择的 GPT Image 2 风格：',
        ...Array.from({ length: styleCount }, (_, index) => `${index + 1}. style-${index + 1} - 风格 ${index + 1}`),
    ].join('\n');
}

function fileMessage(
    id: string,
    createdAt: number,
    options: {
        source?: 'user' | 'generated';
        batchId?: string;
        prompt?: string;
        motionPhoto?: boolean;
    } = {},
): ToolCallMessage {
    return {
        kind: 'tool-call',
        id,
        localId: null,
        createdAt,
        tool: {
            name: 'file',
            state: 'completed',
            input: {
                ref: `ref-${id}`,
                name: `${id}.jpg`,
                ...(options.source ? { source: options.source } : {}),
                ...(options.batchId ? { batchId: options.batchId } : {}),
                ...(options.prompt ? { prompt: options.prompt } : {}),
                ...(options.motionPhoto ? {
                    motionPhoto: { videoOffset: 100, videoLength: 200, mimeType: 'video/mp4' },
                } : {}),
            },
            createdAt,
            startedAt: createdAt,
            completedAt: createdAt + 1,
            description: id,
        },
        children: [],
    };
}

describe('useGroupedMessages', () => {
    it('renders only the latest version of an edited user message', () => {
        const messages: Message[] = [
            {
                kind: 'user-text',
                id: 'edit-2',
                localId: null,
                createdAt: 3,
                text: 'final prompt',
                meta: { editedFromMessageId: 'edit-1-stable' },
            },
            {
                kind: 'user-text',
                id: 'edit-1',
                localId: 'edit-1-stable',
                createdAt: 2,
                text: 'revised prompt',
                meta: { editedFromMessageId: 'original-stable' },
            },
            {
                kind: 'user-text',
                id: 'original',
                localId: 'original-stable',
                createdAt: 1,
                text: 'original prompt',
            },
        ];

        for (const groupingEnabled of [true, false]) {
            const items = groupMessagesForDisplay(messages, groupingEnabled);
            expect(items.map((item) => item.id)).toEqual(['edit-2']);
        }
    });

    it('collapses consecutive user image attachments into one chronological image-group', () => {
        const messages: Message[] = [
            fileMessage('img-3', 4),
            fileMessage('img-2', 3),
            fileMessage('img-1', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'look at these',
            },
        ];

        const items = groupMessagesForDisplay(messages, true);
        const gallery = items.find((item) => item.type === 'image-group');

        expect(gallery).toBeDefined();
        expect(items.filter((item) => item.type === 'image-group')).toHaveLength(1);
        expect((gallery as any).messages.map((m: Message) => m.id)).toEqual([
            'img-1',
            'img-2',
            'img-3',
        ]);
    });

    it('renders a single attachment as a one-item image-group', () => {
        const messages: Message[] = [fileMessage('only', 2)];
        const items = groupMessagesForDisplay(messages, true);
        expect(items).toHaveLength(1);
        expect(items[0].type).toBe('image-group');
        expect((items[0] as any).messages).toHaveLength(1);
    });

    it('keeps motion photos out of static image galleries', () => {
        const messages: Message[] = [
            fileMessage('motion', 3, { source: 'generated', batchId: 'batch-motion', motionPhoto: true }),
            fileMessage('still', 2, { source: 'generated', batchId: 'batch-motion' }),
        ];
        const items = groupMessagesForDisplay(messages, true);

        expect(items.some((item) => item.type === 'message' && item.id === 'motion')).toBe(true);
        const gallery = items.find((item) => item.type === 'image-group');
        expect((gallery as any).messages.map((message: Message) => message.id)).toEqual(['still']);
    });

    it('still collapses image attachments into a gallery when tool grouping is OFF (default)', () => {
        // Regression: groupToolCalls defaults to false. The thumbnail gallery
        // must NOT depend on that setting, otherwise images render full-width.
        const messages: Message[] = [
            fileMessage('img-2', 3),
            fileMessage('img-1', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'look at these',
            },
        ];

        const items = groupMessagesForDisplay(messages, false);

        expect(items.filter((item) => item.type === 'image-group')).toHaveLength(1);
        const gallery = items.find((item) => item.type === 'image-group');
        expect((gallery as any).messages.map((m: Message) => m.id)).toEqual(['img-1', 'img-2']);
        // The user text message still passes through untouched.
        expect(items.some((item) => item.type === 'message' && item.id === 'user')).toBe(true);
        // Crucially, no attachment leaks through as a raw full-width message.
        expect(items.some((item) => item.type === 'message' && (item.id === 'img-1' || item.id === 'img-2'))).toBe(false);
    });

    it('leaves non-attachment messages untouched when tool grouping is OFF', () => {
        const messages: Message[] = [
            toolMessage('tool-a', 3),
            {
                kind: 'agent-text',
                id: 'agent',
                localId: null,
                createdAt: 2,
                text: 'hi',
            },
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'hello',
            },
        ];

        const items = groupMessagesForDisplay(messages, false);

        expect(items.map((item) => item.type)).toEqual(['message', 'message', 'message']);
        expect(items.map((item) => item.id)).toEqual(['tool-a', 'agent', 'user']);
    });

    it('keeps user and generated videos as individual playable cards', () => {
        const userVideo = fileMessage('user-video', 2);
        userVideo.tool.input = {
            ref: 'sessions/s1/attachments/user.mp4',
            name: 'user.mp4',
            size: 4096,
            kind: 'video',
            mimeType: 'video/mp4',
        };
        const generatedVideo = fileMessage('generated-video', 3);
        generatedVideo.tool.input = {
            ref: 'sessions/s1/attachments/generated.mp4',
            name: 'generated.mp4',
            size: 4096,
            kind: 'video',
            mimeType: 'video/mp4',
            encrypted: false,
            source: 'generated',
        };

        for (const enabled of [false, true]) {
            const grouped = groupMessagesForDisplay([generatedVideo, userVideo], enabled);
            expect(grouped).toHaveLength(2);
            expect(grouped.map((item) => item.type)).toEqual(['message', 'message']);
            expect(grouped.map((item) => item.id)).toEqual(['generated-video', 'user-video']);
        }
    });

    it('keeps PDF documents as individual file cards instead of image galleries', () => {
        const pdf = fileMessage('user-pdf', 2);
        pdf.tool.input = {
            ref: 'sessions/s1/attachments/floor-plan.enc',
            name: 'floor-plan.pdf',
            size: 4096,
            kind: 'file',
            mimeType: 'application/pdf',
        };

        for (const enabled of [false, true]) {
            const grouped = groupMessagesForDisplay([pdf], enabled);
            expect(grouped).toHaveLength(1);
            expect(grouped[0]).toMatchObject({ type: 'message', id: 'user-pdf' });
        }
    });

    it('stores grouped tools in chronological render order', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-after-tools',
                localId: null,
                createdAt: 5,
                text: 'done',
            },
            toolMessage('tool-latest', 4),
            toolMessage('tool-middle', 3),
            toolMessage('tool-earliest', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const group = groupToolCallsForDisplay(messages, true).find((item) => item.type === 'tool-group');

        expect(group?.messages.map((message) => message.id)).toEqual([
            'tool-earliest',
            'tool-middle',
            'tool-latest',
        ]);
    });

    it('groups only adjacent tool calls between text messages', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 7,
                text: 'done',
            },
            toolMessage('tool-4', 6),
            toolMessage('tool-3', 5),
            {
                kind: 'agent-text',
                id: 'agent-middle',
                localId: null,
                createdAt: 4,
                text: 'next step',
            },
            toolMessage('tool-2', 3),
            toolMessage('tool-1', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const groups = groupToolCallsForDisplay(messages, true).filter((item) => item.type === 'tool-group');

        expect(groups).toHaveLength(2);
        expect(groups[0]?.messages.map((message) => message.id)).toEqual(['tool-3', 'tool-4']);
        expect(groups[1]?.messages.map((message) => message.id)).toEqual(['tool-1', 'tool-2']);
    });

    it('keeps the final agent message visible and collapses earlier agent work', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 5,
                text: 'done',
            },
            toolMessage('tool-latest', 4),
            {
                kind: 'agent-text',
                id: 'agent-progress',
                localId: null,
                createdAt: 3,
                text: 'checking',
            },
            toolMessage('tool-earliest', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const items = groupMessagesForDisplay(messages, true);

        expect(items.map((item) => item.type)).toEqual(['message', 'agent-work-group', 'message']);
        expect(items[0]).toMatchObject({ type: 'message', id: 'agent-final' });
        expect(items[1]).toMatchObject({ type: 'agent-work-group', id: 'work-tool-earliest' });
        if (items[1].type !== 'agent-work-group') {
            throw new Error('Expected an agent work group');
        }
        expect(items[1].messages.map((message) => message.id)).toEqual([
            'tool-latest',
            'agent-progress',
            'tool-earliest',
        ]);
    });

    it('does not keep a completed turn loading when an earlier tool result is missing', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 5,
                text: 'done',
            },
            toolMessage('tool-without-result', 2, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run command',
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: false });

        expect(items[1]).toMatchObject({
            type: 'agent-work-group',
            id: 'work-tool-without-result',
            hasRunning: false,
            completedAt: 5,
        });
    });

    it('does not keep an interrupted turn loading when no final response was emitted', () => {
        const messages: Message[] = [
            toolMessage('tool-without-result', 2, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run command',
            },
        ];

        const stoppedItems = groupMessagesForDisplay(messages, true, { currentTurnActive: false });
        const activeItems = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(stoppedItems[0]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-without-result',
            hasRunning: false,
        });
        expect(activeItems[0]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-without-result',
            hasRunning: true,
        });
    });

    it('settles stale tool loading when tool grouping is disabled without mutating synced messages', () => {
        const runningTool = toolMessage('tool-without-result', 2, { state: 'running' });
        const messages: Message[] = [
            runningTool,
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run command',
            },
        ];

        const items = groupMessagesForDisplay(messages, false, { currentTurnActive: false });

        expect(items[0]).toMatchObject({
            type: 'message',
            message: {
                kind: 'tool-call',
                tool: { state: 'completed', completedAt: 2 },
            },
        });
        expect(runningTool.tool).toMatchObject({ state: 'running', completedAt: null });
    });

    it('lets an inactive session override stale thinking and permission activity', () => {
        const currentTurnActive = isSessionTurnActive({
            active: false,
            thinking: true,
            agentState: {
                requests: {
                    permission: {
                        tool: 'Bash',
                        arguments: {},
                    },
                },
            } as any,
        });
        const items = groupMessagesForDisplay(
            [toolMessage('tool-without-result', 2, { state: 'running' })],
            false,
            { currentTurnActive },
        );

        expect(items[0]).toMatchObject({
            type: 'message',
            message: {
                kind: 'tool-call',
                tool: { state: 'completed' },
            },
        });
    });

    it('can suppress stale running state in nested tool details', () => {
        const items = groupToolCallsForDisplay(
            [toolMessage('tool-without-result', 2, { state: 'running' })],
            true,
            { groupSingleToolCalls: true, showRunning: false },
        );

        expect(items[0]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-without-result',
            hasRunning: false,
        });
    });

    it('collapses image-agent process text while preserving generated images', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 6,
                text: '完成，使用 gpt-image-2 Native 模式生成了 1 张变体，并已内联发送。',
            },
            fileMessage('generated-image', 5),
            {
                kind: 'agent-text',
                id: 'agent-progress',
                localId: null,
                createdAt: 4,
                text: '我会先固化 prompt，然后发送图片。',
            },
            toolMessage('prompt-save', 3),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: imageAgentPrompt(),
            },
        ];

        const items = groupMessagesForDisplay(messages, true);

        expect(items.map((item) => item.type)).toEqual(['image-group', 'agent-work-group', 'message']);
        expect(items.map((item) => item.id)).toEqual(['images-generated-image', 'work-prompt-save', 'user']);
        expect(items.some((item) => item.type === 'message' && (item.id === 'agent-final' || item.id === 'agent-progress'))).toBe(false);
        if (items[0].type !== 'image-group') {
            throw new Error('Expected generated image group');
        }
        expect(items[0].messages.map((message) => message.id)).toEqual(['generated-image']);
        expect(items[0].presentation).toBe('featured');
        if (items[1].type !== 'agent-work-group') {
            throw new Error('Expected image-agent work group');
        }
        expect(items[1].messages.map((message) => message.id)).toEqual([
            'agent-final',
            'agent-progress',
            'prompt-save',
        ]);
        expect(items[1].completedAt).toBe(6);
    });

    it('collapses image-agent process text even when generic tool grouping is off', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 6,
                text: '完成，使用 gpt-image-2 Native 模式生成了 1 张变体，并已内联发送。',
            },
            fileMessage('generated-image', 5),
            {
                kind: 'agent-text',
                id: 'agent-progress',
                localId: null,
                createdAt: 4,
                text: '我会先固化 prompt，然后发送图片。',
            },
            toolMessage('prompt-save', 3),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: imageAgentPrompt(),
            },
        ];

        const items = groupMessagesForDisplay(messages, false);

        expect(items.map((item) => item.type)).toEqual(['image-group', 'agent-work-group', 'message']);
        expect(items[0]).toMatchObject({ type: 'image-group', presentation: 'featured' });
        expect(items.some((item) => item.type === 'message' && (item.id === 'agent-final' || item.id === 'agent-progress'))).toBe(false);
    });

    it('keeps uploaded references featured and renders generated image-agent outputs as a grid', () => {
        const messages: Message[] = [
            fileMessage('generated-image', 5, { source: 'generated', batchId: 'batch-3' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 4,
                text: imageAgentPrompt(),
            },
            fileMessage('reference-image', 3),
        ];

        const items = groupMessagesForDisplay(messages, true);

        expect(items).toMatchObject([
            { type: 'image-group', id: 'images-generated-image', presentation: 'generated-grid', pendingCount: 0 },
            { type: 'message', id: 'user' },
            { type: 'image-group', id: 'images-reference-image', presentation: 'featured', pendingCount: 0 },
        ]);
    });

    it('adds featured loading placeholders for running image-agent outputs before images arrive', () => {
        const messages: Message[] = [
            toolMessage('image-tool-running', 4, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 3,
                text: imageAgentPromptWithStyleCount(3),
            },
            fileMessage('reference-image', 2),
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(items).toMatchObject([
            { type: 'image-group', id: 'images-pending-user', presentation: 'generated-grid', messages: [], pendingCount: 3, pendingStartedAt: 4 },
            { type: 'agent-work-group', id: 'work-image-tool-running', hasRunning: true },
            { type: 'message', id: 'user' },
            { type: 'image-group', id: 'images-reference-image', presentation: 'featured', pendingCount: 0 },
        ]);
    });

    it('keeps only missing loading placeholders once some image-agent outputs have arrived', () => {
        const messages: Message[] = [
            fileMessage('generated-image', 5, { source: 'generated', batchId: 'batch-3' }),
            toolMessage('image-tool-running', 4, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 3,
                text: imageAgentPromptWithStyleCount(3),
            },
            fileMessage('reference-image', 2),
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(items[0]).toMatchObject({
            type: 'image-group',
            id: 'images-generated-image',
            presentation: 'generated-grid',
            pendingCount: 2,
            pendingStartedAt: 4,
        });
    });

    it('streams one generated batch gallery across intervening progress messages and decrements loading slots', () => {
        const prompt = imageAgentPromptWithStyleCount(4, 2, 7);
        const generatedOne = fileMessage('generated-1', 6, {
            source: 'generated',
            batchId: 'batch-56',
            prompt: 'first result',
        });
        const generatedTwo = fileMessage('generated-2', 8, {
            source: 'generated',
            batchId: 'batch-56',
            prompt: 'second result',
        });
        const progress: Message = {
            kind: 'agent-text',
            id: 'agent-progress',
            localId: null,
            createdAt: 7,
            text: '1/56',
        };
        const runningTool = toolMessage('image-tool-running', 5, { state: 'running' });
        const user: Message = {
            kind: 'user-text',
            id: 'user',
            localId: null,
            createdAt: 4,
            text: prompt,
        };

        const firstItems = groupMessagesForDisplay(
            [generatedOne, runningTool, user],
            true,
            { currentTurnActive: true },
        );
        const firstGallery = firstItems.find((item) => item.type === 'image-group');
        expect(firstGallery).toMatchObject({
            type: 'image-group',
            presentation: 'generated-grid',
            pendingCount: 55,
        });
        if (!firstGallery || firstGallery.type !== 'image-group') throw new Error('missing first gallery');
        expect(firstGallery.messages.map((message) => message.id)).toEqual(['generated-1']);

        const secondItems = groupMessagesForDisplay(
            [generatedTwo, progress, generatedOne, runningTool, user],
            true,
            { currentTurnActive: true },
        );
        const generatedGallery = secondItems.find(
            (item) => item.type === 'image-group' && item.presentation === 'generated-grid',
        );
        expect(secondItems.filter(
            (item) => item.type === 'image-group' && item.presentation === 'generated-grid',
        )).toHaveLength(1);
        expect(generatedGallery).toMatchObject({
            pendingCount: 54,
        });
        if (!generatedGallery || generatedGallery.type !== 'image-group') throw new Error('missing generated gallery');
        expect(generatedGallery.messages.map((message) => message.id)).toEqual([
            'generated-1',
            'generated-2',
        ]);
    });

    it('keeps different generated batch ids in separate galleries within one turn', () => {
        const prompt = imageAgentPromptWithStyleCount(2, 1, 2);
        const messages: Message[] = [
            fileMessage('batch-b-new', 9, { source: 'generated', batchId: 'batch-b' }),
            {
                kind: 'agent-text',
                id: 'agent-progress',
                localId: null,
                createdAt: 8,
                text: '3/4',
            },
            fileMessage('batch-a-new', 7, { source: 'generated', batchId: 'batch-a' }),
            fileMessage('batch-b-old', 6, { source: 'generated', batchId: 'batch-b' }),
            fileMessage('batch-a-old', 5, { source: 'generated', batchId: 'batch-a' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 4,
                text: prompt,
            },
        ];

        const galleries = groupMessagesForDisplay(messages, true)
            .filter((item) => item.type === 'image-group');

        expect(galleries).toHaveLength(2);
        expect(galleries.map((gallery) => gallery.messages.map((message) => message.id))).toEqual([
            ['batch-b-old', 'batch-b-new'],
            ['batch-a-old', 'batch-a-new'],
        ]);
    });

    it('keeps the same generated batch id in separate galleries across turns', () => {
        const messages: Message[] = [
            fileMessage('current-generated', 9, { source: 'generated', batchId: 'shared-batch' }),
            {
                kind: 'user-text',
                id: 'current-user',
                localId: null,
                createdAt: 8,
                text: imageAgentPromptWithStyleCount(1),
            },
            fileMessage('previous-generated', 7, { source: 'generated', batchId: 'shared-batch' }),
            {
                kind: 'user-text',
                id: 'previous-user',
                localId: null,
                createdAt: 6,
                text: imageAgentPromptWithStyleCount(1),
            },
        ];

        const galleries = groupMessagesForDisplay(messages, true)
            .filter((item) => item.type === 'image-group');

        expect(galleries).toHaveLength(2);
        expect(galleries.map((gallery) => gallery.messages.map((message) => message.id))).toEqual([
            ['current-generated'],
            ['previous-generated'],
        ]);
    });

    it('keeps the failure summary visible for an image-agent turn without generated images', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 5,
                text: '失败：avatars-and-profile/example 因上游限流未生成。',
            },
            toolMessage('prompt-save', 3),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: imageAgentPrompt(),
            },
        ];

        const items = groupMessagesForDisplay(messages, true);

        expect(items.map((item) => item.type)).toEqual(['message', 'agent-work-group', 'message']);
        expect(items[0]).toMatchObject({ type: 'message', id: 'agent-final' });
    });

    it('does not keep completed image-agent work loading when a tool result is missing', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 5,
                text: 'image generation finished',
            },
            fileMessage('generated-image', 4, { source: 'generated' }),
            toolMessage('image-tool-without-result', 3, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: imageAgentPrompt(),
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: false });
        const workGroup = items.find((item) => item.type === 'agent-work-group');

        expect(workGroup).toMatchObject({
            type: 'agent-work-group',
            id: 'work-image-tool-without-result',
            hasRunning: false,
            completedAt: 5,
        });
    });

    it('removes unfinished image placeholders after a partial batch stops', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-final',
                localId: null,
                createdAt: 6,
                text: 'image generation stopped after one result',
            },
            fileMessage('generated-image', 5, { source: 'generated', batchId: 'batch-3' }),
            toolMessage('image-tool-without-result', 4, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 3,
                text: imageAgentPromptWithStyleCount(3),
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: false });
        const gallery = items.find((item) => item.type === 'image-group');

        expect(gallery).toMatchObject({
            type: 'image-group',
            id: 'images-generated-image',
            pendingCount: 0,
        });
    });

    it('collapses running image-agent work even while the current turn is active', () => {
        const messages: Message[] = [
            toolMessage('image-tool-running', 3, { state: 'running' }),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: imageAgentPrompt(),
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(items.map((item) => item.type)).toEqual(['image-group', 'agent-work-group', 'message']);
        expect(items[0]).toMatchObject({
            type: 'image-group',
            id: 'images-pending-user',
            pendingCount: 1,
            pendingStartedAt: 3,
            presentation: 'generated-grid',
        });
        expect(items[1]).toMatchObject({
            type: 'agent-work-group',
            id: 'work-image-tool-running',
            hasRunning: true,
            completedAt: null,
        });
    });

    it('keeps current-turn text visible while compacting standalone tools', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-streaming',
                localId: null,
                createdAt: 5,
                text: 'still working',
            },
            toolMessage('tool-latest', 4),
            {
                kind: 'agent-text',
                id: 'agent-progress',
                localId: null,
                createdAt: 3,
                text: 'checking',
            },
            toolMessage('tool-earliest', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(items.map((item) => item.type)).toEqual([
            'message',
            'tool-group',
            'message',
            'tool-group',
            'message',
        ]);
        expect(items.map((item) => item.id)).toEqual([
            'agent-streaming',
            'group-tool-latest',
            'agent-progress',
            'group-tool-earliest',
            'user',
        ]);
    });

    it('still groups adjacent current-turn tools while the agent is working', () => {
        const messages: Message[] = [
            {
                kind: 'agent-text',
                id: 'agent-streaming',
                localId: null,
                createdAt: 5,
                text: 'still working',
            },
            toolMessage('tool-latest', 4),
            toolMessage('tool-earliest', 3),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const items = groupMessagesForDisplay(messages, true, { currentTurnActive: true });

        expect(items.map((item) => item.type)).toEqual(['message', 'tool-group', 'message']);
        expect(items[1]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-earliest',
            hasPendingPermission: false,
        });
    });

    it('marks a tool group when it contains a pending permission', () => {
        const messages: Message[] = [
            toolMessage('tool-latest', 3, { pendingPermission: true }),
            toolMessage('tool-earliest', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run tools',
            },
        ];

        const group = groupMessagesForDisplay(messages, true).find((item) => item.type === 'tool-group');

        expect(group).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-earliest',
            hasPendingPermission: true,
        });
    });

    it('collapses a single standalone tool call into a compact tool group', () => {
        const messages: Message[] = [
            toolMessage('tool-only', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run one tool',
            },
        ];

        const items = groupMessagesForDisplay(messages, true);

        expect(items.map((item) => item.type)).toEqual(['tool-group', 'message']);
        expect(items[0]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-only',
            hasPendingPermission: false,
            messages: [{ id: 'tool-only' }],
        });
    });

    it('renders a standalone Skill as a compact tool group', () => {
        const skill = toolMessage('skill-only', 2, { name: 'Skill' });
        skill.tool.input = { skillNames: ['diagnosing-bugs'] };

        expect(groupMessagesForDisplay([skill], false)).toEqual([{
            type: 'message',
            id: 'skill-only',
            message: skill,
        }]);

        for (const [groupingEnabled, options] of [
            [true, undefined],
            [false, { groupStandaloneSkills: true }],
        ] as const) {
            expect(groupMessagesForDisplay([skill], groupingEnabled, options)).toMatchObject([{
                type: 'tool-group',
                id: 'group-skill-only',
                messages: [{ id: 'skill-only' }],
            }]);
        }
    });

    it('keeps a standalone question visible so it remains interactive', () => {
        const question = toolMessage('question-only', 2, { name: 'AskUserQuestion' });
        const items = groupMessagesForDisplay([question], true);

        expect(items).toEqual([
            { type: 'message', id: 'question-only', message: question },
        ]);
    });

    it('can collapse single standalone tool calls for nested work details', () => {
        const messages: Message[] = [
            toolMessage('tool-only', 2),
            {
                kind: 'user-text',
                id: 'user',
                localId: null,
                createdAt: 1,
                text: 'run one tool',
            },
        ];

        const items = groupToolCallsForDisplay(messages, true, { groupSingleToolCalls: true });

        expect(items.map((item) => item.type)).toEqual(['tool-group', 'message']);
        expect(items[0]).toMatchObject({
            type: 'tool-group',
            id: 'group-tool-only',
            hasPendingPermission: false,
        });
        if (items[0].type !== 'tool-group') {
            throw new Error('Expected a tool group');
        }
        expect(items[0].messages.map((message) => message.id)).toEqual(['tool-only']);
    });
});


describe('native asynchronous question visibility', () => {
    it.each([true, false])('keeps questions out of collapsed work when grouping is %s', enabled => {
        const question: Message = { kind: 'agent-text', id: 'question', localId: null, createdAt: 3, text: '',
            asyncQuestion: { id: 'call-question', questions: [{ title: 'Include screenshots?', options: ['Yes', 'No'] }] } };
        const messages: Message[] = [
            { kind: 'agent-text', id: 'final', localId: null, createdAt: 5, text: 'Done' },
            toolMessage('later-tool', 4), question, toolMessage('earlier-tool', 2),
            { kind: 'user-text', id: 'user', localId: null, createdAt: 1, text: 'Build it' },
        ];
        for (const currentTurnActive of [true, false]) {
            const items = groupMessagesForDisplay(messages, enabled, { currentTurnActive });
            expect(items).toContainEqual({ type: 'message', id: 'question', message: question });
            for (const item of items) {
                if (item.type === 'agent-work-group') expect(item.messages.some(message => message.id === 'question')).toBe(false);
            }
        }
    });
});

describe('TodoWrite task checklist coalescing and grouping', () => {
    function todoMessage(
        id: string,
        createdAt: number,
        todos: Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed' }>,
        options: { state?: ToolCallMessage['tool']['state']; pendingPermission?: boolean; completedAt?: number } = {},
    ): ToolCallMessage {
        const msg = toolMessage(id, createdAt, { name: 'TodoWrite', ...options });
        msg.tool.input = { todos };
        msg.tool.result = { oldTodos: [], newTodos: todos };
        if (options.completedAt !== undefined) {
            msg.tool.completedAt = options.completedAt;
        }
        return msg;
    }

    it.each([true, false])('coalesces multiple checklist updates within one turn onto the earliest anchor (groupToolCalls=%s)', (enabled) => {
        const first = todoMessage('todo-1', 10, [
            { content: 'Step 1', status: 'in_progress' },
            { content: 'Step 2', status: 'pending' },
        ]);
        const cmd = toolMessage('bash-1', 20);
        const second = todoMessage('todo-2', 30, [
            { content: 'Step 1', status: 'completed' },
            { content: 'Step 2', status: 'in_progress' },
        ]);
        const user: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'Run steps' };

        // Newest-first message order, active turn
        const items = groupMessagesForDisplay([second, cmd, first, user], enabled, { currentTurnActive: true });

        const checklistItems = items.filter(
            (item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite',
        );
        expect(checklistItems).toHaveLength(1);
        expect(checklistItems[0]).toMatchObject({
            type: 'message',
            id: 'todo-1',
            message: {
                id: 'todo-1',
                createdAt: 10,
                tool: {
                    name: 'TodoWrite',
                    result: {
                        newTodos: [
                            { content: 'Step 1', status: 'completed' },
                            { content: 'Step 2', status: 'in_progress' },
                        ],
                    },
                },
            },
        });
        expect(items.some((item) => item.id === 'todo-2')).toBe(false);
    });

    it('keeps checklists from separate turns independent and prevents folding into tool-groups', () => {
        const turn1Todo = todoMessage('turn1-todo', 10, [{ content: 'Turn 1', status: 'completed' }]);
        const turn1User: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'First' };
        const turn2Before = toolMessage('bash-before', 25);
        const turn2Todo = todoMessage('turn2-todo', 30, [{ content: 'Turn 2', status: 'in_progress' }]);
        const turn2After = toolMessage('bash-after', 35);
        const turn2User: Message = { kind: 'user-text', id: 'user-2', localId: null, createdAt: 20, text: 'Second' };

        const items = groupMessagesForDisplay(
            [turn2After, turn2Todo, turn2Before, turn2User, turn1Todo, turn1User],
            true,
            { currentTurnActive: true },
        );

        expect(items.filter((item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite').map((item) => item.id)).toEqual([
            'turn2-todo',
            'turn1-todo',
        ]);
        const nested = groupToolCallsForDisplay([turn2After, turn2Todo, turn2Before], true, { groupSingleToolCalls: true });
        expect(nested.map((item) => [item.type, item.id])).toEqual([
            ['tool-group', 'group-bash-after'],
            ['message', 'turn2-todo'],
            ['tool-group', 'group-bash-before'],
        ]);
    });

    it.each([true, false])('removes a turn checklist when explicitly cleared with an empty TodoWrite (groupToolCalls=%s)', (enabled) => {
        const initial = todoMessage('todo-1', 10, [{ content: 'Unfinished step', status: 'in_progress' }]);
        const cleared = todoMessage('todo-clear', 20, []);
        const user: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'Run' };

        const items = groupMessagesForDisplay([cleared, initial, user], enabled, { currentTurnActive: true });
        expect(items.some((item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite')).toBe(false);
    });

    it.each([true, false])('never lets a cancelled TodoWrite overwrite an earlier completed checklist (groupToolCalls=%s)', (enabled) => {
        const committed = todoMessage('todo-ok', 10, [{ content: 'Accepted step', status: 'completed' }]);
        const cancelled = todoMessage('todo-cancelled', 20, [{ content: 'Cancelled draft', status: 'in_progress' }], { state: 'cancelled' });
        cancelled.tool.result = undefined;
        const user: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'Run' };

        const items = groupMessagesForDisplay([cancelled, committed, user], enabled, { currentTurnActive: true });
        const committedItem = items.find((item) => item.type === 'message' && item.id === 'todo-ok');
        expect(committedItem).toMatchObject({
            type: 'message',
            id: 'todo-ok',
            message: {
                tool: {
                    result: { newTodos: [{ content: 'Accepted step', status: 'completed' }] },
                },
            },
        });
    });

    it.each([true, false])('does not let an unfinished running TodoWrite overwrite an earlier completed snapshot (groupToolCalls=%s)', (enabled) => {
        const committed = todoMessage('todo-committed', 10, [{ content: 'Committed step', status: 'completed' }]);
        const interrupted = todoMessage('todo-running', 20, [{ content: 'Unfinished draft', status: 'in_progress' }], { state: 'running' });
        interrupted.tool.result = undefined;
        const user: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'Run' };

        // Even after the turn becomes inactive (where display settlement runs), the committed snapshot stays intact
        const items = groupMessagesForDisplay([interrupted, committed, user], enabled, { currentTurnActive: false });
        const todoItems = items.filter(
            (item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite',
        );
        expect(todoItems.map((item) => item.id)).toEqual(['todo-running', 'todo-committed']);
        expect(todoItems[1]).toMatchObject({
            id: 'todo-committed',
            message: {
                tool: {
                    result: { newTodos: [{ content: 'Committed step', status: 'completed' }] },
                },
            },
        });
    });

    it.each([true, false])('chooses the winning snapshot by completedAt when overlapping TodoWrite calls finish out of order (groupToolCalls=%s)', (enabled) => {
        // earlierStarted finishes AFTER laterStarted
        const earlierStarted = todoMessage('todo-1', 10, [{ content: 'Latest finished', status: 'completed' }], { completedAt: 50 });
        const laterStarted = todoMessage('todo-2', 20, [{ content: 'Earlier finished', status: 'in_progress' }], { completedAt: 30 });
        const user: Message = { kind: 'user-text', id: 'user-1', localId: null, createdAt: 5, text: 'Run' };

        const items = groupMessagesForDisplay([laterStarted, earlierStarted, user], enabled, { currentTurnActive: true });
        const todoItems = items.filter(
            (item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite',
        );
        expect(todoItems).toHaveLength(1);
        expect(todoItems[0]).toMatchObject({
            id: 'todo-1',
            message: {
                tool: {
                    completedAt: 50,
                    result: { newTodos: [{ content: 'Latest finished', status: 'completed' }] },
                },
            },
        });

        // An earlier-completed clear must not hide a later-completed non-empty checklist
        const earlyClear = todoMessage('todo-clear', 20, [], { completedAt: 30 });
        const itemsAfterEarlyClear = groupMessagesForDisplay([earlyClear, earlierStarted, user], enabled, { currentTurnActive: true });
        const surviving = itemsAfterEarlyClear.filter(
            (item) => item.type === 'message' && item.message.kind === 'tool-call' && item.message.tool.name === 'TodoWrite',
        );
        expect(surviving).toHaveLength(1);
        expect(surviving[0]).toMatchObject({ id: 'todo-1' });
    });
});
