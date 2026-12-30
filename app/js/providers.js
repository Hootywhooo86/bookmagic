// AI providers a writer can connect with their own key.
// Model lists were checked on 8 Dec 2026. Model names change often, so every provider
// also has a "Load models" button that pulls the live list from the provider itself.
// `checked: false` marks an ID we could not confirm from the provider's own docs yet.
//
// Tags: best = top pick for prose, value = great quality for the price,
//       fast = very quick, free = has a free tier, local = runs on your computer,
//       uncensored = its maker took the refusals out (or says it has no content limits), checked 30 Dec 2026.
// ctx: how many tokens it can read and write at once, given only where that is small enough to matter.

export const TAG_LABELS = {
  best: 'Best for prose',
  value: 'Great value',
  fast: 'Fastest',
  free: 'Free tier',
  local: 'Runs offline',
  deep: 'Deep thinker',
  spicy: '18+ friendly',
  uncensored: '🔓 Uncensored',
};

// What a model is best at, shown as emoji badges in every model list. Based on Dec 2026 research:
// OpenRouter's roleplay usage ranking, RP-Bench / EQ-Bench results quoted by Loreweaver, and writers' reports.
export const BADGES = {
  banter: { emoji: '💬', label: 'Banter & dialogue', task: 'draft' },
  slow: { emoji: '🕯', label: 'Slow burn & longing', task: 'slow' },
  spicy: { emoji: '🔥', label: 'Steamy scenes', task: 'spicy' },
  group: { emoji: '👥', label: 'Group scenes (keeps track of many people)', task: 'group' },
  action: { emoji: '⚔', label: 'Action & fights', task: 'action' },
  dark: { emoji: '🖤', label: 'Dark & psychological', task: 'dark' },
  romance: { emoji: '💕', label: 'Romance & emotion', task: 'romance' },
  polish: { emoji: '✏', label: 'Final polish', task: 'polish' },
  memory: { emoji: '📋', label: 'Memory & summaries', task: 'memory' },
  plan: { emoji: '🧠', label: 'Planning & chat', task: 'chat' },
  check: { emoji: '🔎', label: 'Catching mistakes', task: 'check' },
  voice: { emoji: '🎯', label: 'Voice checks', task: 'voice' },
  cheap: { emoji: '💰', label: 'Cheap for its quality' },
};

// Badges for a model, also for live-list names like deepseek/deepseek-v4.1-flash-1017 (matched by the longest known start).
export function badgesFor(provider, model) {
  if (model.good) return model.good;
  let best = null;
  provider.models.forEach(m => { if (m.good && model.id.startsWith(m.id) && (!best || m.id.length > best.id.length)) best = m; });
  return best ? best.good : [];
}
export const badgeText = goods => goods.map(g => BADGES[g]?.emoji).filter(Boolean).join('');
export const bestFor = (goods, task) => goods.some(g => BADGES[g]?.task === task);

