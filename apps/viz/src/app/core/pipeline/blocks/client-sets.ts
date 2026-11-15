/** Members of one cluster used by the same clients: what one interface of that cluster would hold. */
export interface MemberSet {
  clients: ReadonlySet<string>;
  members: string[];
}

const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  const shared = [...a].filter((client) => b.has(client)).length;
  return shared / (a.size + b.size - shared);
};

/**
 * Splits the members by the exact set of clients that use them (interface segregation): no client is handed a member it
 * does not use. A set of fewer than `minMembers` members joins the set whose clients overlap its own the most, smallest
 * first, so that a few stray uses do not make an interface of their own.
 */
export function segregate(clientsOf: ReadonlyMap<string, ReadonlySet<string>>, minMembers: number): MemberSet[] {
  const bySignature = new Map<string, MemberSet>();
  for (const [member, clients] of clientsOf) {
    const signature = [...clients].sort().join('\u0000');
    const known = bySignature.get(signature);
    if (known) known.members.push(member);
    else bySignature.set(signature, { clients, members: [member] });
  }
  const sets = [...bySignature.values()];
  for (;;) {
    const small = sets.filter((set) => set.members.length < minMembers).sort((a, b) => a.members.length - b.members.length)[0];
    if (!small || sets.length === 1) return sets;
    const others = sets.filter((set) => set !== small);
    const into = others.reduce((best, set) => (overlap(set.clients, small.clients) > overlap(best.clients, small.clients) ? set : best));
    sets.splice(sets.indexOf(small), 1);
    sets[sets.indexOf(into)] = { clients: new Set([...into.clients, ...small.clients]), members: [...into.members, ...small.members] };
  }
}
