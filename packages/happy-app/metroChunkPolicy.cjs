'use strict';

function normalizeModulePath(modulePath) {
  return String(modulePath || '').replace(/\\/g, '/');
}

/**
 * Heavy web-only lazy features whose internal dynamic imports fan out into
 * dozens of sibling async chunks that share large runtimes (d3, dagre, katex,
 * cytoscape, @pierre/diffs). Metro's `extractCommonChunk` promotes every module
 * shared by >=2 async chunks into the eager `__common-*.js` script loaded by
 * `index.html`, defeating lazy loading on `/new`.
 *
 * Clearing `asyncType: 'async'` ONLY inside these already-lazy subtrees keeps
 * their outer lazy boundary (`MermaidRenderer -> mermaidWebRuntime`,
 * `PierreDiffView -> pierreDiffRuntime`) intact while collapsing internal
 * sub-splits into the parent lazy chunk.
 */
function shouldCollapseNestedAsyncModule(modulePath) {
  const normalized = normalizeModulePath(modulePath);
  if (!normalized) {
    return false;
  }
  return (
    normalized.endsWith('/sources/components/markdown/mermaidWebRuntime.ts') ||
    normalized.includes('/node_modules/mermaid/') ||
    normalized.includes('/node_modules/@mermaid-js/') ||
    normalized.includes('/node_modules/@pierre/diffs/')
  );
}

function isStaticWebSplitSerialization(graph, options) {
  if (!graph || graph.transformOptions?.platform !== 'web') {
    return false;
  }
  const serializerOptions = options?.serializerOptions;
  if (serializerOptions) {
    const outputMode = serializerOptions.output ?? serializerOptions.outputMode;
    if (outputMode !== 'static') {
      return false;
    }
    return serializerOptions.splitChunks !== false;
  }
  if (typeof options?.sourceUrl === 'string' && options.sourceUrl.length > 0) {
    try {
      const parsed = new URL(options.sourceUrl, 'https://expo.dev');
      return (
        parsed.searchParams.get('serializer.output') === 'static' &&
        parsed.searchParams.get('serializer.splitChunks') === 'true'
      );
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Returns a shallow-cloned graph (without mutating Metro's cached Module
 * objects) where `asyncType === 'async'` edges inside matched web lazy subtrees
 * are cleared to `null`. Worker edges (`asyncType === 'worker'`) and non-web /
 * non-static builds are never modified.
 */
function collapseNestedAsyncChunksForWeb(graph, options) {
  if (!isStaticWebSplitSerialization(graph, options) || !(graph.dependencies instanceof Map)) {
    return graph;
  }

  let clonedDependencies = null;

  for (const [modulePath, mod] of graph.dependencies.entries()) {
    if (!mod || !(mod.dependencies instanceof Map) || !shouldCollapseNestedAsyncModule(modulePath)) {
      continue;
    }

    let nextModuleDeps = null;
    for (const [depKey, dep] of mod.dependencies.entries()) {
      // Markdown and Mermaid both load KaTeX on demand. Inlining it into
      // Mermaid would promote the shared renderer into the startup bundle.
      if (dep?.data?.name === 'katex') continue;
      if (dep?.data?.data?.asyncType === 'async') {
        if (!nextModuleDeps) {
          nextModuleDeps = new Map(mod.dependencies);
        }
        nextModuleDeps.set(depKey, {
          ...dep,
          data: {
            ...dep.data,
            data: {
              ...dep.data.data,
              asyncType: null,
            },
          },
        });
      }
    }

    if (nextModuleDeps) {
      if (!clonedDependencies) {
        clonedDependencies = new Map(graph.dependencies);
      }
      clonedDependencies.set(modulePath, {
        ...mod,
        dependencies: nextModuleDeps,
      });
    }
  }

  if (!clonedDependencies) {
    return graph;
  }

  return {
    ...graph,
    dependencies: clonedDependencies,
  };
}

function wrapSerializerWithWebChunkPolicy(baseSerializer) {
  if (typeof baseSerializer !== 'function') {
    return baseSerializer;
  }

  const wrappedSerializer = (entryPoint, preModules, graph, options) => {
    const nextGraph = collapseNestedAsyncChunksForWeb(graph, options);
    return baseSerializer(entryPoint, preModules, nextGraph, options);
  };

  if ('__originalSerializer' in baseSerializer) {
    wrappedSerializer.__originalSerializer = baseSerializer.__originalSerializer;
  }
  if ('__expoSerializer' in baseSerializer) {
    wrappedSerializer.__expoSerializer = baseSerializer.__expoSerializer;
  }

  return wrappedSerializer;
}

module.exports = {
  collapseNestedAsyncChunksForWeb,
  isStaticWebSplitSerialization,
  shouldCollapseNestedAsyncModule,
  wrapSerializerWithWebChunkPolicy,
};