export const PROVIDERS = [
  {
    id: 'openrouter', name: 'OpenRouter', kind: 'openai',
    adult: 'depends', adultNote: 'Depends on the model. Many open models on OpenRouter allow adult fiction; Claude, GPT and Gemini usually refuse.',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    blurb: 'One key for hundreds of models from every lab. The easiest place to start.',
    starter: true,
    models: [
      { id: 'google/gemini-4-neon', label: 'Gemini 4 Neon', tags: ['best'], good: ['plan'], checked: true },
      { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash (most used for adult roleplay, very cheap)', tags: ['spicy', 'value', 'fast'], good: ['spicy', 'banter', 'memory', 'cheap'], checked: true },
      { id: 'z-ai/glm-5.3', label: 'GLM 5.3 (good banter and action, cheap)', tags: ['spicy', 'value'], good: ['action', 'banter', 'cheap'], checked: true },
      { id: 'z-ai/glm-5.3-flash', label: 'GLM 5.3 Flash (fast, keeps a story moving)', tags: ['spicy', 'value', 'fast'], good: ['action', 'banter', 'cheap'], checked: true },
      { id: 'x-ai/grok-4.7', label: 'Grok 4.7 (no extra filter)', tags: ['spicy'], good: ['dark'], checked: true },
      { id: 'z-ai/glm-5.4', label: 'GLM 5.4 (finest prose of the open models, few refusals)', tags: ['spicy'], good: ['spicy', 'group', 'slow', 'polish', 'check'], checked: true },
      { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro (richer prose)', tags: ['spicy'], good: ['spicy', 'group'], checked: false },
      { id: 'aion-labs/aion-3.5', label: 'Aion 3.5 (strong dialogue, plays dark and mature scenes fully)', tags: ['spicy'], good: ['romance', 'banter', 'dark', 'spicy', 'group'], checked: true },
      { id: 'thedrummer/cydonia-24b-v4.1', label: 'Cydonia 24B V4.1 (uncensored, made for fiction, cheap)', tags: ['spicy', 'uncensored'], good: ['spicy', 'group', 'cheap'], checked: true },
      { id: 'cognitivecomputations/dolphin-mistral-24b-venice-edition', label: 'Venice Uncensored 24B (safety filters removed, very cheap)', tags: ['spicy', 'uncensored'], good: ['spicy', 'cheap'], checked: true },
      { id: 'openai/gpt-6.2-astra', label: 'GPT-6.2 Astra (refuses most 18+)', tags: ['best'], good: ['plan', 'voice'], checked: true },
      { id: 'anthropic/claude-fable-5.2', label: 'Claude Fable 5.2 (premium price)', tags: ['deep'], good: ['plan', 'voice'], checked: true },
      { id: 'moonshotai/kimi-k3.1-pro', label: 'Kimi K3.1 Pro (slow burn, tension and longing)', tags: ['value'], good: ['slow', 'dark'], checked: true },
      { id: 'qwen/qwen4-max', label: 'Qwen4 Max', tags: ['value'], checked: true },
      { id: 'qwen/qwen4-35b-a3b', label: 'Qwen4 35B A3B', tags: ['fast', 'value'], checked: true },
    ],
  },
  {
    id: 'groq', name: 'Groq', kind: 'openai',
    adult: 'depends', adultNote: "Open models (Llama, Qwen, GPT-OSS) often allow adult fiction, but Groq's own rules can still block very explicit text.",
    baseUrl: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    blurb: 'Open models at very high speed, with a generous free tier. Great for chat and quick rewrites.',
    starter: true,
    models: [
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', tags: ['value', 'free'], checked: true },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', tags: ['fast', 'free'], checked: true },
      { id: 'minimaxai/minimax-m2.7', label: 'MiniMax M2.7 (preview)', tags: ['value'], checked: true },
      { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (preview)', tags: ['fast'], checked: true },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant', tags: ['fast', 'free'], checked: true },
    ],
  },
  {
    id: 'anthropic', name: 'Anthropic (Claude)', kind: 'anthropic',
    adult: 'no', adultNote: 'Claude usually declines explicit sex scenes. Fine for planning, voice checks and non-explicit writing.',
    baseUrl: 'https://api.anthropic.com/v1',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    blurb: 'Claude models direct from Anthropic. Known for natural, character-true prose.',
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', tags: ['best', 'value'], checked: true },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', tags: ['best', 'deep'], checked: true },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tags: ['fast', 'value'], checked: true },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', tags: ['deep'], checked: true },
    ],
  },
  {
    id: 'openai', name: 'OpenAI', kind: 'openai',
    adult: 'no', adultNote: 'GPT models usually decline explicit sex scenes.',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    blurb: 'GPT models direct from OpenAI.',
    models: [
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', tags: ['best'], checked: false },
    ],
  },
  {
    id: 'gemini', name: 'Google Gemini', kind: 'openai',
    adult: 'no', adultNote: 'Gemini blocks explicit sexual content.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    blurb: 'Gemini models with very long context, so whole manuscripts fit. Has a free tier.',
    models: [
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', tags: ['best', 'free'], checked: false },
    ],
  },
  {
    id: 'mistral', name: 'Mistral', kind: 'openai',
    adult: 'depends', adultNote: "Mistral's models are fairly open for adult fiction, but results vary.",
    baseUrl: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai/api-keys',
    blurb: 'European models, good at multilingual writing.',
    models: [
      { id: 'mistral-large-latest', label: 'Mistral Large (latest)', tags: ['value'], checked: false },
      { id: 'mistral-small-latest', label: 'Mistral Small (latest)', tags: ['fast'], checked: false },
    ],
  },
  {
    id: 'deepseek', name: 'DeepSeek', kind: 'openai',
    adult: 'depends', adultNote: 'Often allows adult fiction, but results vary.',
    baseUrl: 'https://api.deepseek.com/v1',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    blurb: 'Strong models at a very low price.',
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek Chat', tags: ['value'], checked: false },
      { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', tags: ['deep'], checked: false },
    ],
  },
  {
    id: 'xai', name: 'xAI (Grok)', kind: 'openai',
    adult: 'yes', adultNote: 'Grok allows adult content by default. A good choice for explicit romance.',
    baseUrl: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai',
    blurb: 'Grok models from xAI. Allows adult content, so it suits explicit romance.',
    models: [
      { id: 'grok-4.7', label: 'Grok 4.7', tags: [], checked: false },
    ],
  },
  {
    id: 'featherless', name: 'Featherless', kind: 'openai', ctx: 32768,
    adult: 'yes', adultNote: 'Home of uncensored fiction models. The ones marked Uncensored were made not to refuse or tone down explicit scenes.',
    baseUrl: 'https://api.featherless.ai/v1',
    keyUrl: 'https://featherless.ai/account/api-keys',
    blurb: 'Optional. Uncensored community models for steamy scenes. Get Pay-As-You-Go credit (from $5): the $25 Chat plan does not allow use in apps like this one. These models read about 32,000 tokens at once, so use them for scenes, not for planning. If a scene needs more than that, a model with more room writes it and you get a note. Your story notes are never cut to fit.',
    // The full catalogue is over 50,000 models, so Load models keeps the adult fiction makers only.
    makers: ['ReadyArt', 'TheDrummer', 'MuXodious', 'sh0ck0r', 'llmfan46'],
    models: [
      { id: 'ReadyArt/Wicked-Tutu-31B-Final', label: 'Wicked Tutu 31B (newest, made for explicit scenes)', tags: ['spicy', 'uncensored'], good: ['spicy', 'group', 'cheap'], checked: true },
      { id: 'MuXodious/Cydonia-24B-v4.3-absolute-heresy', label: 'Cydonia 24B absolute heresy (refused 3 of 100 test prompts)', tags: ['spicy', 'uncensored'], good: ['spicy', 'cheap'], checked: true },
      { id: 'ReadyArt/L3.3-The-Omega-Directive-70B-Unslop-v2.1', label: 'Omega Directive 70B (biggest, no content limits, costs more)', tags: ['spicy', 'uncensored'], good: ['spicy', 'group'], checked: true },
      { id: 'TheDrummer/Artemis-31B-v1.2', label: 'Artemis 31B (strongest storyteller here, may hold back)', tags: ['spicy'], good: ['romance', 'banter', 'cheap'], checked: true },
    ],
  },
  {
    id: 'meta', name: 'Meta Muse (Muse Spark)', kind: 'openai',
    adult: 'depends', adultNote: "Meta hasn't said publicly whether explicit fiction is allowed. Try one steamy scene before relying on it.",
    baseUrl: 'https://api.meta.ai/v1',
    keyUrl: 'https://dev.meta.ai/',
    blurb: "Meta's Muse Spark models, with a key from Meta's developer site (dev.meta.ai). Huge memory: it can read a whole book at once.",
    models: [
      { id: 'muse-spark-1.3', label: 'Muse Spark 1.3', tags: ['best'], checked: true },
      { id: 'muse-spark-1.2', label: 'Muse Spark 1.2', tags: ['value'], checked: true },
      { id: 'muse-spark-1.2-contributor', label: 'Muse Spark 1.2 Contributor (cheaper, Meta may train on your text)', tags: ['value'], checked: true },
    ],
  },
  {
    id: 'ollama', name: 'Ollama (on your computer)', kind: 'openai', noKey: true, editableUrl: true,
    adult: 'yes', adultNote: 'Runs on your computer with your own rules. Pick an uncensored model and nothing is blocked.',
    baseUrl: 'http://localhost:11434/v1',
    keyUrl: 'https://ollama.com/download',
    blurb: 'Free and private: models run on your own computer. Start Ollama with OLLAMA_ORIGINS set to this site so the browser can reach it.',
    models: [],
  },
  {
    id: 'lmstudio', name: 'LM Studio (on your computer)', kind: 'openai', noKey: true, editableUrl: true,
    adult: 'yes', adultNote: 'Runs on your computer with your own rules. Pick an uncensored model and nothing is blocked.',
    baseUrl: 'http://localhost:1234/v1',
    keyUrl: 'https://lmstudio.ai',
    blurb: 'Run local models with a friendly desktop app. Turn on its local server and CORS.',
    models: [],
  },
  {
    id: 'custom', name: 'Any OpenAI-compatible service', kind: 'openai', editableUrl: true,
    adult: 'depends', adultNote: 'Depends on the service you connect.',
    baseUrl: '',
    keyUrl: '',
    blurb: 'Together, Fireworks, Cerebras, your own server: anything that speaks the OpenAI chat format.',
    models: [],
  },
];

