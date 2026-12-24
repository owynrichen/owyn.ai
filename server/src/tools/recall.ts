// recall_owyn: searches Owyn's own public writing, talks, music pages and GitHub (server/src/knowledge). Free (no
// paid provider beyond a fraction of a cent of embedding), so it is not `paid`; KNOWLEDGE_MODE=tool or both.
import type { KnowledgeBase } from '../knowledge/index.ts';
import type { Tool } from './registry.ts';

export function recallTool(kb: KnowledgeBase, o: { perDay: number; meter(tokens: number): void }): Tool {
  return {
    perDay: o.perDay,
    spec: {
      name: 'recall_owyn',
      description:
        "Search Owyn's own writing, talks and music history (his website and resume, his Google I/O 2008 talk, Proz and Conz / Xennedys releases, his GitHub projects). Use it for specific questions about his work, projects, talks, opinions or music that the persona doesn't answer.",
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', minLength: 2, maxLength: 200, description: 'what to look for, in a few words' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
    async run(args, ctx) {
      const r = await kb.search(String(args.query), ctx.signal);
      if (r.tokens) o.meter(r.tokens);
      const notes = kb.notes(r.hits);
      return { data: notes ? { excerpts: notes } : { excerpts: 'nothing found in his public writing' } };
    },
  };
}
