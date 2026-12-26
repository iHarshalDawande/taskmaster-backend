/**
 * Deterministic offline task-breakdown adapter used by default so the API and tests
 * run reliably without external network calls or API keys.
 */
export class OfflineTaskBreakdownProvider {
  constructor() {
    this.name = 'offline-deterministic';
  }

  /**
   * @param {string} goal
   * @param {string} [context]
   * @param {number} [maxTasks=5]
   */
  async generate(goal, context = '', maxTasks = 5) {
    const cleanGoal = String(goal).trim();
    const limit = Math.min(10, Math.max(2, Number(maxTasks) || 5));
    const lower = `${cleanGoal} ${context}`.toLowerCase();

    const domainTag = lower.includes('auth')
      ? 'security'
      : lower.includes('api') || lower.includes('backend')
        ? 'backend'
        : lower.includes('ui') || lower.includes('frontend')
          ? 'frontend'
          : lower.includes('data') || lower.includes('sql') || lower.includes('db')
            ? 'database'
            : 'engineering';

    const templates = [
      {
        title: `Scope & requirements: ${cleanGoal}`,
        description: `Define acceptance criteria, edge cases, non-goals, and API contracts for "${cleanGoal}".${context ? ` Context: ${context}` : ''}`,
        priority: 'HIGH',
        estimatedHours: 2,
        tags: ['planning', domainTag],
      },
      {
        title: `Design architecture & data model`,
        description: `Draft schemas, module boundaries, error contracts, and security controls required to support "${cleanGoal}".`,
        priority: 'HIGH',
        estimatedHours: 3,
        tags: ['architecture', domainTag],
      },
      {
        title: `Implement core functionality`,
        description: `Build the primary service logic, validation, and endpoints for "${cleanGoal}" following repository conventions.`,
        priority: 'URGENT',
        estimatedHours: 6,
        tags: ['implementation', domainTag],
      },
      {
        title: `Write automated tests & edge-case coverage`,
        description: `Add unit and integration tests covering happy path, validation errors, authorization checks, and failure modes.`,
        priority: 'HIGH',
        estimatedHours: 3,
        tags: ['testing', 'qa'],
      },
      {
        title: `Observability, docs & rollout checklist`,
        description: `Update OpenAPI documentation, structured logging, environment variables, and deployment runbook.`,
        priority: 'MEDIUM',
        estimatedHours: 2,
        tags: ['docs', 'release'],
      },
      {
        title: `Security & performance review`,
        description: `Verify input sanitization, auth/RBAC enforcement, query indexing, and latency under expected load.`,
        priority: 'HIGH',
        estimatedHours: 2,
        tags: ['security', 'performance'],
      },
      {
        title: `Stakeholder demo & feedback pass`,
        description: `Walk through the completed slice, capture follow-up items, and close out tracked backlog tickets.`,
        priority: 'LOW',
        estimatedHours: 1,
        tags: ['review'],
      },
    ];

    const subtasks = templates.slice(0, limit);
    const totalEstimatedHours = subtasks.reduce((sum, item) => sum + item.estimatedHours, 0);

    return {
      provider: this.name,
      goal: cleanGoal,
      summary: `Structured ${subtasks.length}-step engineering breakdown for "${cleanGoal}" (${totalEstimatedHours}h estimated).`,
      subtasks,
      totalEstimatedHours,
    };
  }
}

/**
 * Optional Gemini REST API adapter. Requires GEMINI_API_KEY and AI_PROVIDER=gemini.
 */
export class GeminiTaskBreakdownProvider {
  /**
   * @param {string} apiKey
   * @param {string} model
   */
  constructor(apiKey, model = 'gemini-2.0-flash') {
    this.apiKey = apiKey;
    this.model = model;
    this.name = `gemini:${model}`;
  }

  async generate(goal, context = '', maxTasks = 5) {
    const prompt = [
      `Break down the following software goal into exactly ${Math.min(10, Math.max(2, Number(maxTasks) || 5))} concrete engineering tasks.`,
      `Respond ONLY with valid JSON matching: {"summary": string, "subtasks": [{"title": string, "description": string, "priority": "LOW"|"MEDIUM"|"HIGH"|"URGENT", "estimatedHours": number, "tags": string[]}]}.`,
      `Goal: ${goal}`,
      context ? `Context: ${context}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    });
    if (!response.ok) {
      throw new Error(`Gemini API request failed with status ${response.status}`);
    }
    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);
    const subtasks = normalizeSubtasks(parsed.subtasks);
    return {
      provider: this.name,
      goal,
      summary: String(parsed.summary || `Generated ${subtasks.length} tasks for "${goal}".`),
      subtasks,
      totalEstimatedHours: subtasks.reduce((sum, item) => sum + item.estimatedHours, 0),
    };
  }
}

/**
 * Optional OpenAI Chat Completions adapter. Requires OPENAI_API_KEY and AI_PROVIDER=openai.
 */
export class OpenAITaskBreakdownProvider {
  /**
   * @param {string} apiKey
   * @param {string} model
   */
  constructor(apiKey, model = 'gpt-4o-mini') {
    this.apiKey = apiKey;
    this.model = model;
    this.name = `openai:${model}`;
  }

  async generate(goal, context = '', maxTasks = 5) {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You break software goals into JSON subtasks: {"summary": string, "subtasks": [{"title": string, "description": string, "priority": "LOW"|"MEDIUM"|"HIGH"|"URGENT", "estimatedHours": number, "tags": string[]}]}.',
          },
          {
            role: 'user',
            content: `Goal: ${goal}\n${context ? `Context: ${context}\n` : ''}Count: ${Math.min(10, Math.max(2, Number(maxTasks) || 5))}`,
          },
        ],
      }),
    });
    if (!response.ok) {
      throw new Error(`OpenAI API request failed with status ${response.status}`);
    }
    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content || '{}';
    const parsed = JSON.parse(rawText);
    const subtasks = normalizeSubtasks(parsed.subtasks);
    return {
      provider: this.name,
      goal,
      summary: String(parsed.summary || `Generated ${subtasks.length} tasks for "${goal}".`),
      subtasks,
      totalEstimatedHours: subtasks.reduce((sum, item) => sum + item.estimatedHours, 0),
    };
  }
}

const VALID_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);

function normalizeSubtasks(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => ({
    title: String(item?.title || 'Untitled subtask').trim(),
    description: String(item?.description || '').trim(),
    priority: VALID_PRIORITIES.has(String(item?.priority).toUpperCase())
      ? String(item.priority).toUpperCase()
      : 'MEDIUM',
    estimatedHours: Math.max(0.5, Number(item?.estimatedHours) || 2),
    tags: Array.isArray(item?.tags) ? item.tags.map((t) => String(t).trim()).filter(Boolean) : [],
  }));
}

/**
 * Factory selecting the configured AI task breakdown provider with safe offline fallback.
 */
export function createTaskBreakdownProvider(config) {
  if (config.aiProvider === 'gemini' && config.geminiApiKey) {
    return new GeminiTaskBreakdownProvider(config.geminiApiKey, config.geminiModel);
  }
  if (config.aiProvider === 'openai' && config.openaiApiKey) {
    return new OpenAITaskBreakdownProvider(config.openaiApiKey, config.openaiModel);
  }
  return new OfflineTaskBreakdownProvider();
}