// Steamy jobs show the uncensored models in a group of their own, first. rows: [{ m, goods, top }]
export const splitUncensored = (rows, task) => (task === 'spicy' || task === 'group' ? [rows.filter(r => r.m.tags?.includes('uncensored') && !r.m.missing), rows.filter(r => !r.m.tags?.includes('uncensored') || r.m.missing)] : [[], rows]);

export const providerById = id => PROVIDERS.find(p => p.id === id);

const curatedModel = pick => providerById(pick?.provider)?.models.find(m => m.id === pick.model);
export const isUncensored = pick => !!curatedModel(pick)?.tags.includes('uncensored');
// How much a model can take in and write at once, in tokens; null when it is large or not known.
export const contextOf = pick => curatedModel(pick)?.ctx || providerById(pick?.provider)?.ctx || null;

// Uncensored models this author can use now, best first. roomy: only ones without a small limit.
export function uncensoredPicks(settings, { roomy = false } = {}) {
  return PROVIDERS.filter(p => isConnected(p, settings)).flatMap(p => modelsFor(p, settings)
    .filter(m => m.tags.includes('uncensored') && !m.missing)
    .map(m => ({ provider: p.id, model: m.id }))).filter(k => !roomy || !contextOf(k));
}
// Someone with more room, for when a scene and its story notes don't fit the chosen model.
export function roomierFor(settings, task, pick) {
  if (providerById(pick.provider)?.editableUrl) return null; // the author's own computer or server: never send the book elsewhere
  const steamy = task === 'spicy' || task === 'group' || isUncensored(pick);
  const other = k => k && !(k.provider === pick.provider && k.model === pick.model) && !contextOf(k) && !isGone(k);
  const free = steamy ? uncensoredPicks(settings, { roomy: true }).find(other) : null;
  if (free) return free;
  const next = standInFor(settings, task, pick);
  if (other(next)) return next;
  for (const p of PROVIDERS) {
    if (!isConnected(p, settings) || p.adult === 'no' || p.editableUrl) continue;
    const m = modelsFor(p, settings).find(m => m.curated && !m.missing && other({ provider: p.id, model: m.id }));
    if (m) return { provider: p.id, model: m.id };
  }
  return null;
}

