//! Strongly connected components (Tarjan), without recursion: a long chain of calls must not overflow the stack.

/// The groups of nodes that can all reach one another; those with more than one member are cycles.
pub fn strongly_connected(
    count: usize,
    successors: &dyn Fn(usize) -> Vec<usize>,
) -> Vec<Vec<usize>> {
    const UNSEEN: usize = usize::MAX;
    let mut index = vec![UNSEEN; count];
    let mut low = vec![0; count];
    let mut on_stack = vec![false; count];
    let mut stack = Vec::new();
    let mut groups = Vec::new();
    let mut counter = 0;

    for start in 0..count {
        if index[start] != UNSEEN {
            continue;
        }
        let mut work = vec![(start, successors(start), 0usize)];
        index[start] = counter;
        low[start] = counter;
        counter += 1;
        stack.push(start);
        on_stack[start] = true;
        while let Some((node, follow, next)) = work.last_mut() {
            let node = *node;
            if *next < follow.len() {
                let target = follow[*next];
                *next += 1;
                if index[target] == UNSEEN {
                    index[target] = counter;
                    low[target] = counter;
                    counter += 1;
                    stack.push(target);
                    on_stack[target] = true;
                    let below = successors(target);
                    work.push((target, below, 0));
                } else if on_stack[target] {
                    low[node] = low[node].min(index[target]);
                }
                continue;
            }
            work.pop();
            if let Some((parent, _, _)) = work.last() {
                low[*parent] = low[*parent].min(low[node]);
            }
            if low[node] == index[node] {
                let mut group = Vec::new();
                while let Some(member) = stack.pop() {
                    on_stack[member] = false;
                    group.push(member);
                    if member == node {
                        break;
                    }
                }
                groups.push(group);
            }
        }
    }
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_cycle_and_leaves_a_chain_alone() {
        let edges = [vec![1], vec![0, 2], vec![]];

        let groups = strongly_connected(3, &|node| edges[node].clone());

        assert!(groups.iter().any(|group| group.len() == 2));
        assert_eq!(groups.iter().filter(|group| group.len() == 1).count(), 1);
    }

    #[test]
    fn survives_a_very_long_chain() {
        let groups = strongly_connected(50_000, &|node| {
            if node + 1 < 50_000 {
                vec![node + 1]
            } else {
                vec![]
            }
        });

        assert!(groups.iter().all(|group| group.len() == 1));
    }
}
