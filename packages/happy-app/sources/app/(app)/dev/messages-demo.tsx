import * as React from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { StyleSheet } from 'react-native-unistyles';
import { MessageView } from '@/components/MessageView';
import { createGeneratedBatchDemoMessages, debugMessages } from '@/dev/messages-demo-data';
import { Message } from '@/sync/typesMessage';
import { useDemoMessages } from '@/hooks/useDemoMessages';
import { AttachmentGalleryView } from '@/components/AttachmentGalleryView';
import { useLocalSearchParams } from 'expo-router';
import { activityStatusDemoEnvelopes } from '@/dev/messages-demo-data';
import { normalizeRawMessage, NormalizedMessage } from '@/sync/typesRaw';
import { createReducer, reducer } from '@/sync/reducer/reducer';
import { DisplayItem, groupMessagesForDisplay } from '@/hooks/useGroupedMessages';
import { AgentWorkGroupView, ToolGroupView } from '@/components/ToolGroupView';
import { MermaidRenderer } from '@/components/markdown/MermaidRenderer';
import { primeHtmlRenderDocumentCache } from '@/components/tools/views/htmlRender/useHtmlRenderDocument';

const HTML_RENDER_DEMO_REF = 'demo-html-render-pipeline-v1';
const HTML_RENDER_DEMO_DOCUMENT = `<!doctype html>
<html lang="zh-CN">
<head>
<style>
  .wrap{font-family:var(--font-sans);color:var(--foreground);}
  .bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;}
  .bar-label{font-size:13px;color:var(--muted-foreground);margin-right:2px;}
  .pill{padding:6px 13px;border-radius:999px;border:1px solid var(--border);background:var(--card);color:var(--foreground);font-size:12.5px;cursor:pointer;transition:all .15s;}
  .pill:hover{border-color:var(--primary);}
  .pill.active{background:var(--primary);color:var(--primary-foreground);border-color:var(--primary);font-weight:600;}
  .split{display:grid;grid-template-columns:1.05fr 1fr;gap:14px;align-items:start;}
  @media(max-width:560px){.split{grid-template-columns:1fr;}}
  .panel{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:18px;}
  .panel-muted{background:var(--secondary);border:1px solid var(--border);border-radius:14px;padding:18px;}
  .head{display:flex;align-items:center;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid var(--border);margin-bottom:14px;}
  .brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px;}
  .avatar{width:26px;height:26px;border-radius:999px;background:var(--accent);color:var(--accent-foreground);display:grid;place-items:center;font-size:13px;font-weight:700;}
  .sub{font-size:12px;color:var(--muted-foreground);}
  .hero{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;}
  .hero h2{margin:4px 0;font-size:20px;line-height:1.25;}
  .card-item{padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--secondary);margin-bottom:10px;}
  .card-title{font-size:13.5px;font-weight:600;margin-bottom:4px;}
  .chip{display:inline-block;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:600;margin-bottom:8px;}
  .chip-ok{background:color-mix(in srgb,var(--success) 16%,transparent);color:var(--success);}
  .chip-info{background:color-mix(in srgb,var(--primary) 16%,transparent);color:var(--primary);}
  ul{margin:4px 0 12px 18px;padding:0;font-size:13px;line-height:1.6;}
  code{font-family:var(--font-mono);font-size:12px;background:var(--code-background);padding:1px 5px;border-radius:4px;}
  .chart{margin-top:10px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card);}
  .chart-title{font-size:12px;color:var(--muted-foreground);margin-bottom:8px;display:flex;justify-content:space-between;}
  .bars{display:flex;flex-direction:column;gap:7px;}
  .bar-row{display:grid;grid-template-columns:72px 1fr 42px;align-items:center;gap:8px;font-size:12px;}
  .track{height:10px;border-radius:999px;background:var(--muted);overflow:hidden;}
  .fill{height:100%;border-radius:999px;}
  .tip{margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);font-size:12.5px;line-height:1.5;}
</style>
</head>
<body>
<div class="wrap">
  <div class="bar" role="tablist">
    <span class="bar-label">演示阶段：</span>
    <button class="pill" data-tab="0">1. 构建与打包</button>
    <button class="pill" data-tab="1">2. 自动化测试</button>
    <button class="pill" data-tab="2">3. 灰度验证</button>
    <button class="pill active" data-tab="3">4. 全量发布</button>
  </div>
  <div class="split">
    <div class="panel">
      <div class="head">
        <div class="brand"><span class="avatar">P</span><span>发布流水线看板</span></div>
        <span class="sub" id="left-mode">生产发布</span>
      </div>
      <div class="hero">
        <div>
          <div class="sub">演示工作区 · v1.0.0</div>
          <h2 id="left-heading">全量发布就绪</h2>
          <div class="sub" id="left-sub">所有门禁已通过</div>
        </div>
      </div>
      <div class="card-item">
        <div class="card-title">当前摘要</div>
        <div class="sub" id="left-banner">切换上方 4 个阶段标签可查看对应耗时分布与检查项。</div>
      </div>
      <div class="chart">
        <div class="chart-title"><span>阶段耗时分布（秒）</span><span id="chart-badge">阶段 4</span></div>
        <div class="bars" id="chart-bars"></div>
      </div>
    </div>
    <div class="panel-muted">
      <h3 id="spec-title" style="margin:0 0 4px 0;font-size:15.5px;">阶段 4：全量发布</h3>
      <div class="sub" id="spec-sub" style="margin-bottom:14px;">原子切换静态资源并校验健康指标</div>
      <span class="chip chip-ok">已完成检查</span>
      <ul id="spec-done"></ul>
      <span class="chip chip-info">关键指标</span>
      <ul id="spec-metrics"></ul>
      <div class="tip" id="spec-tip"></div>
    </div>
  </div>
</div>
<script>
const SCENES = [
  {
    mode: "构建阶段", heading: "编译与产物打包", sub: "类型检查与 Bundle 生成",
    banner: "执行 TypeScript 类型校验并产出带哈希静态资源。",
    title: "阶段 1：构建与打包", desc: "检查依赖完整性并生成可复现产物",
    done: ["执行 <code>tsc --noEmit</code> 校验类型。", "生成带内容哈希的静态资源清单。"],
    metrics: ["缓存命中率 92%", "产物大小较上次减少 4%"],
    tip: "点击上方标签可在沙箱内实时切换阶段，并同步更新图表与高度。",
    bars: [["依赖安装", 24, "var(--chart-1)"], ["类型检查", 48, "var(--chart-2)"], ["资源打包", 76, "var(--chart-3)"]]
  },
  {
    mode: "测试阶段", heading: "单元测试与集成测试", sub: "核心用例全部通过",
    banner: "并行执行协议、CLI 与前端组件回归测试。",
    title: "阶段 2：自动化测试", desc: "验证协议解析、安全沙箱与主题切换",
    done: ["协议单测与边界用例全部通过。", "沙箱隔离属性与外链白名单校验通过。"],
    metrics: ["用例通过率 100%", "零控制台异常"],
    tip: "切换浅色/深色主题时，卡片颜色通过 CSS 变量实时同步且保留当前页签。",
    bars: [["协议单测", 18, "var(--chart-2)"], ["组件回归", 36, "var(--chart-1)"], ["E2E 验收", 58, "var(--chart-6)"]]
  },
  {
    mode: "灰度阶段", heading: "灰度流量验证", sub: "观察错误率与首屏耗时",
    banner: "向小比例预览流量开放并持续采集核心指标。",
    title: "阶段 3：灰度验证", desc: "验证真实环境表现并确认可快速回滚",
    done: ["预览环境健康检查通过。", "回滚版本指针已保留。"],
    metrics: ["P95 加载耗时 420ms", "异常率为 0%"],
    tip: "点击右上角全屏按钮可在大窗内完整查看并操作本卡片。",
    bars: [["流量切分", 30, "var(--chart-1)"], ["健康巡检", 62, "var(--chart-4)"], ["指标核验", 42, "var(--chart-5)"]]
  },
  {
    mode: "生产发布", heading: "全量发布就绪", sub: "所有门禁已通过",
    banner: "切换上方 4 个阶段标签可查看对应耗时分布与检查项。",
    title: "阶段 4：全量发布", desc: "原子切换静态资源并校验健康指标",
    done: ["全部前置构建、测试与灰度检查通过。", "支持随时一键回退至上一稳定版本。"],
    metrics: ["可用性 99.99%", "总发布耗时 2 分 15 秒"],
    tip: "演示说明：本页面完全基于透明画布与 PAWS 主题变量渲染。",
    bars: [["资源上传", 20, "var(--chart-1)"], ["原子切换", 35, "var(--chart-2)"], ["健康复核", 64, "var(--chart-3)"]]
  }
];
function render(idx){
  const s = SCENES[idx];
  document.querySelectorAll('.pill').forEach((el,i)=>el.classList.toggle('active', i===idx));
  document.getElementById('left-mode').textContent = s.mode;
  document.getElementById('left-heading').textContent = s.heading;
  document.getElementById('left-sub').textContent = s.sub;
  document.getElementById('left-banner').textContent = s.banner;
  document.getElementById('spec-title').textContent = s.title;
  document.getElementById('spec-sub').textContent = s.desc;
  document.getElementById('spec-done').innerHTML = s.done.map(x=>'<li>'+x+'</li>').join('');
  document.getElementById('spec-metrics').innerHTML = s.metrics.map(x=>'<li>'+x+'</li>').join('');
  document.getElementById('spec-tip').textContent = s.tip;
  document.getElementById('chart-badge').textContent = '阶段 ' + (idx + 1);
  document.getElementById('chart-bars').innerHTML = s.bars.map(([label,val,color]) =>
    '<div class="bar-row"><span>'+label+'</span><div class="track"><div class="fill" style="width:'+val+'%;background:'+color+'"></div></div><span style="text-align:right;color:var(--muted-foreground)">'+(val/10).toFixed(1)+'s</span></div>'
  ).join('');
}
document.querySelectorAll('.pill').forEach(el => el.addEventListener('click', () => render(Number(el.dataset.tab))));
render(3);
</script>
</body>
</html>`;