// ---------- Models that were switched off ----------
// Known ones. Saved choices and presets that name them are left as they are; another model stands in when they are used.
const RETIRED = {
  'openrouter::nousresearch/hermes-4-405b': 'Hermes 4 405B', // no provider since 22 Dec 2026
};
// Ones a provider said no longer exist, found out while writing. Forgotten when the page reloads, in case they come back.
const goneNow = new Set();
const goneKey = pick => `${pick.provider}::${pick.model.replace(/:[a-z]+$/, '')}`; // "…:free" and the like go with the model
export const isGone = pick => !!pick?.model && (goneKey(pick) in RETIRED || goneNow.has(`${pick.provider}::${pick.model}`));
export const markGone = pick => { goneNow.add(`${pick.provider}::${pick.model}`); };

// Who takes over on OpenRouter, best first for the job. Scenes go to models that don't soften or cut away.
const PROSE = ['aion-labs/aion-3.5', 'z-ai/glm-5.4', 'deepseek/deepseek-v4.1-flash', 'x-ai/grok-4.7'];
const CAREFUL = ['z-ai/glm-5.4', 'deepseek/deepseek-v4.1-flash', 'x-ai/grok-4.7', 'aion-labs/aion-3.5'];
const STAND_INS = {
  draft: PROSE, romance: PROSE, spicy: PROSE, group: PROSE, dark: PROSE,
  slow: ['z-ai/glm-5.4', 'aion-labs/aion-3.5', 'moonshotai/kimi-k3.1-pro', 'deepseek/deepseek-v4.1-flash'],
  action: ['z-ai/glm-5.3', 'z-ai/glm-5.4', 'deepseek/deepseek-v4.1-flash', 'x-ai/grok-4.7'],
};
export function standInFor(settings, task, pick) {
  const own = providerById(pick.provider);
  // A model on the author's own computer or server: never send the book somewhere else instead.
  if (!own || own.noKey || own.editableUrl) return null;
  const ok = (provider, model) => model !== pick.model && !isGone({ provider, model });
  if (own.id !== 'openrouter') {
    const m = modelsFor(own, settings).find(m => m.curated && !m.missing && ok(own.id, m.id));
    if (m) return { provider: own.id, model: m.id };
  }
  if (!isConnected(providerById('openrouter'), settings)) return null;
  const live = settings.providers.openrouter?.liveModels;
  const ids = (STAND_INS[task] || CAREFUL).filter(id => ok('openrouter', id));
  const id = ids.find(id => !live?.length || live.includes(id)) || ids[0];
  return id ? { provider: 'openrouter', model: id } : null;
}
// The pick itself, or its stand-in when the model was switched off.
export const alive = (settings, task, pick) => (isGone(pick) ? standInFor(settings, task, pick) || pick : pick);

