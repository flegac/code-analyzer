/** Whether the folder `outer` is a folder around `inner`: the names of folders are their paths, cut at dots and slashes. */
const nameHolds = (outer: string, inner: string): boolean => inner.startsWith(`${outer}.`) || inner.startsWith(`${outer}/`);

/** Whether one of the two clusters is a folder around the other, going by the names they were made from. */
export const holdEachOther = (a: string, b: string): boolean => nameHolds(a, b) || nameHolds(b, a);

/** Like `holdEachOther` for clusters known by an id, `names` giving the name each was made from. */
export function holdEachOtherBy(names: ReadonlyMap<string, string>): (a: string, b: string) => boolean {
  return (a, b) => {
    const first = names.get(a);
    const second = names.get(b);
    return first !== undefined && second !== undefined && holdEachOther(first, second);
  };
}
