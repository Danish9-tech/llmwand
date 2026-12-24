import { MeshNode, ProviderSpec } from './types.js';

export interface MeshNodeStatus extends MeshNode {
  online: boolean;
  modelCount: number;
}

/**
 * Probes configured LAN/Tailscale mesh worker nodes (`/v1/models`) and registers
 * healthy nodes into the local routing pool.
 */
export async function discoverMeshNodes(
  providers: ProviderSpec[],
  meshNodes: MeshNode[] = []
): Promise<MeshNodeStatus[]> {
  const results: MeshNodeStatus[] = [];

  for (const node of meshNodes) {
    if (!node.enabled || !node.baseUrl?.trim()) {
      results.push({ ...node, online: false, modelCount: 0 });
      continue;
    }

    const baseUrl = node.baseUrl.trim().replace(/\/$/, '');
    const providerId = `mesh-${node.id}`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${baseUrl}/models`, { signal: controller.signal });
      clearTimeout(timer);

      if (!res.ok) {
        results.push({ ...node, baseUrl, online: false, modelCount: 0 });
        continue;
      }

      const json = (await res.json()) as { data?: Array<{ id: string }> };
      const models = (json.data || []).map((m) => ({
        id: m.id,
        name: `${m.id} (${node.name})`,
        contextWindow: 32768,
        maxOutput: 4096,
        capabilities: ['chat', 'coding', 'sql'] as Array<'chat' | 'coding' | 'sql'>,
        intelligence: 60,
        speed: 78
      }));

      let spec = providers.find((p) => p.id === providerId);
      if (!spec) {
        spec = {
          id: providerId,
          name: `${node.name} (LAN Mesh)`,
          category: 'local',
          authType: 'keyless',
          baseUrl,
          apiKeyUrl: baseUrl,
          requiresCard: false,
          trainsOnData: false,
          byokSteps: ['LAN / Tailscale compute mesh worker node configured in LLMWand.'],
          limits: { rpm: 999, rpd: 999999, tpm: 999999, tpd: 999999999 },
          models: [],
          enabled: true
        };
        providers.push(spec);
      }

      spec.baseUrl = baseUrl;
      spec.enabled = true;
      spec.localOnline = true;
      spec.models = models;
      results.push({ ...node, baseUrl, online: true, modelCount: models.length });
      console.log(`[MeshDiscovery] Node '${node.name}' online (${models.length} model(s)).`);
    } catch {
      const spec = providers.find((p) => p.id === providerId);
      if (spec) spec.localOnline = false;
      results.push({ ...node, baseUrl, online: false, modelCount: 0 });
    }
  }

  return results;
}

/**
 * Probes localhost Ollama (:11434), LM Studio (:1234), llama.cpp (:8080), and LAN mesh nodes
 * without blocking startup. Dynamically populates keyless local models that are actually installed.
 */
export async function discoverLocalModels(
  providers: ProviderSpec[],
  meshNodes: MeshNode[] = []
): Promise<void> {
  // 1. Ollama discovery
  const ollama = providers.find((p) => p.id === 'ollama');
  if (ollama) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch('http://127.0.0.1:11434/api/tags', {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as { models?: Array<{ name: string }> };
        if (json.models && json.models.length > 0) {
          ollama.localOnline = true;
          ollama.models = json.models.map((m) => ({
            id: m.name,
            name: `${m.name} (Ollama Local)`,
            contextWindow: 32768,
            maxOutput: 4096,
            capabilities: ['chat', 'coding', 'sql'],
            intelligence: m.name.includes('coder') || m.name.includes('7b') ? 62 : 52,
            speed: 75
          }));
          console.log(`[LocalDiscovery] Found ${ollama.models.length} local Ollama model(s).`);
        }
      }
    } catch {
      // Ollama not running locally; keep default catalog entry dormant until started
    }
  }

  // 2. LM Studio discovery
  const lmstudio = providers.find((p) => p.id === 'lmstudio');
  if (lmstudio) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch('http://127.0.0.1:1234/v1/models', {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        if (json.data && json.data.length > 0) {
          lmstudio.localOnline = true;
          lmstudio.models = json.data.map((m) => ({
            id: m.id,
            name: `${m.id} (LM Studio)`,
            contextWindow: 32768,
            maxOutput: 4096,
            capabilities: ['chat', 'coding', 'sql'],
            intelligence: 60,
            speed: 75
          }));
          console.log(`[LocalDiscovery] Found ${lmstudio.models.length} LM Studio model(s).`);
        }
      }
    } catch {
      // LM Studio server not running
    }
  }

  // 3. llama.cpp server discovery (default port 8080, OpenAI-compatible /v1/models)
  const llamaCppBase = (process.env.LLAMACPP_BASE_URL || 'http://127.0.0.1:8080/v1')
    .trim()
    .replace(/\/$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${llamaCppBase}/models`, {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      if (json.data && json.data.length > 0) {
        let llamacpp = providers.find((p) => p.id === 'llamacpp');
        if (!llamacpp) {
          llamacpp = {
            id: 'llamacpp',
            name: 'llama.cpp Server (Local)',
            category: 'local',
            authType: 'keyless',
            baseUrl: llamaCppBase,
            apiKeyUrl: 'https://github.com/ggml-org/llama.cpp',
            requiresCard: false,
            trainsOnData: false,
            byokSteps: [
              'Start llama-server locally (default port 8080): llama-server -m model.gguf --port 8080',
              'LLMWand automatically detects loaded llama.cpp models with zero API keys.'
            ],
            limits: { rpm: 999, rpd: 999999, tpm: 999999, tpd: 999999999 },
            models: [],
            enabled: true
          };
          providers.push(llamacpp);
        }
        llamacpp.baseUrl = llamaCppBase;
        llamacpp.localOnline = true;
        llamacpp.models = json.data.map((m) => ({
          id: m.id,
          name: `${m.id} (llama.cpp Local)`,
          contextWindow: 32768,
          maxOutput: 4096,
          capabilities: ['chat', 'coding', 'sql'],
          intelligence: 60,
          speed: 78
        }));
        console.log(`[LocalDiscovery] Found ${llamacpp.models.length} llama.cpp local model(s).`);
      }
    }
  } catch {
    // llama.cpp server not running locally
  }

  // 4. LAN / Tailscale Compute Mesh nodes
  if (meshNodes.length > 0) {
    await discoverMeshNodes(providers, meshNodes);
  }
}