export function modelName(settings, pick) {
  const p = providerById(pick.provider);
  return (RETIRED[goneKey(pick)] || (p && modelsFor(p, settings).find(m => m.id === pick.model)?.label) || pick.model).replace(/\s*\(.*\)$/, '');
}

// Models to show for a provider: curated first (with tags), then anything the live list added.
export function modelsFor(provider, settings) {
  const conf = settings.providers[provider.id] || {};
  const curated = provider.models.map(m => ({ ...m, curated: true }));
  const seen = new Set(curated.map(m => m.id));
  const live = (conf.liveModels || []).filter(id => !seen.has(id)).map(id => ({ id, label: id, tags: [], live: true }));
  // A curated id that the live list does not contain is probably renamed or retired.
  if (conf.liveModels && conf.liveModels.length) {
    const liveSet = new Set(conf.liveModels);
    curated.forEach(m => { m.missing = !liveSet.has(m.id); });
  }
  return [...curated, ...live].filter(m => !isGone({ provider: provider.id, model: m.id }));
}

export function isConnected(provider, settings) {
  const conf = settings.providers[provider.id];
  if (!conf || !conf.enabled) return false;
  if (provider.noKey) return true;
  return !!conf.apiKey;
}

export function baseUrlFor(provider, settings) {
  const conf = settings.providers[provider.id] || {};
  return (provider.editableUrl && conf.baseUrl) ? conf.baseUrl.replace(/\/$/, '') : provider.baseUrl;
}

