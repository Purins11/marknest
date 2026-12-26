// Sample notes for the tests. Written for them; no real article or note.

export const ARTICLE = `---
title: A walk by the river
---
# A walk by the river

The river was low that morning, and the stones showed their backs to the sky. A heron stood in the shallows.

We walked along the bank until the path turned away from the water. The heron did not move.

- Bring water.
- Bring a map, and a pencil for the map.

> The river was low, and the heron stood still.

川は静かだった。鷺は浅瀬に立っていた。私たちは土手を歩いた。

%%
A comment of the note's own, which Marknest must leave alone.
%%

The end of the walk.
`;

export const ISO = (min: number) => new Date(Date.UTC(2026, 11, 26, 12, min)).toISOString();

export function highlight(id: string, quote: string, min = 0, extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'highlight' as const,
    color: 'yellow' as const,
    parts: [{ quote, before: '', after: '' }],
    note: null,
    createdAt: ISO(min),
    updatedAt: ISO(min),
    ...extra,
  };
}
