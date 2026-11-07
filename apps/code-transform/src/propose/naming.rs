//! Names for the new types.

use super::*;

pub(super) fn pascal(words: &[String]) -> String {
    words
        .iter()
        .map(|word| {
            let mut chars = word.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().chain(chars).collect::<String>())
                .unwrap_or_default()
        })
        .collect()
}

/// A name per group: the declaring type when it dominates the group, completed with the most
/// common words of the data names when that type is split, or just those words.
pub(super) fn group_names(
    usage: &Usage,
    before: &[usize],
    after: &[usize],
) -> BTreeMap<usize, String> {
    let mut members: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (data, &group) in after.iter().enumerate() {
        members.entry(group).or_default().push(data);
    }
    let mut size_before: HashMap<usize, usize> = HashMap::new();
    let mut spread: HashMap<usize, BTreeSet<usize>> = HashMap::new();
    for (data, &old) in before.iter().enumerate() {
        *size_before.entry(old).or_default() += 1;
        spread.entry(old).or_default().insert(after[data]);
    }
    let unused: HashSet<usize> = usage.unused().into_iter().collect();

    let mut taken: HashSet<String> = HashSet::new();
    let mut names = BTreeMap::new();
    for (group, data) in &members {
        let base = if data.iter().all(|d| unused.contains(d)) {
            "Unused".to_owned()
        } else {
            base_name(usage, before, data, &spread)
        };
        let mut name = base.clone();
        let mut suffix = 2;
        while !taken.insert(name.clone()) {
            name = format!("{base}{suffix}");
            suffix += 1;
        }
        names.insert(*group, name);
    }
    names
}

pub(super) fn base_name(
    usage: &Usage,
    before: &[usize],
    data: &[usize],
    spread: &HashMap<usize, BTreeSet<usize>>,
) -> String {
    let mut frequency: BTreeMap<String, usize> = BTreeMap::new();
    for &d in data {
        for word in tokens(simple_name(&usage.data[d])) {
            *frequency.entry(word).or_default() += 1;
        }
    }
    let mut words: Vec<(String, usize)> = frequency.into_iter().collect();
    words.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| b.0.len().cmp(&a.0.len()))
            .then_with(|| a.0.cmp(&b.0))
    });
    let top: Vec<String> = words.into_iter().take(2).map(|(word, _)| word).collect();

    let mut origin: BTreeMap<usize, usize> = BTreeMap::new();
    for &d in data {
        *origin.entry(before[d]).or_default() += 1;
    }
    let dominant = origin
        .into_iter()
        .max_by_key(|&(old, count)| (count, std::cmp::Reverse(old)));
    let Some((old, count)) = dominant.filter(|&(_, count)| count * 5 >= data.len() * 3) else {
        return if top.is_empty() {
            "Group".to_owned()
        } else {
            format!("{}Data", pascal(&top))
        };
    };

    let owner = data
        .iter()
        .find(|&&d| before[d] == old)
        .map(|&d| pascal(&tokens(simple_name(&usage.current_group[d]))));
    let owner = owner
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "Group".to_owned());
    let whole = spread.get(&old).is_some_and(|groups| groups.len() == 1) && count == data.len();
    if whole {
        owner
    } else {
        format!("{owner}{}", pascal(&top))
    }
}