// The model the app would pick for a task when the writer has not chosen one.
export const suggestedModel = (settings, task) => alive(settings, task, suggested(settings, task));
// What a job is set to use, before any stand-in.
export function chosenModel(settings, task) {
  const t = settings.tasks?.[task];
  return t && t.provider && t.model ? t : suggested(settings, task);
}
function suggested(settings, task) {
  if (task === 'check') return readerFor(settings);
  if (task === 'romance' || task === 'polish' || task === 'memory') {
    // Romance: Aion 3.5; Final polish: GLM 5.4; Memory: DeepSeek V4.1 Flash (all through OpenRouter).
    const or = PROVIDERS.find(p => p.id === 'openrouter');
    if (or && isConnected(or, settings)) return { provider: 'openrouter', model: { romance: 'aion-labs/aion-3.5', polish: 'z-ai/glm-5.4', memory: 'deepseek/deepseek-v4.1-flash' }[task] };
    const fb = settings.tasks?.[task === 'memory' ? 'chat' : 'draft'];
    return fb && fb.provider && fb.model ? fb : suggested(settings, task === 'memory' ? 'chat' : 'draft');
  }
  if (task === 'taste') {
    // Style coach: Kimi K3.1 Pro (emotional depth) through OpenRouter, else the chat model.
    const or = PROVIDERS.find(p => p.id === 'openrouter');
    if (or && isConnected(or, settings)) return { provider: 'openrouter', model: 'moonshotai/kimi-k3.1-pro' };
    const c = settings.tasks?.chat;
    return c && c.provider && c.model ? c : suggested(settings, 'chat');
  }
  if (task === 'dark' || task === 'action') {
    // Starts on Kimi K3.1 Pro (dark) or GLM 5.3 (action) through OpenRouter.
    const or = PROVIDERS.find(p => p.id === 'openrouter');
    if (or && isConnected(or, settings)) return { provider: 'openrouter', model: task === 'dark' ? 'moonshotai/kimi-k3.1-pro' : 'z-ai/glm-5.3' };
  }
  if (task === 'dark') {
    const a = settings.tasks?.action;
    return a && a.provider && a.model ? a : suggested(settings, 'action');
  }
  if (task === 'action') {
    const d = settings.tasks?.draft;
    return d && d.provider && d.model ? d : suggested(settings, 'draft');
  }
  if (task === 'group') {
    const sp = settings.tasks?.spicy;
    return sp && sp.provider && sp.model ? sp : suggested(settings, 'spicy');
  }
  if (task === 'slow') {
    // Slow burn starts on Kimi K3.1 Pro through OpenRouter; otherwise the drafting model.
    const or = PROVIDERS.find(p => p.id === 'openrouter');
    if (or && isConnected(or, settings)) return { provider: 'openrouter', model: 'moonshotai/kimi-k3.1-pro' };
    const d = settings.tasks?.draft;
    return d && d.provider && d.model ? d : suggested(settings, 'draft');
  }
  if (task === 'spicy') {
    // Prefer a model marked 18+ friendly; otherwise steamy scenes use the drafting model.
    for (const p of PROVIDERS) {
      if (!isConnected(p, settings)) continue;
      const m = modelsFor(p, settings).find(m => m.tags.includes('spicy') && !m.missing);
      if (m) return { provider: p.id, model: m.id };
    }
    const d = settings.tasks?.draft;
    return d && d.provider && d.model ? d : suggested(settings, 'draft');
  }
  if (task === 'chat') {
    // Brainstorming covers sex scenes and dark plots, so prefer a model that won't refuse to talk about them.
    for (const p of PROVIDERS) {
      if (!isConnected(p, settings) || p.adult === 'no') continue;
      const m = modelsFor(p, settings).find(m => m.tags.includes('spicy') && m.tags.includes('value') && !m.missing);
      if (m) return { provider: p.id, model: m.id };
    }
  }
  const order = task === 'chat' ? ['value', 'fast', 'best'] : task === 'voice' ? ['best', 'deep', 'value'] : ['best', 'value'];
  for (const tag of order) {
    for (const p of PROVIDERS) {
      if (!isConnected(p, settings)) continue;
      const m = modelsFor(p, settings).find(m => m.tags.includes(tag) && !m.missing);
      if (m) return { provider: p.id, model: m.id };
    }
  }
  for (const p of PROVIDERS) {
    if (!isConnected(p, settings)) continue;
    const m = modelsFor(p, settings)[0];
    if (m) return { provider: p.id, model: m.id };
  }
  return null;
}

// The read-through's AI: one that did not write the text (avoid: model ids that did), and that reads adult scenes.
const READERS = ['z-ai/glm-5.4', 'x-ai/grok-4.7', 'deepseek/deepseek-v4.1-flash'];
export function readerFor(settings, avoid = []) {
  const or = providerById('openrouter');
  if (isConnected(or, settings)) {
    const live = settings.providers.openrouter?.liveModels;
    const id = READERS.find(id => !isGone({ provider: 'openrouter', model: id }) && !avoid.some(a => a.startsWith(id)) && (!live?.length || live.includes(id)));
    if (id) return { provider: 'openrouter', model: id };
  }
  const on = PROVIDERS.filter(p => isConnected(p, settings)).sort((a, b) => (a.adult === 'no') - (b.adult === 'no'));
  for (const p of on) {
    const list = modelsFor(p, settings).filter(m => !m.missing && !avoid.includes(m.id));
    const m = ['best', 'deep', 'value'].map(t => list.find(m => m.tags.includes(t))).find(Boolean) || list[0];
    if (m) return { provider: p.id, model: m.id };
  }
  return avoid.length ? readerFor(settings) : null;
}