const MERMAID_INTERACTION_DEMO = `flowchart LR
    source[Source] --> plan[Plan]
    plan --> build[Build]
    plan --> test[Test]
    build --> release[Release]
    test --> release`;

export default React.memo(function MessagesDemoScreen() {
    const { demo } = useLocalSearchParams<{ demo?: string }>();
    const isActivityStatusDemo = demo === 'activity-status';
    const isGeneratedBatchDemo = demo === 'generated-batch';
    const isMermaidDemo = demo === 'mermaid';
    const isHtmlRenderDemo = demo === 'html-render';
    const [generatedCount, setGeneratedCount] = React.useState(1);
    const htmlRenderMessages = React.useMemo<Message[]>(() => {
        if (!isHtmlRenderDemo) return [];
        const base = Date.now() - 300_000;
        return [
            {
                kind: 'agent-text',
                id: 'hr-demo-final-reply',
                localId: null,
                createdAt: base + 271_000,
                text: '以上为交互式发布看板演示：支持沙箱内切换 4 个阶段、浅色/深色主题同步以及右上角全屏查看。',
            },
            {
                kind: 'tool-call',
                id: 'hr-demo-visual',
                localId: null,
                createdAt: base + 270_000,
                tool: {
                    callId: 'html-render-demo-1',
                    name: 'html-render',
                    state: 'completed',
                    input: {
                        version: 1,
                        id: 'demo-hr-1',
                        ref: HTML_RENDER_DEMO_REF,
                        title: '发布流水线看板',
                        height: 480,
                        heights: [[375, 680], [728, 480]],
                        size: HTML_RENDER_DEMO_DOCUMENT.length,
                        encrypted: false,
                    },
                    createdAt: base + 270_000,
                    startedAt: base + 270_000,
                    completedAt: base + 270_000,
                    description: null,
                },
                children: [],
            },
            {
                kind: 'tool-call',
                id: 'hr-demo-mcp-render',
                localId: null,
                createdAt: base + 265_000,
                tool: {
                    callId: 'call-hr-demo-mcp',
                    name: 'mcp__happy__html_render',
                    state: 'completed',
                    input: { title: '发布流水线看板', height: 480 },
                    createdAt: base + 265_000,
                    startedAt: base + 265_000,
                    completedAt: base + 266_000,
                    description: null,
                },
                children: [],
            },
            {
                kind: 'tool-call',
                id: 'hr-demo-read',
                localId: null,
                createdAt: base,
                tool: {
                    callId: 'call-hr-demo-read',
                    name: 'Read',
                    state: 'completed',
                    input: { file_path: 'src/release/pipeline.ts' },
                    createdAt: base,
                    startedAt: base,
                    completedAt: base + 1200,
                    description: null,
                },
                children: [],
            },
            {
                kind: 'user-text',
                id: 'hr-demo-user',
                localId: null,
                createdAt: base - 1000,
                text: '帮我做一个交互式发布流水线状态看板和阶段耗时对比图',
            },
        ];
    }, [isHtmlRenderDemo]);
    const activityMessages = React.useMemo(() => {
        if (!isActivityStatusDemo) {
            return [];
        }
        const normalized = activityStatusDemoEnvelopes
            .map((envelope, index) => normalizeRawMessage(
                `activity-db-${index}`,
                null,
                Number(envelope.time),
                { role: 'session', content: envelope } as any,
            ))
            .filter((message): message is NormalizedMessage => message !== null);
        return reducer(createReducer(), normalized).messages.sort((a, b) => b.createdAt - a.createdAt);
    }, [isActivityStatusDemo]);
    const generatedBatchMessages = React.useMemo(
        () => isGeneratedBatchDemo ? createGeneratedBatchDemoMessages(generatedCount) : [],
        [generatedCount, isGeneratedBatchDemo],
    );
    // Combine all demo messages
    const allMessages = isActivityStatusDemo
        ? activityMessages
        : isGeneratedBatchDemo
            ? generatedBatchMessages
            : isHtmlRenderDemo
                ? htmlRenderMessages
                : [...debugMessages];
    const htmlRenderItems = React.useMemo(
        () => isHtmlRenderDemo
            ? [...groupMessagesForDisplay(htmlRenderMessages, true, { currentTurnActive: false })].reverse()
            : [],
        [htmlRenderMessages, isHtmlRenderDemo],
    );
    const activityItems = React.useMemo(
        () => isActivityStatusDemo
            ? [...groupMessagesForDisplay(activityMessages, true)].reverse()
            : [],
        [activityMessages, isActivityStatusDemo],
    );
    const generatedBatchItems = React.useMemo(
        () => isGeneratedBatchDemo
            ? [...groupMessagesForDisplay(generatedBatchMessages, true, { currentTurnActive: true })].reverse()
            : [],
        [generatedBatchMessages, isGeneratedBatchDemo],
    );

    // Load demo messages into session storage
    const sessionId = useDemoMessages(allMessages);
    React.useMemo(() => {
        if (isHtmlRenderDemo && sessionId) {
            primeHtmlRenderDocumentCache(sessionId, HTML_RENDER_DEMO_REF, HTML_RENDER_DEMO_DOCUMENT);
        }
    }, [isHtmlRenderDemo, sessionId]);

    const renderGroupedItem = React.useCallback(({ item }: { item: DisplayItem }) => {
        if (item.type === 'agent-work-group') {
            return (
                <AgentWorkGroupView
                    group={item}
                    metadata={null}
                    sessionId={sessionId}
                    expanded={isActivityStatusDemo}
                    onToggle={() => {}}
                />
            );
        }
        if (item.type === 'tool-group') {
            return (
                <ToolGroupView
                    group={item}
                    metadata={null}
                    sessionId={sessionId}
                    expanded={false}
                    onToggle={() => {}}
                />
            );
        }
        if (item.type === 'image-group') {
            return (
                <AttachmentGalleryView
                    messages={item.messages}
                    sessionId={isGeneratedBatchDemo ? '' : sessionId}
                    presentation={item.presentation}
                    pendingCount={item.pendingCount}
                    pendingStartedAt={item.pendingStartedAt}
                />
            );
        }
        return <MessageView message={item.message} metadata={null} sessionId={sessionId} />;
    }, [isActivityStatusDemo, isGeneratedBatchDemo, sessionId]);

    if (isActivityStatusDemo) {
        return (
            <View style={styles.container}>
                <FlatList
                    data={activityItems}
                    keyExtractor={(item) => item.id}
                    renderItem={renderGroupedItem}
                    style={{ flexGrow: 1, flexBasis: 0 }}
                    contentContainerStyle={{ paddingVertical: 20 }}
                />
            </View>
        );
    }

    if (isGeneratedBatchDemo) {
        return (
            <View testID="dev-generated-batch-demo" style={styles.container}>
                <View style={styles.batchControls}>
                    <View style={styles.batchCopy}>
                        <Text style={styles.batchTitle}>56 张图片增量生成</Text>
                        <Text testID="dev-generated-batch-count" style={styles.batchSubtitle}>
                            当前已收到 {generatedCount}/56 张；每次点击模拟一张新的 send_image 事件
                        </Text>
                    </View>
                    <Pressable
                        testID="dev-generated-batch-add-image"
                        accessibilityRole="button"
                        accessibilityLabel="模拟生成下一张"
                        disabled={generatedCount >= 56}
                        onPress={() => setGeneratedCount((count) => Math.min(56, count + 1))}
                        style={[styles.batchButton, generatedCount >= 56 ? styles.batchButtonDisabled : null]}
                    >
                        <Text style={styles.batchButtonText}>下一张</Text>
                    </Pressable>
                </View>
                <FlatList
                    data={generatedBatchItems}
                    keyExtractor={(item) => item.id}
                    renderItem={renderGroupedItem}
                    style={{ flexGrow: 1, flexBasis: 0 }}
                    contentContainerStyle={{ paddingBottom: 20 }}
                />
            </View>
        );
    }

    if (isHtmlRenderDemo) {
        return (
            <View testID="dev-html-render-demo" style={styles.container}>
                <FlatList
                    data={htmlRenderItems}
                    keyExtractor={(item) => item.id}
                    renderItem={renderGroupedItem}
                    style={{ flexGrow: 1, flexBasis: 0 }}
                    contentContainerStyle={{ paddingVertical: 20 }}
                />
            </View>
        );
    }

    if (isMermaidDemo) {
        return (
            <View testID="dev-mermaid-demo" style={[styles.container, styles.mermaidDemo]}>
                <MermaidRenderer content={MERMAID_INTERACTION_DEMO} />
            </View>
        );
    }

    return (
        <View style={styles.container}>
            {allMessages.length > 0 && (
                <FlatList
                    data={allMessages}
                    keyExtractor={(item) => item.id}
                    ListHeaderComponent={(
                        <View testID="dev-featured-gallery-host" style={styles.galleryHost}>
                            <AttachmentGalleryView
                                messages={[]}
                                sessionId={sessionId}
                                presentation="featured"
                                pendingCount={1}
                            />
                        </View>
                    )}
                    renderItem={({ item }) => (
                        <MessageView
                            message={item}
                            metadata={null}
                            sessionId={sessionId}
                            getMessageById={(id: string): Message | null => {
                                return allMessages.find((m)=>m.id === id) || null;
                            }}
                        />
                    )}
                    style={{ flexGrow: 1, flexBasis: 0 }}
                    contentContainerStyle={{ paddingVertical: 20 }}
                />
            )}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        backgroundColor: theme.colors.surface,
    },
    galleryHost: {
        width: '100%',
    },
    mermaidDemo: {
        justifyContent: 'center',
        padding: 24,
    },
    batchControls: {
        minHeight: 76,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
    },
    batchCopy: {
        flex: 1,
        gap: 3,
    },
    batchTitle: {
        color: theme.colors.text,
        fontSize: 16,
        fontWeight: '700',
    },
    batchSubtitle: {
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 17,
    },
    batchButton: {
        minWidth: 76,
        minHeight: 40,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 10,
        backgroundColor: theme.colors.surface,
    },
    batchButtonDisabled: {
        opacity: 0.45,
    },
    batchButtonText: {
        color: theme.colors.text,
        fontSize: 14,
        fontWeight: '600',
    },
}));
